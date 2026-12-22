// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useRef, useState } from "react";
import type HlsType from "hls.js";
import type { ErrorData } from "hls.js";
import type { StreamVariant } from "../api/types";
import type { LiveFailure } from "./liveRetryPolicy";
import type { LiveTvPlaybackStatus } from "./LiveTvPlaybackContext";

const STALL_TIMEOUT_MS = 12_000;
const MEDIA_RECOVER_COOLDOWN_MS = 15_000;
/**
 * The TV server sometimes never finishes sending a channel's first playlist, and forgets a viewer
 * who has asked for nothing for about 12 seconds. Asking again before then keeps the session.
 */
const FIRST_PLAYLIST_TIMEOUT_MS = 8_000;

let hlsModulePromise: Promise<typeof HlsType> | null = null;

function loadHlsModule(): Promise<typeof HlsType> {
  hlsModulePromise ??= import("hls.js").then(
    (module) => module.default,
    (error) => {
      // Clear memoized rejection so a subsequent tune can retry loading hls.js.
      hlsModulePromise = null;
      throw error;
    },
  );
  return hlsModulePromise;
}

function decodeBinaryResponse(raw: unknown): string | undefined {
  if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
    try {
      return new TextDecoder().decode(raw);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function parseJsonReason(raw: unknown): string | undefined {
  if (!raw) {
    return undefined;
  }
  let parsed: unknown = decodeBinaryResponse(raw) ?? raw;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return undefined;
    }
  }
  if (typeof parsed === "object" && parsed !== null) {
    const record = parsed as Record<string, unknown>;
    if (typeof record.reason === "string" && record.reason.trim()) {
      return record.reason.trim();
    }
    if (typeof record.code === "string" && record.code.trim()) {
      return record.code.trim();
    }
  }
  return undefined;
}

function parseRetryAfterHeader(headerValue: string | null | undefined): number | undefined {
  const raw = headerValue?.trim();
  if (!raw) {
    return undefined;
  }
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return undefined;
  }
  return Math.round(seconds * 1_000);
}

function extractHlsErrorMetadata(data: ErrorData): {
  status?: number;
  reason?: string;
  retryAfterMs?: number;
} {
  const status = typeof data.response?.code === "number" ? data.response.code : undefined;
  let reason = parseJsonReason(data.response?.data);
  let retryAfterMs: number | undefined;

  const details = data.networkDetails as
    | {
        responseType?: unknown;
        response?: unknown;
        responseText?: unknown;
        getResponseHeader?: (name: string) => string | null;
      }
    | undefined;

  if (details) {
    try {
      if (!reason) {
        const responseType = details.responseType;
        if (responseType === "" || responseType === "text") {
          if (typeof details.responseText === "string") {
            reason = parseJsonReason(details.responseText);
          }
        }
        if (
          !reason &&
          (details.response instanceof ArrayBuffer || ArrayBuffer.isView(details.response))
        ) {
          reason = parseJsonReason(details.response);
        }
      }
    } catch {
      // Ignore InvalidStateError or inaccessible XHR response properties.
    }

    try {
      if (typeof details.getResponseHeader === "function") {
        retryAfterMs = parseRetryAfterHeader(details.getResponseHeader("retry-after"));
      }
    } catch {
      retryAfterMs = undefined;
    }
  }

  return { status, reason, retryAfterMs };
}

export interface LiveStream {
  /** What is playing. A pause survives a reconnect only while this stays the same. */
  sourceKey: string | number | null;
  status: LiveTvPlaybackStatus;
  hlsUrl: string | null;
  activeVariant: StreamVariant;
  onPlaying: () => void;
  onFailure: (failure: Omit<LiveFailure, "currentVariant" | "supportsVariants">) => void;
}

/**
 * Plays one live stream in one `<video>` (spread `videoProps` and pass `videoRef`). It knows nothing
 * about the session or the page around it, so several can run side by side.
 */
