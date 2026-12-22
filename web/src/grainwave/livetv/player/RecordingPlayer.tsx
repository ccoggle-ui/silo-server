// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type HlsType from "hls.js";
import type { ErrorData } from "hls.js";
import {
  AlertCircle,
  ArrowLeft,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings2,
  Volume2,
  VolumeX,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useAudiobookPlaybackController } from "@/pages/audiobooks/player/audiobookPlaybackContext";
import { useWatchPlaybackController } from "@/playback/watchPlaybackContext";
import {
  deleteRecordingHlsSession,
  GatewayProblemError,
  GatewayUnreachableError,
  playRecording,
} from "../api/gatewayClient";
import type {
  ChannelDto,
  RecordingDto,
  RecordingPlayResponse,
  RecordingVariant,
} from "../api/types";
import { ChannelLogo } from "../components/ChannelLogo";
import { useLiveTvPlayback } from "./LiveTvPlaybackContext";
import {
  buildFmp4SeekUrl,
  DEFAULT_RECORDING_REFRESH_MS,
  describeRecordingError,
  recordingRefreshDelayMs,
} from "./recordingPlayback";

const SKIP_BACK_SECONDS = 15;
const SKIP_FORWARD_SECONDS = 30;
const HUD_HIDE_DELAY_MS = 4_000;
const MAX_RECOVERY_ATTEMPTS = 3;
const RECOVERY_DELAY_MS = 5_000;
const STABLE_PLAYBACK_RESET_MS = 10_000;
const STALL_TIMEOUT_MS = 20_000;
const MEDIA_RECOVER_COOLDOWN_MS = 15_000;
/** Groups repeated seeks, because each fMP4 seek starts a new transcode on the gateway. */
const FMP4_SEEK_DEBOUNCE_MS = 300;
const END_MARGIN_SECONDS = 1;
/** Lets the gateway free the failed request's stream slot before the probe asks for one. */
const PROBE_DELAY_MS = 1_000;

const UNSUPPORTED_MESSAGE = "This browser cannot play this recording's video or audio format.";
const INTERRUPTED_MESSAGE =
  "Playback was interrupted and could not be resumed. Check your connection and try again.";

let hlsModulePromise: Promise<typeof HlsType> | null = null;

function loadHlsModule(): Promise<typeof HlsType> {
  hlsModulePromise ??= import("hls.js").then(
    (module) => module.default,
    (error) => {
      // Clear the memoized rejection so a later attempt can load hls.js again.
      hlsModulePromise = null;
      throw error;
    },
  );
  return hlsModulePromise;
}

function isGatewayError(error: unknown): error is GatewayProblemError | GatewayUnreachableError {
  return error instanceof GatewayProblemError || error instanceof GatewayUnreachableError;
}

/** Builds a gateway error from a failed media response, whose body holds a `reason` or `code`. */
function toGatewayProblem(status: number, body: unknown): GatewayProblemError {
  let text = "";
  if (typeof body === "string") {
    text = body;
  } else if (body instanceof ArrayBuffer) {
    text = new TextDecoder().decode(body);
  }
  let fields: { reason?: unknown; code?: unknown; detail?: unknown } = {};
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null) {
      fields = parsed;
    }
  } catch {
    // Not a JSON problem body; the status alone still describes the failure.
  }
  const asText = (value: unknown) => (typeof value === "string" ? value : undefined);
  return new GatewayProblemError({
    status,
    reason: asText(fields.reason),
    code: asText(fields.code),
    detail: asText(fields.detail),
  });
}

function readHlsErrorBody(data: ErrorData): unknown {
  const xhr: unknown = data.networkDetails;
  return typeof XMLHttpRequest !== "undefined" && xhr instanceof XMLHttpRequest
    ? xhr.response
    : undefined;
}

/** A `<video>` error hides the HTTP status, so ask the URL directly what went wrong. */
async function probeMediaUrl(url: string): Promise<GatewayProblemError | null> {
  const controller = new AbortController();
  try {
    const res = await fetch(url, {
      headers: { Range: "bytes=0-0" },
      signal: controller.signal,
    });
    return res.ok ? null : toGatewayProblem(res.status, await res.text());
  } catch {
    return null;
  } finally {
    controller.abort();
  }
}

type RecordingPlayerStatus = "loading" | "ready" | "recovering" | "error";

interface RecordingPlayerSnapshot {
  status: RecordingPlayerStatus;
  message: string | null;
  error: string | null;
  variant: RecordingVariant;
  position: number;
  duration: number;
  paused: boolean;
  ended: boolean;
  buffering: boolean;
}

interface RecordingPlaybackEngineOptions {
  video: HTMLVideoElement;
  baseUrl: string;
  recording: RecordingDto;
  hasDvrAac: boolean;
  onChange: (snapshot: RecordingPlayerSnapshot) => void;
  /** Called when the viewer resumes a recording that another player may have replaced. */
  stopOtherPlayers: () => void;
}

function getInitialVariant(recording: RecordingDto, hasDvrAac: boolean): RecordingVariant {
  // An in-progress recording is HLS with the broadcast's own audio, often HE-AAC, which
  // hls.js cannot add to a source buffer in most browsers.
  return hasDvrAac && recording.status === "in_progress" ? "aac" : "source";
}

/**
 * Plays one recording on a `<video>` element: resolves signed URLs, keeps them fresh,
 * seeks across the three playback kinds and recovers from failures. Every async step
 * checks `generation`, which changes whenever the current session is replaced.
 */
