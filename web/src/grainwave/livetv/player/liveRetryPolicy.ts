// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StreamVariant } from "../api/types";

export const WEB_VARIANT_LADDER: readonly StreamVariant[] = ["source", "aac", "p720_60", "p720_30"];

const URL_REFRESH_BACKOFF_MS: readonly number[] = [0, 1_000, 2_000, 4_000, 8_000];
const MAX_URL_REFRESHES = 5;
const URL_REFRESH_WINDOW_MS = 60_000;
const MAX_AUTH_REFRESHES = 1;
const MAX_UNAVAILABLE_RETRIES = 3;
const DEFAULT_RETRY_AFTER_MS = 3_000;
const MAX_VARIANT_STEPS = 3;
const VARIANT_STEP_DELAY_MS = 750;

export type LiveFailureKind =
  | "AUDIO_CODEC_UNSUPPORTED"
  | "VIDEO_STALL_OR_DECODE"
  | "IO"
  | "EOF"
  | "BEHIND_LIVE_WINDOW"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "UNAVAILABLE"
  | "STREAM_LIMIT"
  | "NOT_ENABLED"
  | "NOT_FOUND"
  | "UNKNOWN";

export interface LiveFailure {
  kind: LiveFailureKind;
  currentVariant?: StreamVariant;
  retryAfterMs?: number;
  reason?: string;
  status?: number;
  supportsVariants?: boolean;
}

export interface LiveRetryHistory {
  urlRefreshCount: number;
  urlRefreshWindowStartMs: number | null;
  authRefreshCount: number;
  unavailableRetryCount: number;
  variantStepCount: number;
}

export type LiveErrorKind =
  | "not_enabled"
  | "unauthorized"
  | "stream_limit"
  | "upstream_unavailable"
  | "unexpected";

export type LiveRetryDecision =
  | {
      action: "retry";
      delayMs: number;
      refreshUrl: boolean;
      nextVariant: StreamVariant | null;
      attempt: number;
      maxAttempts: number;
      history: LiveRetryHistory;
    }
  | {
      action: "give_up";
      reason: string;
      errorKind: LiveErrorKind;
    };

export function createInitialRetryHistory(): LiveRetryHistory {
  return {
    urlRefreshCount: 0,
    urlRefreshWindowStartMs: null,
    authRefreshCount: 0,
    unavailableRetryCount: 0,
    variantStepCount: 0,
  };
}

export function nextVariant(current: StreamVariant): StreamVariant | null {
  const index = WEB_VARIANT_LADDER.indexOf(current);
  if (index === -1 || index >= WEB_VARIANT_LADDER.length - 1) {
    return null;
  }
  return WEB_VARIANT_LADDER[index + 1] ?? null;
}

function decideIoRefresh(history: LiveRetryHistory, nowMs: number): LiveRetryDecision {
  if (history.urlRefreshCount >= MAX_URL_REFRESHES) {
    return {
      action: "give_up",
      errorKind: "upstream_unavailable",
      reason: "upstream_unavailable",
    };
  }
  const windowStart = history.urlRefreshWindowStartMs ?? nowMs;
  if (nowMs - windowStart >= URL_REFRESH_WINDOW_MS) {
    return {
      action: "give_up",
      errorKind: "upstream_unavailable",
      reason: "upstream_unavailable",
    };
  }
  const attempt = history.urlRefreshCount + 1;
  const fallbackDelay = URL_REFRESH_BACKOFF_MS[URL_REFRESH_BACKOFF_MS.length - 1] ?? 8_000;
  const delayMs = URL_REFRESH_BACKOFF_MS[attempt - 1] ?? fallbackDelay;
  return {
    action: "retry",
    delayMs,
    refreshUrl: true,
    nextVariant: null,
    attempt,
    maxAttempts: MAX_URL_REFRESHES,
    history: {
      ...history,
      urlRefreshCount: attempt,
      urlRefreshWindowStartMs: windowStart,
    },
  };
}

function decideAuthRefresh(failure: LiveFailure, history: LiveRetryHistory): LiveRetryDecision {
  if (history.authRefreshCount >= MAX_AUTH_REFRESHES) {
    return {
      action: "give_up",
      errorKind: "unauthorized",
      reason: failure.reason || "unauthorized",
    };
  }
  const attempt = history.authRefreshCount + 1;
  return {
    action: "retry",
    delayMs: 0,
    refreshUrl: true,
    nextVariant: null,
    attempt,
    maxAttempts: MAX_AUTH_REFRESHES,
    history: {
      ...history,
      authRefreshCount: attempt,
    },
  };
}

