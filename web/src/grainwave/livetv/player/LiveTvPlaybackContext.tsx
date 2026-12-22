// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useLocation } from "react-router";
import { useOptionalAuth } from "@/hooks/useAuth";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { clearGatewayEtagCache, deleteHlsSession, issueHlsStream } from "../api/gatewayClient";
import { isProfileAllowedLiveTv } from "../api/profileAccess";
import { liveTvKeys } from "../api/queries";
import type { ChannelDto, StreamVariant } from "../api/types";
import {
  createInitialRetryHistory,
  decideLiveRetry,
  type LiveRetryHistory,
} from "./liveRetryPolicy";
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
} from "./liveSession";
import { getPreferredVariant } from "./preferredVariant";
import { useOtherPlayback } from "./useOtherPlayback";

export { isLiveTvSessionActive };
export type { LiveTvPlaybackError, LiveTvPlaybackStatus, LiveTvRetryInfo };

export interface TuneChannelOptions {
  variantOverride?: StreamVariant;
}

export interface LiveTvPlaybackContextValue {
  status: LiveTvPlaybackStatus;
  baseUrl: string | null;
  channel: ChannelDto | null;
  lastChannelId: number | null;
  hlsUrl: string | null;
  expiresAt: string | null;
  activeVariant: StreamVariant;
  requestedVariant: StreamVariant;
  supportsVariants: boolean;
  retryInfo: LiveTvRetryInfo | null;
  error: LiveTvPlaybackError | null;
  sessionGeneration: number;
  tuneChannel: (
    baseUrl: string,
    channel: ChannelDto,
    options?: TuneChannelOptions,
  ) => Promise<void>;
  /** Tunes unless this channel already has a session, so returning from the background keeps it. */
  ensureChannelTuned: (baseUrl: string, channel: ChannelDto) => Promise<void>;
  stopPlayback: () => Promise<void>;
  /** Ends the session but keeps the channel, so `retryCurrentChannel` can resume it. */
  suspendPlayback: () => Promise<void>;
  /** The watch page's player area. Playback is in the background while this is null. */
  foregroundSlot: HTMLElement | null;
  setForegroundSlot: (slot: HTMLElement | null) => void;
  /** Leaves playback running in the background, unless it had already failed. */
  leaveWatchPage: () => void;
  switchVariant: (variant: StreamVariant) => Promise<void>;
  reportPlaybackPlaying: () => void;
  reportPlaybackFailure: (failure: LiveStreamFailure) => void;
  retryCurrentChannel: () => Promise<void>;
  /** Makes the next tune wait for a slot another player is freeing, such as a DVR HLS session. */
  registerPendingSlotRelease: (releasePromise: Promise<unknown>) => void;
}

const VALID_VARIANTS = new Set<StreamVariant>(["source", "aac", "p720_60", "p1080_30", "p720_30"]);

interface LiveTvAccessSnapshot {
  userId: string | number | null;
  profileId: string | null;
  isImpersonating: boolean;
  profileAllowed: boolean;
}

function didLiveTvAccessChange(prev: LiveTvAccessSnapshot, next: LiveTvAccessSnapshot): boolean {
  const signedOut = prev.userId !== null && next.userId === null;
  const userChanged = prev.userId !== null && next.userId !== null && prev.userId !== next.userId;
  const profileChanged = prev.profileId !== null && next.profileId !== prev.profileId;
  const enteredImpersonation = !prev.isImpersonating && next.isImpersonating;
  const becameRestricted = prev.profileAllowed && !next.profileAllowed;
  return signedOut || userChanged || profileChanged || enteredImpersonation || becameRestricted;
}

function normalizeStreamVariant(raw: string | undefined, fallback: StreamVariant): StreamVariant {
  if (raw && VALID_VARIANTS.has(raw as StreamVariant)) {
    return raw as StreamVariant;
  }
  return fallback;
}

function getInitialRequestedVariant(): StreamVariant {
  const preferred = getPreferredVariant();
  return preferred === "auto" ? "source" : preferred;
}