export function useLiveStreamEngine({
  sourceKey,
  status,
  hlsUrl,
  activeVariant,
  onPlaying,
  onFailure,
}: LiveStream) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const usingNativeHlsRef = useRef(false);
  const isAttachedRef = useRef(false);
  const lastMediaRecoverAtRef = useRef<number>(0);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallStartTimeRef = useRef<number>(0);
  const activeVariantRef = useRef<StreamVariant>(activeVariant);
  const statusRef = useRef(status);

  useEffect(() => {
    activeVariantRef.current = activeVariant;
    statusRef.current = status;
  }, [activeVariant, status]);

  const keepPausedRef = useRef(false);
  const hasEnded = status === "idle" || status === "suspended" || status === "error";

  const [isPaused, setIsPaused] = useState(false);

  // A new channel or a resumed session starts playing, whatever the last one was doing.
  const playKey = `${sourceKey}:${hasEnded}`;
  const [lastPlayKey, setLastPlayKey] = useState(playKey);
  if (playKey !== lastPlayKey) {
    setLastPlayKey(playKey);
    setIsPaused(false);
  }
  // Declared before the attach effect, which reads the ref.
  useEffect(() => {
    keepPausedRef.current = false;
  }, [playKey]);

  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isPipActive, setIsPipActive] = useState(false);
  const pipSupported = Boolean(document.pictureInPictureEnabled);

  const clearStallTimer = useCallback(() => {
    if (stallTimerRef.current !== null) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    const onEnterPip = () => setIsPipActive(true);
    const onLeavePip = () => setIsPipActive(false);
    video?.addEventListener("enterpictureinpicture", onEnterPip);
    video?.addEventListener("leavepictureinpicture", onLeavePip);
    return () => {
      video?.removeEventListener("enterpictureinpicture", onEnterPip);
      video?.removeEventListener("leavepictureinpicture", onLeavePip);
    };
  }, []);

  // Attach / detach hls.js lazily when hlsUrl is active.
  const shouldAttach = Boolean(hlsUrl) && (status === "tuning" || status === "playing");

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !shouldAttach || !hlsUrl) {
      return;
    }

    let cancelled = false;
    lastMediaRecoverAtRef.current = 0;
    usingNativeHlsRef.current = false;

    const destroyCurrentHls = () => {
      isAttachedRef.current = false;
      clearStallTimer();
      const instance = hlsRef.current;
      hlsRef.current = null;
      if (instance) {
        instance.destroy();
      }
      if (usingNativeHlsRef.current) {
        usingNativeHlsRef.current = false;
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
    };

    const play = () => {
      if (keepPausedRef.current) {
        // Ready but silent: a retry or renewal must not undo the viewer's pause.
        onPlaying();
        return;
      }
      video.play().catch((error: unknown) => {
        // The browser can refuse to start sound until the viewer interacts with the page.
        if (!cancelled && error instanceof DOMException && error.name === "NotAllowedError") {
          setIsPaused(true);
        }
      });
    };

    const startPlayback = async () => {
      let HlsClass: typeof HlsType;
      try {
        HlsClass = await loadHlsModule();
      } catch {
        if (!cancelled) {
          onFailure({ kind: "UNKNOWN", reason: "hls_loader_failed" });
        }
        return;
      }

      if (cancelled) {
        return;
      }

      isAttachedRef.current = true;
      setIsPaused(keepPausedRef.current);

      if (HlsClass.isSupported()) {
        const hls = new HlsClass({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 30,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 8,
          manifestLoadPolicy: {
            default: {
              maxTimeToFirstByteMs: Infinity,
              maxLoadTimeMs: FIRST_PLAYLIST_TIMEOUT_MS,
              timeoutRetry: { maxNumRetry: 3, retryDelayMs: 0, maxRetryDelayMs: 0 },
              errorRetry: { maxNumRetry: 1, retryDelayMs: 1_000, maxRetryDelayMs: 8_000 },
            },
          },
        });
        hlsRef.current = hls;

        hls.on(HlsClass.Events.ERROR, (_event, data) => {
          if (cancelled || hlsRef.current !== hls) {
            return;
          }

          const { status: httpStatus, reason, retryAfterMs } = extractHlsErrorMetadata(data);

          if (httpStatus === 429) {
            destroyCurrentHls();
            onFailure({ kind: "STREAM_LIMIT", status: 429, reason });
            return;
          }
          if (httpStatus === 401) {
            destroyCurrentHls();
            onFailure({ kind: "UNAUTHORIZED", status: 401, reason });
            return;
          }
          if (httpStatus === 403) {
            destroyCurrentHls();
            onFailure({ kind: "FORBIDDEN", status: 403, reason });
            return;
          }
          if (httpStatus !== undefined && httpStatus >= 500) {
            destroyCurrentHls();
            onFailure({
              kind: "UNAVAILABLE",
              status: httpStatus,
              reason: reason ?? (httpStatus === 503 ? "backend_unavailable" : undefined),
              retryAfterMs,
            });
            return;
          }

          if (
            data.details === "bufferAddCodecError" ||
            data.details === "bufferIncompatibleCodecsError"
          ) {
            destroyCurrentHls();
            onFailure({
              kind: "AUDIO_CODEC_UNSUPPORTED",
              reason: data.details,
            });
            return;
          }

          if (!data.fatal) {
            return;
          }

          if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR) {
            const now = Date.now();
            if (now - lastMediaRecoverAtRef.current > MEDIA_RECOVER_COOLDOWN_MS) {
              lastMediaRecoverAtRef.current = now;
              hls.recoverMediaError();
              return;
            }
            destroyCurrentHls();
            onFailure({
              kind: "VIDEO_STALL_OR_DECODE",
              reason: data.details,
            });
            return;
          }

          if (data.type === HlsClass.ErrorTypes.NETWORK_ERROR) {
            destroyCurrentHls();
            onFailure({
              kind: "IO",
              reason: data.details,
            });
            return;
          }

          destroyCurrentHls();
          onFailure({
            kind: "UNKNOWN",
            reason: data.details,
          });
        });

        hls.on(HlsClass.Events.MANIFEST_PARSED, () => {
          if (cancelled || hlsRef.current !== hls) {
            return;
          }
          play();
        });

        hls.loadSource(hlsUrl);
        hls.attachMedia(video);
      } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
        usingNativeHlsRef.current = true;
        video.src = hlsUrl;
        play();
      } else {
        onFailure({ kind: "UNKNOWN", reason: "hls_not_supported" });
      }
    };

    void startPlayback();

    return () => {
      cancelled = true;
      destroyCurrentHls();
    };
  }, [clearStallTimer, hlsUrl, onFailure, onPlaying, shouldAttach]);

  // Video element events: playing, pause, waiting stall detection, decode errors.
  const handlePlaying = useCallback(() => {
    keepPausedRef.current = false;
    setIsPaused(false);
    clearStallTimer();
    onPlaying();
  }, [clearStallTimer, onPlaying]);

  const handlePause = useCallback(() => {
    // Detaching a native stream pauses the element too; that is not the viewer pausing.
    if (isAttachedRef.current) {
      keepPausedRef.current = true;
      setIsPaused(true);
    }
    clearStallTimer();
  }, [clearStallTimer]);

  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (stallTimerRef.current !== null && video.currentTime !== stallStartTimeRef.current) {
      clearStallTimer();
    }
  }, [clearStallTimer]);

  const handleWaiting = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.paused || statusRef.current !== "playing") {
      return;
    }
    if (stallTimerRef.current !== null) {
      return;
    }
    stallStartTimeRef.current = video.currentTime;
    stallTimerRef.current = setTimeout(() => {
      stallTimerRef.current = null;
      const currentVideo = videoRef.current;
      if (
        !currentVideo ||
        currentVideo.paused ||
        statusRef.current !== "playing" ||
        currentVideo.currentTime !== stallStartTimeRef.current
      ) {
        return;
      }
      onFailure({ kind: "VIDEO_STALL_OR_DECODE", reason: "stall_timeout" });
    }, STALL_TIMEOUT_MS);
  }, [onFailure]);

  const handleVideoError = useCallback(() => {
    if (statusRef.current !== "tuning" && statusRef.current !== "playing") {
      return;
    }
    const video = videoRef.current;
    const code = video?.error?.code;
    if (code === MediaError.MEDIA_ERR_DECODE) {
      if (activeVariantRef.current === "source") {
        onFailure({
          kind: "AUDIO_CODEC_UNSUPPORTED",
          reason: "MEDIA_ERR_DECODE",
        });
      } else {
        onFailure({
          kind: "VIDEO_STALL_OR_DECODE",
          reason: "MEDIA_ERR_DECODE",
        });
      }
      return;
    }
    if (usingNativeHlsRef.current) {
      onFailure({ kind: "IO", reason: "native_video_error" });
    }
  }, [onFailure]);

  const togglePlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (video.paused) {
      keepPausedRef.current = false;
      if (!isAttachedRef.current) {
        // Nothing to play yet; the stream starts by itself once it reconnects.
        setIsPaused(false);
        return;
      }
      video.play().catch(() => {});
    } else {
      video.pause();
    }
  }, []);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
  }, []);

  const changeVolume = useCallback((nextVolume: number) => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    const clamped = Math.max(0, Math.min(1, nextVolume));
    video.volume = clamped;
    video.muted = clamped === 0;
    setVolume(clamped);
    setIsMuted(clamped === 0);
  }, []);

  const togglePip = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !pipSupported) {
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP rejection.
    }
  }, [pipSupported]);

  return {
    videoRef,
    videoProps: {
      onPlaying: handlePlaying,
      onPause: handlePause,
      onTimeUpdate: handleTimeUpdate,
      onWaiting: handleWaiting,
      onError: handleVideoError,
    },
    isPaused,
    isMuted,
    volume,
    isPipActive,
    pipSupported,
    togglePlayPause,
    toggleMute,
    changeVolume,
    togglePip,
  };
}

export type LiveStreamEngine = ReturnType<typeof useLiveStreamEngine>;