function decideUnavailable(failure: LiveFailure, history: LiveRetryHistory): LiveRetryDecision {
  if (history.unavailableRetryCount >= MAX_UNAVAILABLE_RETRIES) {
    return {
      action: "give_up",
      errorKind: "upstream_unavailable",
      reason: failure.reason || "backend_unavailable",
    };
  }
  const attempt = history.unavailableRetryCount + 1;
  return {
    action: "retry",
    delayMs: failure.retryAfterMs ?? DEFAULT_RETRY_AFTER_MS,
    refreshUrl: false,
    nextVariant: null,
    attempt,
    maxAttempts: MAX_UNAVAILABLE_RETRIES,
    history: {
      ...history,
      unavailableRetryCount: attempt,
    },
  };
}

export function decideLiveRetry(
  failure: LiveFailure,
  history: LiveRetryHistory,
  nowMs: number,
): LiveRetryDecision {
  const current = failure.currentVariant ?? "source";
  const supportsVariants = failure.supportsVariants !== false;

  switch (failure.kind) {
    case "AUDIO_CODEC_UNSUPPORTED": {
      if (
        supportsVariants &&
        current === "source" &&
        history.variantStepCount < MAX_VARIANT_STEPS
      ) {
        const attempt = history.variantStepCount + 1;
        return {
          action: "retry",
          delayMs: 0,
          refreshUrl: true,
          nextVariant: "aac",
          attempt,
          maxAttempts: MAX_VARIANT_STEPS,
          history: {
            ...history,
            variantStepCount: attempt,
          },
        };
      }
      if (supportsVariants && history.variantStepCount < MAX_VARIANT_STEPS) {
        const stepped = nextVariant(current);
        if (stepped) {
          const attempt = history.variantStepCount + 1;
          return {
            action: "retry",
            delayMs: VARIANT_STEP_DELAY_MS,
            refreshUrl: true,
            nextVariant: stepped,
            attempt,
            maxAttempts: MAX_VARIANT_STEPS,
            history: {
              ...history,
              variantStepCount: attempt,
            },
          };
        }
      }
      return {
        action: "give_up",
        errorKind: "unexpected",
        reason: failure.reason || "audio_codec_unsupported",
      };
    }

    case "VIDEO_STALL_OR_DECODE": {
      if (supportsVariants && history.variantStepCount < MAX_VARIANT_STEPS) {
        const stepped = nextVariant(current);
        if (stepped) {
          const attempt = history.variantStepCount + 1;
          return {
            action: "retry",
            delayMs: VARIANT_STEP_DELAY_MS,
            refreshUrl: true,
            nextVariant: stepped,
            attempt,
            maxAttempts: MAX_VARIANT_STEPS,
            history: {
              ...history,
              variantStepCount: attempt,
            },
          };
        }
      }
      return decideIoRefresh(history, nowMs);
    }

    case "IO":
    case "EOF":
    case "BEHIND_LIVE_WINDOW":
      return decideIoRefresh(history, nowMs);

    case "UNAUTHORIZED":
    case "FORBIDDEN":
      return decideAuthRefresh(failure, history);

    case "UNAVAILABLE":
      return decideUnavailable(failure, history);

    case "STREAM_LIMIT":
      return {
        action: "give_up",
        errorKind: "stream_limit",
        reason: failure.reason || (failure.status ? `http_${failure.status}` : "stream_limit"),
      };

    case "NOT_ENABLED":
      return {
        action: "give_up",
        errorKind: "not_enabled",
        reason: failure.reason || "livetv_not_enabled",
      };

    case "NOT_FOUND":
      return {
        action: "give_up",
        errorKind: "unexpected",
        reason: failure.reason || "not_found",
      };

    case "UNKNOWN":
      return {
        action: "give_up",
        errorKind: "unexpected",
        reason: failure.reason || "unknown",
      };
  }
}

export function describeStreamLimitReason(reason: string | undefined): {
  title: string;
  detail: string;
} {
  switch (reason) {
    case "user_limit_reached":
      return {
        title: "Stream limit reached",
        detail:
          "Your account is already playing the maximum number of live streams. Stop another stream and try again.",
      };
    case "group_limit_reached":
      return {
        title: "Shared stream limit reached",
        detail:
          "Your household or group is already using all of its live stream slots. Wait for someone to finish watching and try again.",
      };
    case "global_limit_reached":
      return {
        title: "Server stream limit reached",
        detail:
          "All live TV stream slots on the server are currently in use. Try again in a moment.",
      };
    case "transcode_limit_reached":
      return {
        title: "Video transcode limit reached",
        detail:
          "The server is already running its maximum number of live video transcodes. Try again shortly.",
      };
    case "audio_transcode_limit_reached":
      return {
        title: "Audio transcode limit reached",
        detail:
          "The server is already running its maximum number of live audio transcodes. Try again shortly.",
      };
    case "backend_unavailable":
      return {
        title: "Live TV backend unavailable",
        detail:
          "The Live TV backend is temporarily unreachable. Wait a moment and try playing this channel again.",
      };
    default:
      return {
        title: "Unable to start stream",
        detail: "The Live TV server could not start this stream right now. Try again in a moment.",
      };
  }
}