interface InternalPlaybackState {
  status: LiveTvPlaybackStatus;
  baseUrl: string | null;
  channel: ChannelDto | null;
  lastChannelId: number | null;
  hlsUrl: string | null;
  expiresAt: string | null;
  activeVariant: StreamVariant;
  requestedVariant: StreamVariant;
  supportsVariants: boolean;
  retryInfo: LiveTvRetryInfo | null;
  error: LiveTvPlaybackError | null;
  sessionGeneration: number;
}

const INITIAL_STATE: InternalPlaybackState = {
  status: "idle",
  baseUrl: null,
  channel: null,
  lastChannelId: null,
  hlsUrl: null,
  expiresAt: null,
  activeVariant: "source",
  requestedVariant: "source",
  supportsVariants: true,
  retryInfo: null,
  error: null,
  sessionGeneration: 0,
};

const LiveTvPlaybackContext = createContext<LiveTvPlaybackContextValue | null>(null);
/** Separate from the playback state so the app layout re-renders only when this flips. */
const LiveTvBackgroundContext = createContext(false);

export function useLiveTvPlayback(): LiveTvPlaybackContextValue {
  const ctx = useContext(LiveTvPlaybackContext);
  if (!ctx) {
    throw new Error("useLiveTvPlayback must be used within LiveTvPlaybackProvider");
  }
  return ctx;
}

export function isLiveTvWatchPath(pathname: string): boolean {
  return pathname.startsWith("/tv/watch/");
}

/** False outside the provider, and on the pages that show a full-size player. */
export function useLiveTvBackgroundBarVisible(): boolean {
  const isInBackground = useContext(LiveTvBackgroundContext);
  const { pathname } = useLocation();
  return isInBackground && !isLiveTvWatchPath(pathname) && !pathname.startsWith("/watch/");
}