class RecordingPlaybackEngine {
  private readonly video: HTMLVideoElement;
  private readonly baseUrl: string;
  private readonly recording: RecordingDto;
  private readonly hasDvrAac: boolean;
  private readonly onChange: (snapshot: RecordingPlayerSnapshot) => void;
  private readonly stopOtherPlayers: () => void;
  private readonly listeners = new AbortController();

  private generation = 0;
  private status: RecordingPlayerStatus = "loading";
  private message: string | null = null;
  private error: string | null = null;

  private variant: RecordingVariant;
  private variantChosenByViewer = false;
  /** The latest signed URL. For fMP4 it can be newer than the stream that is open. */
  private response: RecordingPlayResponse | null = null;
  private attached = false;
  private hls: HlsType | null = null;
  /** The HLS session this engine owns and must delete. */
  private hlsUrl: string | null = null;
  /** Settles once every play request so far is answered and every given-up session deleted. */
  private releasing: Promise<unknown> = Promise.resolve();
  private suspended = false;
  /** Another player took over. The stream is closed until the viewer presses play again. */
  private stopped = false;

  /** Where the open fMP4 stream starts within the recording; 0 for the other kinds. */
  private baseOffset = 0;
  private position = 0;
  /** Set until the media reaches `position`, so events from the old position are ignored. */
  private seekPending = true;
  private lastPlayedPosition = 0;
  private knownDuration: number | null = null;

  private wantsPlay = true;
  private ended = false;
  private buffering = true;
  /** The current variant has produced playback, so later errors are not codec problems. */
  private hasPlayed = false;
  private failures = 0;
  private refreshFailures = 0;
  private lastMediaRecoverAt = 0;

  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private stallTimer: ReturnType<typeof setTimeout> | undefined;
  private stableTimer: ReturnType<typeof setTimeout> | undefined;
  private seekTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(options: RecordingPlaybackEngineOptions) {
    this.video = options.video;
    this.baseUrl = options.baseUrl;
    this.recording = options.recording;
    this.hasDvrAac = options.hasDvrAac;
    this.onChange = options.onChange;
    this.stopOtherPlayers = options.stopOtherPlayers;
    this.variant = getInitialVariant(options.recording, options.hasDvrAac);

    const { signal } = this.listeners;
    const { video } = this;
    video.addEventListener("loadedmetadata", this.handleLoadedMetadata, { signal });
    video.addEventListener("canplay", this.handleCanPlay, { signal });
    video.addEventListener("playing", this.handlePlaying, { signal });
    video.addEventListener("play", this.handlePlay, { signal });
    video.addEventListener("pause", this.handlePause, { signal });
    video.addEventListener("waiting", this.handleWaiting, { signal });
    video.addEventListener("timeupdate", this.handleTimeUpdate, { signal });
    video.addEventListener("durationchange", this.emit, { signal });
    video.addEventListener("ended", this.handleEnded, { signal });
    video.addEventListener("error", this.handleMediaError, { signal });
    window.addEventListener("pagehide", this.handlePageHide, { signal });
    window.addEventListener("pageshow", this.handlePageShow, { signal });
  }

  /** Opens the recording once `ready` settles, such as after a live stream slot is freed. */
  start(ready: Promise<unknown>): void {
    const generation = this.generation;
    const open = () => {
      if (generation === this.generation) {
        void this.open(this.variant);
      }
    };
    ready.then(open, open);
  }

  /** Resolves once the gateway slot is free. */
  dispose(): Promise<unknown> {
    this.interrupt();
    this.listeners.abort();
    const released = this.releaseHls({ keepalive: true });
    this.clearMedia();
    return released;
  }

  /** Closes the stream because another player started, keeping the position for a later resume. */
  stop(): void {
    if (this.status === "error") {
      return;
    }
    this.interrupt();
    void this.releaseHls();
    this.clearMedia();
    this.stopped = true;
    this.wantsPlay = false;
    this.buffering = false;
    this.failures = 0;
    this.setStatus("ready");
  }

  togglePlay(): void {
    if (this.status === "error") {
      return;
    }
    this.wantsPlay = !this.wantsPlay;
    if (!this.wantsPlay) {
      this.video.pause();
    } else {
      if (this.ended) {
        this.seekTo(0);
      }
      if (this.stopped) {
        this.stopOtherPlayers();
        void this.open(this.variant);
      } else if (this.attached && this.seekTimer === undefined) {
        this.play();
      }
    }
    this.emit();
  }

  skip(seconds: number): void {
    this.seekTo(this.position + seconds);
  }

  seekTo(targetSeconds: number): void {
    if (this.status === "error" || !Number.isFinite(targetSeconds)) {
      return;
    }
    const latest = Math.max(0, this.duration() - END_MARGIN_SECONDS);
    this.position = Math.min(Math.max(0, targetSeconds), latest);
    this.ended = false;

    if (this.attached && this.response?.kind === "fmp4") {
      this.seekPending = true;
      this.buffering = true;
      this.clearStallTimer();
      clearTimeout(this.seekTimer);
      this.seekTimer = setTimeout(() => {
        this.seekTimer = undefined;
        if (this.response) {
          this.attach(this.response);
        }
      }, FMP4_SEEK_DEBOUNCE_MS);
    } else if (this.attached && !this.seekPending) {
      this.video.currentTime = this.position;
    }
    // Otherwise the pending open or `loadedmetadata` picks up the new position.
    this.emit();
  }

  switchVariant(variant: RecordingVariant): void {
    if (variant === this.variant && this.status !== "error") {
      return;
    }
    this.variantChosenByViewer = true;
    this.failures = 0;
    if (this.status === "error") {
      this.position = this.lastPlayedPosition;
      this.wantsPlay = true;
    }
    this.stopOtherPlayers();
    void this.open(variant, "Switching audio...");
  }

