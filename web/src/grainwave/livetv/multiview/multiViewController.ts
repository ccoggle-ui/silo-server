// SPDX-License-Identifier: AGPL-3.0-or-later
import { deleteHlsSession, issueHlsStream } from "../api/gatewayClient";
import type { ChannelDto, StreamIssuanceResponse, StreamVariant } from "../api/types";
import {
  createInitialRetryHistory,
  decideLiveRetry,
  type LiveRetryHistory,
} from "../player/liveRetryPolicy";
import {
  buildErrorState,
  computeRenewalDelayMs,
  isLiveTvSessionActive,
  mapIssuanceError,
  STABLE_PLAYBACK_RESET_MS,
  type LiveStreamFailure,
  type LiveTvPlaybackError,
  type LiveTvPlaybackStatus,
  type LiveTvRetryInfo,
} from "../player/liveSession";
import { getPreferredVariant } from "../player/preferredVariant";
import { MAX_MULTI_VIEW_TILES } from "./multiViewAccess";

/**
 * The only streams a tile may ask for. The gateway converts video for two streams in the whole
 * household, so a grid must never request a video conversion.
 */
type TileVariant = Extract<StreamVariant, "source" | "aac">;

const UNPLAYABLE_ERROR: LiveTvPlaybackError = {
  kind: "unexpected",
  title: "Can't play this channel here",
  detail:
    "This browser can't play the channel's original video or audio. Open it full size to use a converted stream.",
};

interface ReleaseOptions {
  keepalive?: boolean;
}

export interface TileState {
  channel: ChannelDto;
  status: LiveTvPlaybackStatus;
  hlsUrl: string | null;
  activeVariant: TileVariant;
  retryInfo: LiveTvRetryInfo | null;
  error: LiveTvPlaybackError | null;
}

/**
 * One tile's stream session. Every async step checks `generation`, which changes whenever the
 * current stream is replaced or given up.
 */
class TileSession {
  state: TileState;