export function LiveTvPlaybackProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<InternalPlaybackState>(INITIAL_STATE);
  const [foregroundSlot, setForegroundSlot] = useState<HTMLElement | null>(null);
  const queryClient = useQueryClient();
  const auth = useOptionalAuth();
  const { profile } = useCurrentProfile();

  const stateRef = useRef<InternalPlaybackState>(state);

  useLayoutEffect(() => {
    stateRef.current = state;
  });

  const activeHlsUrlRef = useRef<string | null>(null);
  const generationRef = useRef(0);
  const sessionOpQueueRef = useRef<Promise<unknown>>(Promise.resolve());
  const pendingDeleteRef = useRef<Promise<unknown>>(Promise.resolve());
  const retryHistoryRef = useRef<LiveRetryHistory>(createInitialRetryHistory());
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const renewalTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stableResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimers = useCallback(() => {
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (renewalTimerRef.current !== null) {
      clearTimeout(renewalTimerRef.current);
      renewalTimerRef.current = null;
    }
    if (stableResetTimerRef.current !== null) {
      clearTimeout(stableResetTimerRef.current);
      stableResetTimerRef.current = null;
    }
  }, []);

  const enqueueSessionOp = useCallback(<T,>(op: () => Promise<T>): Promise<T> => {
    const run = sessionOpQueueRef.current.then(op, op);
    sessionOpQueueRef.current = run.catch(() => undefined);
    return run;
  }, []);

  /**
   * Immediately clears `activeHlsUrlRef` before dispatching DELETE so no
   * concurrent caller, teardown, or `pagehide` handler can ever double-DELETE.
   */
  const takeActiveHlsUrl = useCallback((): string | null => {
    const url = activeHlsUrlRef.current;
    activeHlsUrlRef.current = null;
    return url;
  }, []);

  const releaseActiveSession = useCallback(
    (options?: { keepalive?: boolean }): Promise<unknown> => {
      const urlToDelete = takeActiveHlsUrl();
      if (!urlToDelete) {
        return pendingDeleteRef.current;
      }
      const nextDelete = enqueueSessionOp(() => deleteHlsSession(urlToDelete, options));
      pendingDeleteRef.current = nextDelete.catch(() => false);
      return pendingDeleteRef.current;
    },
    [enqueueSessionOp, takeActiveHlsUrl],
  );

  const registerPendingSlotRelease = useCallback(
    (releasePromise: Promise<unknown>): void => {
      const settled = releasePromise.catch(() => false);
      pendingDeleteRef.current = Promise.all([pendingDeleteRef.current, settled]).then(() => true);
      // Tunes run in the session queue, so holding a place in it makes them wait too.
      void enqueueSessionOp(() => settled);
    },
    [enqueueSessionOp],
  );

  const stopPlaybackInternal = useCallback(
    (options?: { clearLastChannel?: boolean }): Promise<void> => {
      generationRef.current += 1;
      clearTimers();
      retryHistoryRef.current = createInitialRetryHistory();
      const deletePromise = releaseActiveSession();
      setState((prev) => ({
        ...INITIAL_STATE,
        lastChannelId: options?.clearLastChannel ? null : prev.lastChannelId,
        sessionGeneration: generationRef.current,
      }));
      return deletePromise.then(() => undefined);
    },
    [clearTimers, releaseActiveSession],
  );

  const stopPlayback = useCallback((): Promise<void> => {
    return stopPlaybackInternal();
  }, [stopPlaybackInternal]);

  const suspendPlayback = useCallback((): Promise<void> => {
    if (!isLiveTvSessionActive(stateRef.current.status)) {
      return Promise.resolve();
    }
    // A POST still in flight sees the new generation and deletes its own session.
    generationRef.current += 1;
    clearTimers();
    retryHistoryRef.current = createInitialRetryHistory();
    const deletePromise = releaseActiveSession();
    setState((prev) => ({
      ...prev,
      status: "suspended",
      hlsUrl: null,
      expiresAt: null,
      retryInfo: null,
      error: null,
      sessionGeneration: generationRef.current,
    }));
    return deletePromise.then(() => undefined);
  }, [clearTimers, releaseActiveSession]);

  // One player at a time: Live TV stops when VOD or an audiobook starts, and the other way around.
  const stopOtherPlayback = useOtherPlayback(
    useCallback(() => {
      if (activeHlsUrlRef.current !== null || stateRef.current.status !== "idle") {
        void stopPlaybackInternal();
      }
    }, [stopPlaybackInternal]),
  );

  const leaveWatchPage = useCallback((): void => {
    if (stateRef.current.status === "error") {
      void stopPlaybackInternal();
    }
  }, [stopPlaybackInternal]);

  const scheduleRenewalRef = useRef<
    (
      gen: number,
      baseUrl: string,
      channel: ChannelDto,
      variant: StreamVariant,
      expiresAt: string,
    ) => void
  >(() => {});

  const handleFailureRef = useRef<(failure: LiveStreamFailure) => void>(() => {});

  const issueStreamForGeneration = useCallback(
    (params: {
      gen: number;
      baseUrl: string;
      channel: ChannelDto;
      variant: StreamVariant;
      isRetryOrRenewal: boolean;
      preserveSupportsFlag: boolean;
    }): Promise<void> => {
      const { gen, baseUrl, channel, variant, isRetryOrRenewal, preserveSupportsFlag } = params;
      // Strict DELETE-before-POST: the release is queued first, and a stop can already wait on it.
      void releaseActiveSession();

      return enqueueSessionOp(async () => {
        if (generationRef.current !== gen) {
          return;
        }

        let response;
        try {
          response = await issueHlsStream(baseUrl, channel.id, variant);
        } catch (err) {
          if (generationRef.current !== gen) {
            return;
          }
          handleFailureRef.current(mapIssuanceError(err));
          return;
        }

        if (generationRef.current !== gen) {
          // Superseded while POST was in flight: delete orphan inside queue before next POST.
          await deleteHlsSession(response.url);
          return;
        }

        activeHlsUrlRef.current = response.url;
        const actualVariant = normalizeStreamVariant(response.variant, variant);
        const nextSupportsVariants =
          variant !== "source" && actualVariant === "source"
            ? false
            : preserveSupportsFlag
              ? stateRef.current.supportsVariants
              : true;

        setState((prev) => ({
          ...prev,
          status: isRetryOrRenewal && prev.status === "playing" ? "playing" : "tuning",
          baseUrl,
          channel,
          hlsUrl: response.url,
          expiresAt: response.expiresAt,
          activeVariant: actualVariant,
          requestedVariant: variant,
          supportsVariants: nextSupportsVariants,
          error: null,
          sessionGeneration: gen,
        }));

        scheduleRenewalRef.current(gen, baseUrl, channel, actualVariant, response.expiresAt);
      });
    },
    [enqueueSessionOp, releaseActiveSession],
  );

  const scheduleRenewal = useCallback(
    (
      gen: number,
      baseUrl: string,
      channel: ChannelDto,
      variant: StreamVariant,
      expiresAt: string,
    ) => {
      if (renewalTimerRef.current !== null) {
        clearTimeout(renewalTimerRef.current);
        renewalTimerRef.current = null;
      }
      const delayMs = computeRenewalDelayMs(expiresAt);
      if (delayMs === null) {
        return;
      }
      renewalTimerRef.current = setTimeout(() => {
        renewalTimerRef.current = null;
        if (generationRef.current !== gen) {
          return;
        }
        // The renewed stream replaces the one a pending retry was waiting for.
        if (retryTimerRef.current !== null) {
          clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        // Detach hls.js from the outgoing URL before issuing DELETE + renewal POST.
        setState((prev) => {
          if (prev.sessionGeneration !== gen) {
            return prev;
          }
          return {
            ...prev,
            status: "tuning",
            hlsUrl: null,
            expiresAt: null,
          };
        });
        void releaseActiveSession();
        void issueStreamForGeneration({
          gen,
          baseUrl,
          channel,
          variant,
          isRetryOrRenewal: true,
          preserveSupportsFlag: true,
        });
      }, delayMs);
    },
    [issueStreamForGeneration, releaseActiveSession],
  );

  useLayoutEffect(() => {
    scheduleRenewalRef.current = scheduleRenewal;
  }, [scheduleRenewal]);

  const startTune = useCallback(
    async (
      baseUrl: string,
      channel: ChannelDto,
      options?: {
        variantOverride?: StreamVariant;
        isRetry?: boolean;
        resetRetryHistory?: boolean;
        preserveSupportsFlag?: boolean;
        retryInfo?: LiveTvRetryInfo | null;
      },
    ): Promise<void> => {
      const prevState = stateRef.current;
      const gen = generationRef.current + 1;
      generationRef.current = gen;
      clearTimers();

      if (options?.resetRetryHistory !== false) {
        retryHistoryRef.current = createInitialRetryHistory();
      }

      const nextRequestedVariant = options?.variantOverride ?? getInitialRequestedVariant();
      const baseChanged = prevState.baseUrl !== null && prevState.baseUrl !== baseUrl;
      const nextLastChannelId =
        prevState.channel && prevState.channel.id !== channel.id
          ? prevState.channel.id
          : prevState.lastChannelId;
      const preserveSupports = Boolean(options?.preserveSupportsFlag) && !baseChanged;

      setState({
        status: options?.isRetry ? "retrying" : "tuning",
        baseUrl,
        channel,
        lastChannelId: nextLastChannelId,
        hlsUrl: null,
        expiresAt: null,
        activeVariant: nextRequestedVariant,
        requestedVariant: nextRequestedVariant,
        supportsVariants: preserveSupports ? prevState.supportsVariants : true,
        retryInfo: options?.retryInfo ?? null,
        error: null,
        sessionGeneration: gen,
      });

      // Arbitrate against VOD and Audiobook playback before acquiring a live slot.
      stopOtherPlayback();

      await issueStreamForGeneration({
        gen,
        baseUrl,
        channel,
        variant: nextRequestedVariant,
        isRetryOrRenewal: Boolean(options?.isRetry),
        preserveSupportsFlag: preserveSupports,
      });
    },
    [clearTimers, issueStreamForGeneration, stopOtherPlayback],
  );

  const tuneChannel = useCallback(
    (baseUrl: string, channel: ChannelDto, options?: TuneChannelOptions): Promise<void> => {
      return startTune(baseUrl, channel, {
        variantOverride: options?.variantOverride,
        isRetry: false,
        resetRetryHistory: true,
        preserveSupportsFlag: stateRef.current.baseUrl === baseUrl && !options?.variantOverride,
      });
    },
    [startTune],
  );

  const switchVariant = useCallback(
    async (variant: StreamVariant): Promise<void> => {
      const { baseUrl, channel } = stateRef.current;
      if (!baseUrl || !channel) {
        return;
      }
      await startTune(baseUrl, channel, {
        variantOverride: variant,
        isRetry: false,
        resetRetryHistory: true,
        preserveSupportsFlag: false,
      });
    },
    [startTune],
  );

  const retryCurrentChannel = useCallback(async (): Promise<void> => {
    const { baseUrl, channel, requestedVariant } = stateRef.current;
    if (!baseUrl || !channel) {
      return;
    }
    await startTune(baseUrl, channel, {
      variantOverride: requestedVariant,
      isRetry: false,
      resetRetryHistory: true,
      preserveSupportsFlag: true,
    });
  }, [startTune]);

  const ensureChannelTuned = useCallback(
    (baseUrl: string, channel: ChannelDto): Promise<void> => {
      const current = stateRef.current;
      if (current.baseUrl === baseUrl && current.channel?.id === channel.id) {
        if (isLiveTvSessionActive(current.status)) {
          return Promise.resolve();
        }
        if (current.status === "suspended") {
          return retryCurrentChannel();
        }
      }
      return tuneChannel(baseUrl, channel);
    },
    [retryCurrentChannel, tuneChannel],
  );

  const reportPlaybackPlaying = useCallback((): void => {
    if (stableResetTimerRef.current === null) {
      const scheduledGen = generationRef.current;
      stableResetTimerRef.current = setTimeout(() => {
        stableResetTimerRef.current = null;
        if (generationRef.current !== scheduledGen) {
          return;
        }
        retryHistoryRef.current = createInitialRetryHistory();
      }, STABLE_PLAYBACK_RESET_MS);
    }
    setState((prev) => {
      if (!isLiveTvSessionActive(prev.status)) {
        return prev;
      }
      if (prev.status === "playing" && prev.retryInfo === null && prev.error === null) {
        return prev;
      }
      return {
        ...prev,
        status: "playing",
        retryInfo: null,
        error: null,
      };
    });
  }, []);

  const reportPlaybackFailure = useCallback(
    (failure: LiveStreamFailure): void => {
      const current = stateRef.current;
      if (!isLiveTvSessionActive(current.status)) {
        return;
      }
      const { baseUrl, channel, activeVariant, supportsVariants } = current;
      if (!baseUrl || !channel) {
        return;
      }

      clearTimers();

      const decision = decideLiveRetry(
        {
          ...failure,
          currentVariant: activeVariant,
          supportsVariants,
        },
        retryHistoryRef.current,
        Date.now(),
      );

      if (decision.action === "give_up") {
        void releaseActiveSession();
        const errorState = buildErrorState(decision.errorKind, decision.reason);
        setState((prev) => ({
          ...prev,
          status: "error",
          hlsUrl: null,
          expiresAt: null,
          retryInfo: null,
          error: errorState,
        }));
        return;
      }

      retryHistoryRef.current = decision.history;
      const nextVariantToUse = decision.nextVariant ?? activeVariant;
      const retryInfo: LiveTvRetryInfo = {
        attempt: decision.attempt,
        maxAttempts: decision.maxAttempts,
        nextVariant: decision.nextVariant,
      };

      // Release current slot immediately before scheduling the replacement attempt.
      if (decision.refreshUrl) {
        void releaseActiveSession();
      } else if (current.hlsUrl && current.expiresAt) {
        // The same URL stays in use, so it still has to be renewed before it expires.
        scheduleRenewal(generationRef.current, baseUrl, channel, activeVariant, current.expiresAt);
      }

      setState((prev) => ({
        ...prev,
        status: "retrying",
        hlsUrl: decision.refreshUrl ? null : prev.hlsUrl,
        expiresAt: decision.refreshUrl ? null : prev.expiresAt,
        retryInfo,
        error: null,
      }));

      const scheduledGen = generationRef.current;
      retryTimerRef.current = setTimeout(() => {
        retryTimerRef.current = null;
        if (generationRef.current !== scheduledGen) {
          return;
        }
        if (decision.refreshUrl) {
          void startTune(baseUrl, channel, {
            variantOverride: nextVariantToUse,
            isRetry: true,
            resetRetryHistory: false,
            preserveSupportsFlag: true,
            retryInfo,
          });
        } else {
          // Non-refresh retry (e.g. 503 with existing URL or re-attempting same URL).
          if (!activeHlsUrlRef.current) {
            void startTune(baseUrl, channel, {
              variantOverride: nextVariantToUse,
              isRetry: true,
              resetRetryHistory: false,
              preserveSupportsFlag: true,
              retryInfo,
            });
          } else {
            setState((prev) => ({
              ...prev,
              status: "tuning",
              retryInfo,
            }));
          }
        }
      }, decision.delayMs);
    },
    [clearTimers, releaseActiveSession, scheduleRenewal, startTune],
  );

  useLayoutEffect(() => {
    handleFailureRef.current = reportPlaybackFailure;
  }, [reportPlaybackFailure]);

  // Teardown on sign-out, profile switch, impersonation, or parental restriction.
  const userId = auth?.user?.id ?? null;
  const profileId = profile?.id ?? null;
  const isImpersonating = Boolean(auth?.isImpersonating);
  const profileAllowed = isProfileAllowedLiveTv(profile);
  const prevAccessCacheRef = useRef<LiveTvAccessSnapshot>({
    userId,
    profileId,
    isImpersonating,
    profileAllowed,
  });
  const prevAccessRef = useRef<LiveTvAccessSnapshot>({
    userId,
    profileId,
    isImpersonating,
    profileAllowed,
  });

  // Clear ETag cache before child queries run in useEffect.
  useLayoutEffect(() => {
    const next: LiveTvAccessSnapshot = {
      userId,
      profileId,
      isImpersonating,
      profileAllowed,
    };
    const prev = prevAccessCacheRef.current;
    prevAccessCacheRef.current = next;

    if (didLiveTvAccessChange(prev, next)) {
      clearGatewayEtagCache();
    }
  }, [isImpersonating, profileAllowed, profileId, userId]);

  useEffect(() => {
    const next: LiveTvAccessSnapshot = {
      userId,
      profileId,
      isImpersonating,
      profileAllowed,
    };
    const prev = prevAccessRef.current;
    prevAccessRef.current = next;

    if (didLiveTvAccessChange(prev, next)) {
      void stopPlaybackInternal({ clearLastChannel: true });
      queryClient.removeQueries({ queryKey: liveTvKeys.all });
    }
  }, [isImpersonating, profileAllowed, profileId, queryClient, stopPlaybackInternal, userId]);

  // Free gateway stream slot immediately on page close / navigation away.
  useEffect(() => {
    const handlePageHide = () => {
      const url = takeActiveHlsUrl();
      if (!url) {
        return;
      }
      void deleteHlsSession(url, { keepalive: true });
    };

    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      generationRef.current += 1;
      clearTimers();
      const url = takeActiveHlsUrl();
      if (url) {
        void deleteHlsSession(url, { keepalive: true });
      }
    };
  }, [clearTimers, takeActiveHlsUrl]);

  const value = useMemo<LiveTvPlaybackContextValue>(
    () => ({
      ...state,
      tuneChannel,
      ensureChannelTuned,
      stopPlayback,
      suspendPlayback,
      foregroundSlot,
      setForegroundSlot,
      leaveWatchPage,
      switchVariant,
      reportPlaybackPlaying,
      reportPlaybackFailure,
      retryCurrentChannel,
      registerPendingSlotRelease,
    }),
    [
      ensureChannelTuned,
      foregroundSlot,
      leaveWatchPage,
      registerPendingSlotRelease,
      reportPlaybackFailure,
      reportPlaybackPlaying,
      retryCurrentChannel,
      state,
      stopPlayback,
      suspendPlayback,
      switchVariant,
      tuneChannel,
    ],
  );

  return (
    <LiveTvPlaybackContext.Provider value={value}>
      <LiveTvBackgroundContext.Provider value={state.status !== "idle" && foregroundSlot === null}>
        {children}
      </LiveTvBackgroundContext.Provider>
    </LiveTvPlaybackContext.Provider>
  );
}