  retry(): void {
    this.failures = 0;
    this.wantsPlay = true;
    // Not `position`: a seek past the recording's real end would fail again every time.
    this.position = this.lastPlayedPosition;
    this.stopOtherPlayers();
    void this.open(this.variant);
  }

  private readonly emit = (): void => {
    this.onChange({
      status: this.status,
      message: this.message,
      error: this.error,
      variant: this.variant,
      position: this.position,
      duration: this.duration(),
      paused: !this.wantsPlay,
      ended: this.ended,
      buffering: this.buffering,
    });
  };

  private setStatus(
    status: RecordingPlayerStatus,
    message: string | null = null,
    error: string | null = null,
  ): void {
    this.status = status;
    this.message = message;
    this.error = error;
    this.emit();
  }

  private duration(): number {
    const { duration } = this.video;
    const mediaDuration =
      this.attached && Number.isFinite(duration) && duration > 0 ? duration : null;
    let total: number;
    if (this.response?.kind === "hls") {
      total = mediaDuration ?? this.scheduledDuration();
    } else if (this.response?.kind === "file" && mediaDuration !== null) {
      total = mediaDuration;
    } else {
      total =
        this.knownDuration ??
        Math.max(this.scheduledDuration(), this.baseOffset + (mediaDuration ?? 0));
    }
    return Math.max(total, this.position);
  }

  private scheduledDuration(): number {
    const start = Date.parse(this.recording.start);
    const end = Math.min(Date.parse(this.recording.end), Date.now());
    return end > start ? (end - start) / 1_000 : 0;
  }

  /** Invalidates all pending work for the current session. */
  private interrupt(): number {
    clearTimeout(this.refreshTimer);
    clearTimeout(this.retryTimer);
    clearTimeout(this.seekTimer);
    clearTimeout(this.stableTimer);
    this.seekTimer = undefined;
    this.stableTimer = undefined;
    this.clearStallTimer();
    this.attached = false;
    this.seekPending = true;
    this.buffering = true;
    this.generation += 1;
    return this.generation;
  }

  private clearStallTimer(): void {
    clearTimeout(this.stallTimer);
    this.stallTimer = undefined;
  }

  private clearMedia(): void {
    if (this.video.hasAttribute("src")) {
      this.video.removeAttribute("src");
      this.video.load();
    }
  }

  /** Detaches HLS and frees its gateway slot. Resolves once any pending release is done. */
  private releaseHls(options?: { keepalive?: boolean }): Promise<unknown> {
    const { hls, hlsUrl } = this;
    this.hls = null;
    this.hlsUrl = null;
    hls?.destroy();
    if (hlsUrl) {
      this.trackRelease(deleteRecordingHlsSession(hlsUrl, options));
    }
    return this.releasing;
  }

  private trackRelease(release: Promise<unknown>): void {
    this.releasing = Promise.allSettled([this.releasing, release]).then(() => undefined);
  }

  /**
   * Requests a signed URL. An HLS response holds a gateway slot, so the engine takes
   * ownership of it here, or deletes it when the session was replaced in the meantime.
   */
  private requestPlayback(
    generation: number,
    variant: RecordingVariant,
  ): Promise<RecordingPlayResponse> {
    const request = playRecording(
      this.baseUrl,
      this.recording.id,
      variant === "aac" ? "aac" : undefined,
    ).then(async (response) => {
      if (response.kind === "hls") {
        if (generation === this.generation) {
          this.hlsUrl = response.url;
        } else {
          await deleteRecordingHlsSession(response.url, { keepalive: true });
        }
      }
      return response;
    });
    this.trackRelease(request);
    return request;
  }

  private async open(variant: RecordingVariant, message: string | null = null): Promise<void> {
    const generation = this.interrupt();
    if (variant !== this.variant) {
      this.variant = variant;
      this.hasPlayed = false;
    }
    this.stopped = false;
    this.ended = false;
    this.setStatus(this.failures > 0 ? "recovering" : "loading", message);

    const released = this.releaseHls();
    this.clearMedia();
    await released;
    if (generation !== this.generation) {
      return;
    }

    let response: RecordingPlayResponse;
    try {
      response = await this.requestPlayback(generation, variant);
    } catch (error: unknown) {
      if (generation !== this.generation) {
        return;
      }
      const isGone = error instanceof GatewayProblemError && error.status === 404;
      if (this.failures > 0 && !isGone) {
        this.recover(error);
      } else {
        void this.fail(error);
      }
      return;
    }
    if (generation !== this.generation) {
      return;
    }

    // The list said "finished" but the gateway still serves HLS, so prefer AAC here too.
    if (
      response.kind === "hls" &&
      variant === "source" &&
      this.hasDvrAac &&
      !this.variantChosenByViewer
    ) {
      // `open` waits for this release before it asks for another slot.
      void this.releaseHls({ keepalive: true });
      void this.open("aac", message);
      return;
    }

    this.refreshFailures = 0;
    this.attach(response);
    this.scheduleRefresh(recordingRefreshDelayMs(response.expiresAt));
  }

  /** Points the video at `response`, starting from `position`. */
  private attach(response: RecordingPlayResponse): void {
    this.response = response;
    this.attached = true;
    this.seekPending = true;
    this.buffering = true;
    this.ended = false;
    this.baseOffset = 0;

    switch (response.kind) {
      case "fmp4":
        this.baseOffset = this.position;
        this.video.src = buildFmp4SeekUrl(response.url, this.position);
        this.play();
        break;
      case "file":
        this.video.src = response.url;
        this.play();
        break;
      case "hls":
        void this.attachHls(response.url);
        break;
    }
    this.emit();
  }