  private generation = 0;
  /** The gateway session this tile owns and must delete. Cleared before the DELETE is sent. */
  private ownedUrl: string | null = null;
  /** Settles once every stream request so far is answered and every given-up session deleted. */
  private releasing: Promise<unknown> = Promise.resolve();
  private supportsVariants = true;
  private history: LiveRetryHistory = createInitialRetryHistory();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private renewalTimer: ReturnType<typeof setTimeout> | undefined;
  private stableTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly key: number,
    private readonly baseUrl: string,
    channel: ChannelDto,
    /** Settles once streams outside the grid's current tiles have freed their slots. */
    private readonly departures: () => Promise<unknown>,
    private readonly onChange: () => void,
  ) {
    this.state = TileSession.initialState(channel);
  }

  private static initialState(channel: ChannelDto): TileState {
    return {
      channel,
      status: "idle",
      hlsUrl: null,
      activeVariant: getPreferredVariant() === "aac" ? "aac" : "source",
      retryInfo: null,
      error: null,
    };
  }

  get isActive(): boolean {
    return isLiveTvSessionActive(this.state.status);
  }

  tune(channel: ChannelDto): void {
    this.state = TileSession.initialState(channel);
    this.supportsVariants = true;
    this.start();
  }

  /** Opens the current channel, forgetting earlier failures but not that it needed AAC audio. */
  start(): void {
    this.history = createInitialRetryHistory();
    void this.open(this.state.activeVariant);
  }

  /** Gives the slot back and keeps the channel. Resolves once the slot is free. */
  suspend(options?: ReleaseOptions): Promise<unknown> {
    const released = this.interruptAndRelease(options);
    if (this.isActive) {
      this.update({ status: "suspended", hlsUrl: null, retryInfo: null });
    }
    return released;
  }

  readonly reportPlaying = (): void => {
    if (!this.isActive) {
      return;
    }
    this.stableTimer ??= setTimeout(() => {
      this.stableTimer = undefined;
      this.history = createInitialRetryHistory();
    }, STABLE_PLAYBACK_RESET_MS);
    if (this.state.status !== "playing" || this.state.retryInfo !== null) {
      this.update({ status: "playing", retryInfo: null });
    }
  };

  readonly reportFailure = (failure: LiveStreamFailure): void => {
    if (!this.isActive) {
      return;
    }
    clearTimeout(this.retryTimer);
    this.clearStableTimer();

    const { activeVariant } = this.state;
    const canUseAac = activeVariant === "source" && this.supportsVariants;
    const isUnplayable =
      failure.kind === "AUDIO_CODEC_UNSUPPORTED" ||
      (failure.kind === "VIDEO_STALL_OR_DECODE" && failure.reason !== "stall_timeout");
    if (isUnplayable && !canUseAac) {
      this.fail(UNPLAYABLE_ERROR);
      return;
    }

    // Without other variants, the policy reconnects to the same one instead of converting video.
    const decision = decideLiveRetry(
      { ...failure, currentVariant: activeVariant, supportsVariants: canUseAac },
      this.history,
      Date.now(),
    );
    if (decision.action === "give_up") {
      this.fail(buildErrorState(decision.errorKind, decision.reason));
      return;
    }

    this.history = decision.history;
    const variant: TileVariant = decision.nextVariant === null ? activeVariant : "aac";
    const { attempt, maxAttempts, nextVariant } = decision;
    const retryInfo: LiveTvRetryInfo = { attempt, maxAttempts, nextVariant };
    if (decision.refreshUrl) {
      void this.interruptAndRelease();
    }
    this.update({ status: "retrying", hlsUrl: this.ownedUrl, retryInfo });
    this.retryTimer = setTimeout(() => {
      if (this.ownedUrl) {
        // The gateway was briefly unavailable. Showing the same stream again reloads it.
        this.update({ status: "tuning" });
      } else {
        void this.open(variant, "retrying", retryInfo);
      }
    }, decision.delayMs);
  };

  private update(changes: Partial<TileState>): void {
    this.state = { ...this.state, ...changes };
    this.onChange();
  }

  private clearStableTimer(): void {
    clearTimeout(this.stableTimer);
    this.stableTimer = undefined;
  }

  /** Invalidates all pending work and deletes the session. Resolves once the slot is free. */
  private interruptAndRelease(options?: ReleaseOptions): Promise<unknown> {
    this.generation += 1;
    clearTimeout(this.retryTimer);
    clearTimeout(this.renewalTimer);
    this.clearStableTimer();
    const url = this.ownedUrl;
    this.ownedUrl = null;
    if (url) {
      this.trackRelease(deleteHlsSession(url, options));
    }
    return this.releasing;
  }

  private trackRelease(release: Promise<unknown>): void {
    this.releasing = Promise.allSettled([this.releasing, release]);
  }

  private fail(error: LiveTvPlaybackError): void {
    void this.interruptAndRelease();
    this.update({ status: "error", hlsUrl: null, retryInfo: null, error });
  }

  private async open(
    variant: TileVariant,
    status: "tuning" | "retrying" = "tuning",
    retryInfo: LiveTvRetryInfo | null = null,
  ): Promise<void> {
    const released = this.interruptAndRelease();
    const generation = this.generation;
    this.update({ status, hlsUrl: null, activeVariant: variant, retryInfo, error: null });

    await Promise.all([released, this.departures()]);
    if (generation !== this.generation) {
      return;
    }

    let response: StreamIssuanceResponse;
    try {
      response = await this.requestStream(generation, variant);
    } catch (error: unknown) {
      if (generation === this.generation) {
        this.reportFailure(mapIssuanceError(error));
      }
      return;
    }
    if (generation !== this.generation) {
      return;
    }

    // An older gateway ignores the variant and answers with the original stream.
    const isAacIgnored = variant === "aac" && response.variant === "source";
    if (isAacIgnored) {
      this.supportsVariants = false;
    }
    this.update({
      status: "tuning",
      hlsUrl: response.url,
      activeVariant: isAacIgnored ? "source" : variant,
    });

    const renewalDelayMs = computeRenewalDelayMs(response.expiresAt);
    if (renewalDelayMs !== null) {
      this.renewalTimer = setTimeout(() => {
        void this.open(this.state.activeVariant);
      }, renewalDelayMs);
    }
  }

  /** Takes ownership of the issued session, or deletes it when the tile has moved on. */
  private requestStream(generation: number, variant: TileVariant): Promise<StreamIssuanceResponse> {
    const request = issueHlsStream(this.baseUrl, this.state.channel.id, variant).then(
      async (response) => {
        if (generation === this.generation) {
          this.ownedUrl = response.url;
        } else {
          await deleteHlsSession(response.url);
        }
        return response;
      },
    );
    this.trackRelease(request);
    return request;
  }
}