  private async attachHls(url: string): Promise<void> {
    const generation = this.generation;
    let HlsClass: typeof HlsType;
    try {
      HlsClass = await loadHlsModule();
    } catch (error: unknown) {
      if (generation === this.generation) {
        this.recover(error);
      }
      return;
    }
    if (generation !== this.generation) {
      return;
    }

    if (!HlsClass.isSupported()) {
      if (this.video.canPlayType("application/vnd.apple.mpegurl")) {
        this.video.src = url;
        this.play();
      } else {
        void this.fail(null, UNSUPPORTED_MESSAGE);
      }
      return;
    }

    const hls = new HlsClass({
      enableWorker: true,
      lowLatencyMode: false,
      backBufferLength: 90,
      // A growing recording is a live playlist, which would otherwise start at its live edge.
      startPosition: this.position,
    });
    this.hls = hls;
    hls.on(HlsClass.Events.MANIFEST_PARSED, () => {
      if (this.hls === hls) {
        this.play();
      }
    });
    hls.on(HlsClass.Events.ERROR, (_event, data) => {
      if (this.hls === hls) {
        this.handleHlsError(HlsClass, hls, data);
      }
    });
    hls.loadSource(url);
    hls.attachMedia(this.video);
  }

  private handleHlsError(HlsClass: typeof HlsType, hls: HlsType, data: ErrorData): void {
    const httpStatus = data.response?.code;
    if (httpStatus === 409) {
      // The recording finished; a new play request returns its completed version.
      this.recover(toGatewayProblem(409, readHlsErrorBody(data)), { immediate: true });
      return;
    }
    if (httpStatus === 401 || httpStatus === 403 || httpStatus === 429) {
      this.recover(toGatewayProblem(httpStatus, readHlsErrorBody(data)));
      return;
    }
    if (
      data.details === "bufferAddCodecError" ||
      data.details === "bufferIncompatibleCodecsError"
    ) {
      if (!this.fallBackToAac()) {
        void this.fail(null, UNSUPPORTED_MESSAGE);
      }
      return;
    }
    if (!data.fatal) {
      return;
    }
    if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR) {
      this.recoverHlsMedia(hls);
      return;
    }
    this.recover(
      httpStatus !== undefined && httpStatus >= 400
        ? toGatewayProblem(httpStatus, readHlsErrorBody(data))
        : data.error,
    );
  }

  private recoverHlsMedia(hls: HlsType): void {
    const now = Date.now();
    if (now - this.lastMediaRecoverAt <= MEDIA_RECOVER_COOLDOWN_MS) {
      this.recover(null);
      return;
    }
    this.lastMediaRecoverAt = now;
    hls.recoverMediaError();
  }

  private fallBackToAac(): boolean {
    if (this.variant !== "source" || !this.hasDvrAac) {
      return false;
    }
    this.failures = 0;
    void this.open("aac", "Switching to compatible audio...");
    return true;
  }

  /** Reconnects at the current position, giving up after `MAX_RECOVERY_ATTEMPTS`. */
  private recover(error: unknown, options?: { immediate?: boolean }): void {
    if (this.failures >= MAX_RECOVERY_ATTEMPTS) {
      void this.fail(error);
      return;
    }
    const isFirstAttempt = this.failures === 0;
    this.failures += 1;
    const message = options?.immediate
      ? "Loading the finished recording..."
      : `Reconnecting (attempt ${this.failures} of ${MAX_RECOVERY_ATTEMPTS})...`;

    this.interrupt();
    void this.releaseHls();
    this.clearMedia();
    this.setStatus("recovering", message);

    // The proactive refresh keeps a newer fMP4 URL ready, so a dropped stream resumes at once.
    if (isFirstAttempt && this.hasPlayed && this.response?.kind === "fmp4") {
      this.attach(this.response);
      this.scheduleRefresh(recordingRefreshDelayMs(this.response.expiresAt));
      return;
    }
    this.retryTimer = setTimeout(
      () => void this.open(this.variant, message),
      options?.immediate && isFirstAttempt ? 0 : RECOVERY_DELAY_MS,
    );
  }

  private async fail(error: unknown, fallbackMessage = INTERRUPTED_MESSAGE): Promise<void> {
    const mediaUrl = this.response?.kind === "hls" ? null : (this.response?.url ?? null);
    const generation = this.interrupt();
    void this.releaseHls();
    this.clearMedia();

    let cause = error;
    if (!isGatewayError(error) && mediaUrl) {
      await new Promise((resolve) => setTimeout(resolve, PROBE_DELAY_MS));
      if (generation !== this.generation) {
        return;
      }
      cause = (await probeMediaUrl(mediaUrl)) ?? error;
      if (generation !== this.generation) {
        return;
      }
    }
    this.buffering = false;
    this.wantsPlay = false;
    this.setStatus(
      "error",
      null,
      isGatewayError(cause) ? describeRecordingError(cause) : fallbackMessage,
    );
  }

  private scheduleRefresh(delayMs: number): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh(), delayMs);
  }

  /** Replaces the signed URL shortly before it expires. */
  private async refresh(): Promise<void> {
    const isHls = this.response?.kind === "hls";
    const generation = isHls ? this.interrupt() : this.generation;
    if (isHls) {
      // The open session holds a slot, which can be the only one this account has.
      const released = this.releaseHls();
      this.clearMedia();
      this.emit();
      await released;
      if (generation !== this.generation) {
        return;
      }
    }

    let next: RecordingPlayResponse;
    try {
      next = await this.requestPlayback(generation, this.variant);
    } catch (error: unknown) {
      if (generation !== this.generation) {
        return;
      }
      if (!isHls) {
        // Playback continues on the old URL; if that fails, `recover` takes over.
        this.refreshFailures += 1;
        this.scheduleRefresh(
          this.refreshFailures < MAX_RECOVERY_ATTEMPTS
            ? RECOVERY_DELAY_MS
            : DEFAULT_RECORDING_REFRESH_MS,
        );
      } else if (error instanceof GatewayProblemError && error.status === 404) {
        void this.fail(error);
      } else {
        this.recover(error);
      }
      return;
    }
    if (generation !== this.generation) {
      return;
    }
    this.refreshFailures = 0;

    if (next.kind === "fmp4" && this.response?.kind === "fmp4") {
      // Reopening would restart the transcode, so keep the URL for the next seek or reconnect.
      this.response = next;
    } else {
      const wasEnded = this.ended;
      this.interrupt();
      this.attach(next);
      this.ended = wasEnded;
    }
    this.scheduleRefresh(recordingRefreshDelayMs(next.expiresAt));
  }

  private play(): void {
    if (!this.wantsPlay) {
      return;
    }
    this.video.play().catch((error: unknown) => {
      // Autoplay can be blocked until the viewer interacts; show the play button then.
      if (error instanceof DOMException && error.name === "NotAllowedError") {
        this.wantsPlay = false;
        this.emit();
      }
    });
  }

  private readonly handleLoadedMetadata = (): void => {
    if (!this.attached || this.seekTimer !== undefined) {
      return;
    }
    const { video } = this;
    if (this.response?.kind !== "fmp4") {
      const hasDuration = Number.isFinite(video.duration) && video.duration > 0;
      if (hasDuration && this.response?.kind === "file") {
        this.knownDuration = video.duration;
      }
      if (hasDuration) {
        this.position = Math.min(this.position, Math.max(0, video.duration - END_MARGIN_SECONDS));
      }
      if (Math.abs(video.currentTime - this.position) > 0.5) {
        video.currentTime = this.position;
      }
    }
    this.seekPending = false;
    this.emit();
  };

  private readonly handleCanPlay = (): void => {
    if (!this.attached || this.seekTimer !== undefined) {
      return;
    }
    this.buffering = false;
    this.clearStallTimer();
    // hls.js media recovery reloads the element, which leaves it paused.
    if (this.wantsPlay && this.video.paused) {
      this.play();
    }
    this.setStatus("ready");
  };

  private readonly handlePlaying = (): void => {
    if (!this.attached || this.seekTimer !== undefined) {
      return;
    }
    this.hasPlayed = true;
    this.buffering = false;
    this.clearStallTimer();
    this.stableTimer ??= setTimeout(() => {
      this.stableTimer = undefined;
      this.failures = 0;
    }, STABLE_PLAYBACK_RESET_MS);
    this.setStatus("ready");
  };

  /** Media keys and Picture in Picture controls change playback without `togglePlay`. */
  private readonly handlePlay = (): void => {
    if (this.attached) {
      this.wantsPlay = true;
      this.emit();
    }
  };

  private readonly handlePause = (): void => {
    if (this.attached && !this.seekPending && this.video.paused && !this.video.ended) {
      this.wantsPlay = false;
      this.clearStallTimer();
      this.emit();
    }
  };

  private readonly handleWaiting = (): void => {
    if (!this.attached) {
      return;
    }
    this.buffering = true;
    // hls.js handles its own stalls, and waiting at the end of a growing recording is normal.
    if (this.wantsPlay && this.response?.kind !== "hls" && this.stallTimer === undefined) {
      this.stallTimer = setTimeout(() => {
        this.stallTimer = undefined;
        this.recover(null);
      }, STALL_TIMEOUT_MS);
    }
    this.emit();
  };

  private readonly handleTimeUpdate = (): void => {
    if (!this.attached || this.seekPending) {
      return;
    }
    const position = this.baseOffset + this.video.currentTime;
    if (position !== this.position) {
      this.clearStallTimer();
    }
    this.position = position;
    if (!this.video.paused && !this.video.seeking) {
      this.lastPlayedPosition = position;
    }
    this.emit();
  };

  private readonly handleEnded = (): void => {
    if (!this.attached || this.seekPending) {
      return;
    }
    this.position = this.baseOffset + this.video.currentTime;
    if (this.response?.kind === "fmp4") {
      this.knownDuration = this.position;
    }
    this.lastPlayedPosition = 0;
    this.ended = true;
    this.wantsPlay = false;
    this.buffering = false;
    this.clearStallTimer();
    this.emit();
  };

  private readonly handleMediaError = (): void => {
    const code = this.video.error?.code;
    if (!this.attached || code === undefined) {
      return;
    }
    if (this.hls) {
      // hls.js reports the same failure through `Hls.Events.ERROR`.
      return;
    }
    const isUnsupported =
      code === MediaError.MEDIA_ERR_DECODE ||
      (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED && !this.hasPlayed);
    if (isUnsupported) {
      if (this.fallBackToAac()) {
        return;
      }
      if (this.variant === "source" && !this.hasPlayed) {
        void this.fail(null, UNSUPPORTED_MESSAGE);
        return;
      }
    }
    this.recover(null);
  };

  private readonly handlePageHide = (): void => {
    if (this.hlsUrl) {
      this.suspended = true;
      this.interrupt();
      void this.releaseHls({ keepalive: true });
    }
  };

  /** Reopens a session that `pagehide` released when the back/forward cache restores the page. */
  private readonly handlePageShow = (): void => {
    if (this.suspended) {
      this.suspended = false;
      void this.open(this.variant);
    }
  };
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3_600);
  const minutes = Math.floor((safe % 3_600) / 60);
  const seconds = String(safe % 60).padStart(2, "0");
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${seconds}`
    : `${minutes}:${seconds}`;
}

const AUDIO_MODES: ReadonlyArray<{ variant: RecordingVariant; label: string; title: string }> = [
  { variant: "source", label: "Original", title: "Play the recording's original audio" },
  { variant: "aac", label: "Compat AAC", title: "Convert audio to AAC for this browser" },
];

const FOCUS_RING_CLASS = "focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none";
const ICON_BUTTON_CLASS = cn(
  "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20",
  FOCUS_RING_CLASS,
);
const OVERLAY_BUTTON_CLASS = cn(
  "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition",
  FOCUS_RING_CLASS,
);

const TEXT_ENTRY_SELECTOR = 'input:not([type="range"]), textarea, select, [contenteditable="true"]';
const INTERACTIVE_CONTROL_SELECTOR = 'button, a, [role="button"]';

export interface RecordingPlayerProps {
  baseUrl: string;
  recording: RecordingDto;
  channel: Pick<ChannelDto, "name" | "number" | "logoUrl">;
  /** The gateway can convert recording audio to AAC (`dvr_aac`). */
  hasDvrAac: boolean;
  onBack: () => void;
}

export function RecordingPlayer({
  baseUrl,
  recording,
  channel,
  hasDvrAac,
  onBack,
}: RecordingPlayerProps) {
  const { stopPlayback: stopLiveTv, registerPendingSlotRelease } = useLiveTvPlayback();
  const watchPlayback = useWatchPlaybackController();
  const audiobookPlayback = useAudiobookPlaybackController();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const seekBarRef = useRef<HTMLInputElement | null>(null);
  const engineRef = useRef<RecordingPlaybackEngine | null>(null);
  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const recordingRef = useRef(recording);
  const watchPlaybackRef = useRef(watchPlayback);
  const audiobookPlaybackRef = useRef(audiobookPlayback);

  useLayoutEffect(() => {
    recordingRef.current = recording;
    watchPlaybackRef.current = watchPlayback;
    audiobookPlaybackRef.current = audiobookPlayback;
  });

  const [snapshot, setSnapshot] = useState<RecordingPlayerSnapshot>(() => ({
    status: "loading",
    message: null,
    error: null,
    variant: getInitialVariant(recording, hasDvrAac),
    position: 0,
    duration: 0,
    paused: false,
    ended: false,
    buffering: true,
  }));
  const [scrubPosition, setScrubPosition] = useState<number | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPipActive, setIsPipActive] = useState(false);
  const [hudIdleHidden, setHudIdleHidden] = useState(false);

  const { status, message, error, variant, position, duration, paused, ended, buffering } =
    snapshot;
  const title = recording.title?.trim() || channel.name;
  const isInProgress = recording.status === "in_progress";
  const shownPosition = scrubPosition ?? position;
  const pipSupported = typeof document !== "undefined" && Boolean(document.pictureInPictureEnabled);

  const stopOtherPlayers = useCallback(() => {
    if (watchPlaybackRef.current.state.request !== null) {
      watchPlaybackRef.current.stopPlayback();
    }
    if (audiobookPlaybackRef.current != null && audiobookPlaybackRef.current.activeRequest) {
      audiobookPlaybackRef.current.stopPlayback();
    }
  }, []);

  // Only the recording's id restarts playback; list refreshes update the other fields.
  const recordingId = recording.id;
  useEffect(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    // One player at a time: stop VOD and audiobooks, then wait for the live slot to be freed.
    stopOtherPlayers();
    const engine = new RecordingPlaybackEngine({
      video,
      baseUrl,
      recording: { ...recordingRef.current, id: recordingId },
      hasDvrAac,
      onChange: setSnapshot,
      stopOtherPlayers,
    });
    engineRef.current = engine;
    engine.start(stopLiveTv());
    return () => {
      engineRef.current = null;
      registerPendingSlotRelease(engine.dispose());
    };
  }, [baseUrl, hasDvrAac, recordingId, registerPendingSlotRelease, stopLiveTv, stopOtherPlayers]);

  // Stop the recording when VOD or audiobook playback newly starts, as Live TV does.
  const watchRequest = watchPlayback.state.request;
  const audiobookRequest = audiobookPlayback?.activeRequest ?? null;
  const prevWatchRequestRef = useRef(watchRequest);
  const prevAudiobookRequestRef = useRef(audiobookRequest);

  useEffect(() => {
    const watchStarted = watchRequest !== null && watchRequest !== prevWatchRequestRef.current;
    const audiobookStarted =
      audiobookRequest !== null && audiobookRequest !== prevAudiobookRequestRef.current;

    prevWatchRequestRef.current = watchRequest;
    prevAudiobookRequestRef.current = audiobookRequest;

    if (watchStarted || audiobookStarted) {
      engineRef.current?.stop();
    }
  }, [audiobookRequest, watchRequest]);

  const forceHudVisible = status !== "ready" || paused || scrubPosition !== null;
  const showHud = forceHudVisible || !hudIdleHidden;

  const restartHudTimer = useCallback(() => {
    clearTimeout(hudTimerRef.current);
    hudTimerRef.current = setTimeout(() => setHudIdleHidden(true), HUD_HIDE_DELAY_MS);
  }, []);

  const showHudBriefly = useCallback(() => {
    setHudIdleHidden(false);
    restartHudTimer();
  }, [restartHudTimer]);

  useEffect(() => {
    if (!forceHudVisible) {
      restartHudTimer();
    }
    return () => clearTimeout(hudTimerRef.current);
  }, [forceHudVisible, restartHudTimer]);

  useEffect(() => {
    const video = videoRef.current;
    const listeners = new AbortController();
    const { signal } = listeners;
    document.addEventListener(
      "fullscreenchange",
      () => setIsFullscreen(Boolean(document.fullscreenElement)),
      { signal },
    );
    video?.addEventListener("enterpictureinpicture", () => setIsPipActive(true), { signal });
    video?.addEventListener("leavepictureinpicture", () => setIsPipActive(false), { signal });
    // React maps `onChange` to `input`. The native `change` event fires once a drag or key
    // step is committed, so dragging does not seek at every point along the way.
    const seekBar = seekBarRef.current;
    seekBar?.addEventListener(
      "change",
      () => {
        engineRef.current?.seekTo(Number(seekBar.value));
        setScrubPosition(null);
      },
      { signal },
    );
    // A drag back to where it began fires no `change`. Clear in a later task, because `change`
    // can follow `pointerup`, and clearing first would reset the value it is about to commit.
    const endScrub = () => setTimeout(() => setScrubPosition(null), 0);
    seekBar?.addEventListener("pointerup", endScrub, { signal });
    seekBar?.addEventListener("pointercancel", endScrub, { signal });
    seekBar?.addEventListener("blur", endScrub, { signal });
    return () => listeners.abort();
  }, []);

  const togglePlay = useCallback(() => {
    engineRef.current?.togglePlay();
    showHudBriefly();
  }, [showHudBriefly]);

  const skip = useCallback(
    (seconds: number) => {
      engineRef.current?.skip(seconds);
      showHudBriefly();
    },
    [showHudBriefly],
  );

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (video) {
      video.muted = !video.muted;
      setIsMuted(video.muted);
    }
    showHudBriefly();
  }, [showHudBriefly]);

  const changeVolume = (nextVolume: number) => {
    const video = videoRef.current;
    if (video) {
      video.volume = nextVolume;
      video.muted = nextVolume === 0;
      setVolume(nextVolume);
      setIsMuted(nextVolume === 0);
    }
    showHudBriefly();
  };

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await containerRef.current?.requestFullscreen();
      }
    } catch {
      // The browser refused fullscreen; keep playing inline.
    }
    showHudBriefly();
  }, [showHudBriefly]);

  const togglePip = async () => {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await videoRef.current?.requestPictureInPicture();
      }
    } catch {
      // The browser refused Picture in Picture; keep playing inline.
    }
    showHudBriefly();
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest(TEXT_ENTRY_SELECTOR)) {
        return;
      }
      // Keep a hidden HUD from swallowing keyboard focus.
      showHudBriefly();

      switch (event.key) {
        case " ":
          if (target?.closest(INTERACTIVE_CONTROL_SELECTOR)) {
            return;
          }
          event.preventDefault();
          togglePlay();
          break;
        case "k":
        case "K":
          event.preventDefault();
          togglePlay();
          break;
        case "ArrowLeft":
        case "ArrowRight":
          // The volume slider keeps its own arrow keys.
          if (target instanceof HTMLInputElement && target !== seekBarRef.current) {
            return;
          }
          event.preventDefault();
          skip(event.key === "ArrowLeft" ? -SKIP_BACK_SECONDS : SKIP_FORWARD_SECONDS);
          break;
        case "f":
        case "F":
          event.preventDefault();
          void toggleFullscreen();
          break;
        case "m":
        case "M":
          event.preventDefault();
          toggleMute();
          break;
        case "Escape":
          // In fullscreen, Escape only leaves fullscreen.
          if (!document.fullscreenElement) {
            event.preventDefault();
            onBack();
          }
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onBack, showHudBriefly, skip, toggleFullscreen, toggleMute, togglePlay]);

  const otherMode = AUDIO_MODES.find((mode) => mode.variant !== variant);

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative h-full w-full overflow-hidden rounded-2xl bg-black text-white select-none",
        !showHud && "cursor-none",
      )}
      onMouseMove={showHudBriefly}
      onClick={showHudBriefly}
      onDoubleClick={(event) => {
        if (event.target === videoRef.current) {
          void toggleFullscreen();
        }
      }}
    >
      <video
        ref={videoRef}
        className="h-full w-full bg-black object-contain"
        playsInline
        preload="auto"
        aria-label={title}
      />

      {/* Loading and reconnecting overlay */}
      <div
        role="status"
        className={cn(
          "pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-3",
          status !== "ready" && status !== "error" && "bg-black/45",
        )}
      >
        {status !== "error" && buffering ? (
          <>
            <Loader2
              className="h-10 w-10 animate-spin text-white/90 motion-reduce:animate-none"
              aria-hidden="true"
            />
            {status === "ready" ? (
              <span className="sr-only">Buffering</span>
            ) : (
              <p className="px-6 text-center text-sm font-medium text-white/90">
                {message ?? "Loading recording..."}
              </p>
            )}
          </>
        ) : null}
      </div>

      {/* Error overlay */}
      {status === "error" ? (
        <div className="absolute inset-0 z-30 flex items-center justify-center overflow-y-auto bg-black/80 p-4 backdrop-blur-sm sm:p-6">
          <div
            role="alert"
            className="w-full max-w-md rounded-2xl border border-white/15 bg-zinc-950/95 p-5 shadow-2xl sm:p-6"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-red-400" aria-hidden="true" />
              <div className="min-w-0">
                <h2 className="text-lg leading-tight font-semibold">
                  Unable to play this recording
                </h2>
                <p className="mt-1.5 text-sm text-white/75">{error}</p>
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => engineRef.current?.retry()}
                className={cn(OVERLAY_BUTTON_CLASS, "bg-white text-black hover:bg-white/90")}
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
                Retry
              </button>
              {hasDvrAac && otherMode ? (
                <button
                  type="button"
                  onClick={() => engineRef.current?.switchVariant(otherMode.variant)}
                  className={cn(
                    OVERLAY_BUTTON_CLASS,
                    "border border-white/20 bg-white/10 hover:bg-white/20",
                  )}
                >
                  <Settings2 className="h-4 w-4" aria-hidden="true" />
                  Try {otherMode.label}
                </button>
              ) : null}
              <button
                type="button"
                onClick={onBack}
                className={cn(
                  OVERLAY_BUTTON_CLASS,
                  "border border-white/15 text-white/85 hover:bg-white/10",
                )}
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back to Recordings
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Top bar */}
      <div
        className={cn(
          "absolute inset-x-0 top-0 z-20 flex items-center gap-3 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-4 py-3 transition-opacity duration-200 sm:px-6 sm:py-4",
          showHud ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Recordings"
          className={ICON_BUTTON_CLASS}
        >
          <ArrowLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <ChannelLogo
            baseUrl={baseUrl}
            channel={channel}
            size="sm"
            className="border-white/15 bg-white/10 ring-white/10 [&>span]:text-white/85"
          />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold sm:text-base">{title}</h1>
            <p className="truncate text-xs text-white/70">
              {channel.number !== null ? (
                <span className="font-mono tabular-nums">{channel.number} </span>
              ) : null}
              {channel.name}
            </p>
          </div>
        </div>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold text-white",
            isInProgress ? "bg-red-700" : "bg-white/15",
          )}
        >
          {isInProgress ? (
            <span
              className="h-1.5 w-1.5 rounded-full bg-white motion-safe:animate-pulse"
              aria-hidden="true"
            />
          ) : null}
          {isInProgress ? "Recording" : recording.status === "stopped" ? "Stopped" : "Ready"}
        </span>
      </div>

      {/* Bottom bar */}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2.5 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-4 pt-10 pb-3 transition-opacity duration-200 sm:px-6 sm:pb-4",
          showHud ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      >
        <div className="flex items-center gap-3 text-xs font-medium tabular-nums">
          <span className="min-w-10">{formatClock(shownPosition)}</span>
          <input
            ref={seekBarRef}
            type="range"
            min={0}
            max={Math.max(1, Math.floor(duration))}
            step={1}
            value={Math.floor(shownPosition)}
            onChange={(event) => setScrubPosition(Number(event.target.value))}
            aria-label="Seek"
            aria-valuetext={`${formatClock(shownPosition)} of ${formatClock(duration)}`}
            className={cn(
              "h-1.5 min-w-0 flex-1 cursor-pointer rounded-full accent-white",
              FOCUS_RING_CLASS,
            )}
          />
          <span className="min-w-10 text-end text-white/75">{formatClock(duration)}</span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={ended ? "Play again" : paused ? "Play" : "Pause"}
              title="Play or pause (Space)"
              className={ICON_BUTTON_CLASS}
            >
              {paused ? (
                <Play className="h-4 w-4 fill-white" aria-hidden="true" />
              ) : (
                <Pause className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => skip(-SKIP_BACK_SECONDS)}
              aria-label={`Skip back ${SKIP_BACK_SECONDS} seconds`}
              title="Skip back (Left Arrow)"
              className={cn(ICON_BUTTON_CLASS, "w-auto gap-1 px-2.5")}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              <span className="text-xs font-semibold tabular-nums">{SKIP_BACK_SECONDS}</span>
            </button>
            <button
              type="button"
              onClick={() => skip(SKIP_FORWARD_SECONDS)}
              aria-label={`Skip forward ${SKIP_FORWARD_SECONDS} seconds`}
              title="Skip forward (Right Arrow)"
              className={cn(ICON_BUTTON_CLASS, "w-auto gap-1 px-2.5")}
            >
              <span className="text-xs font-semibold tabular-nums">{SKIP_FORWARD_SECONDS}</span>
              <RotateCw className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? "Unmute" : "Mute"}
              title="Mute (M)"
              className={ICON_BUTTON_CLASS}
            >
              {isMuted ? (
                <VolumeX className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Volume2 className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={isMuted ? 0 : volume}
              onChange={(event) => changeVolume(Number(event.target.value))}
              aria-label="Volume"
              className={cn(
                "hidden h-1 w-24 cursor-pointer rounded-full accent-white sm:block",
                FOCUS_RING_CLASS,
              )}
            />
          </div>

          <div className="flex items-center gap-2">
            {hasDvrAac ? (
              <div
                role="group"
                aria-label="Audio mode"
                className="flex items-center rounded-full bg-white/10 p-0.5"
              >
                {AUDIO_MODES.map((mode) => (
                  <button
                    key={mode.variant}
                    type="button"
                    aria-pressed={mode.variant === variant}
                    title={mode.title}
                    onClick={() => engineRef.current?.switchVariant(mode.variant)}
                    className={cn(
                      "h-8 rounded-full px-3 text-xs font-medium whitespace-nowrap transition",
                      FOCUS_RING_CLASS,
                      mode.variant === variant
                        ? "bg-white text-black"
                        : "text-white/85 hover:bg-white/15",
                    )}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
            ) : null}
            {pipSupported ? (
              <button
                type="button"
                onClick={() => void togglePip()}
                aria-label={isPipActive ? "Exit Picture in Picture" : "Picture in Picture"}
                title="Picture in Picture"
                className={cn(
                  ICON_BUTTON_CLASS,
                  isPipActive && "bg-white text-black hover:bg-white/90",
                )}
              >
                <PictureInPicture2 className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
              title="Fullscreen (F)"
              className={ICON_BUTTON_CLASS}
            >
              {isFullscreen ? (
                <Minimize className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Maximize className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default RecordingPlayer;