export interface MultiViewTileView {
  key: number;
  state: TileState;
  reportPlaying: () => void;
  reportFailure: (failure: LiveStreamFailure) => void;
}

export interface MultiViewSnapshot {
  tiles: readonly MultiViewTileView[];
  /** The one tile with sound. Null only when the grid is empty. */
  audibleKey: number | null;
}

/**
 * The grid's tiles and their stream sessions, as an external store.
 *
 * Tiles never hold more than one slot each, because a tile's DELETE finishes before its next POST.
 * Slots held by anything that is no longer a tile, such as a removed tile or the single player,
 * are `departures`, and every new stream waits for those. Tiles do not wait for each other.
 */
export class MultiViewController {
  private readonly listeners = new Set<() => void>();
  private sessions: TileSession[];
  private audibleKey: number | null;
  private departures: Promise<unknown> = Promise.resolve();
  private nextKey = 1;
  private snapshot: MultiViewSnapshot;

  constructor(
    private readonly baseUrl: string,
    channels: readonly ChannelDto[],
  ) {
    this.sessions = channels
      .slice(0, MAX_MULTI_VIEW_TILES)
      .map((channel) => this.createSession(channel));
    this.audibleKey = this.sessions[0]?.key ?? null;
    this.snapshot = this.buildSnapshot();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): MultiViewSnapshot => this.snapshot;

  /** Starts every tile that is not playing, once `ready` settles. */
  openAll(ready: Promise<unknown>): void {
    this.trackDeparture(ready);
    for (const session of this.sessions) {
      if (!session.isActive) {
        session.start();
      }
    }
  }

  /** Stops every tile, keeping its channel. Resolves once the grid holds no slot. */
  releaseAll(options?: ReleaseOptions): Promise<unknown> {
    const releases = this.sessions.map((session) => session.suspend(options));
    return Promise.allSettled([this.departures, ...releases]);
  }

  add(channel: ChannelDto): void {
    if (this.sessions.length >= MAX_MULTI_VIEW_TILES || this.hasChannel(channel.id)) {
      return;
    }
    const session = this.createSession(channel);
    this.sessions = [...this.sessions, session];
    this.audibleKey ??= session.key;
    session.start();
  }

  replace(key: number, channel: ChannelDto): void {
    if (!this.hasChannel(channel.id)) {
      this.find(key)?.tune(channel);
    }
  }

  remove(key: number): void {
    const session = this.find(key);
    if (!session) {
      return;
    }
    this.sessions = this.sessions.filter((item) => item !== session);
    if (this.audibleKey === key) {
      this.audibleKey = this.sessions[0]?.key ?? null;
    }
    this.trackDeparture(session.suspend());
    this.emit();
  }

  retry(key: number): void {
    this.find(key)?.start();
  }

  setAudible(key: number): void {
    if (this.find(key)) {
      this.audibleKey = key;
      this.emit();
    }
  }

  private find(key: number): TileSession | undefined {
    return this.sessions.find((session) => session.key === key);
  }

  private hasChannel(channelId: number): boolean {
    return this.sessions.some((session) => session.state.channel.id === channelId);
  }

  private createSession(channel: ChannelDto): TileSession {
    const key = this.nextKey;
    this.nextKey += 1;
    return new TileSession(
      key,
      this.baseUrl,
      channel,
      () => this.departures,
      () => this.emit(),
    );
  }

  private trackDeparture(release: Promise<unknown>): void {
    this.departures = Promise.allSettled([this.departures, release]);
  }

  private buildSnapshot(): MultiViewSnapshot {
    return {
      tiles: this.sessions.map(({ key, state, reportPlaying, reportFailure }) => ({
        key,
        state,
        reportPlaying,
        reportFailure,
      })),
      audibleKey: this.audibleKey,
    };
  }

  private emit(): void {
    this.snapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }
}
