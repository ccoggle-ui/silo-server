// SPDX-License-Identifier: AGPL-3.0-or-later
import { GatewayProblemError, GatewayUnreachableError } from "../api/gatewayClient";
import type { StreamVariant } from "../api/types";
import { describeStreamLimitReason, type LiveErrorKind, type LiveFailure } from "./liveRetryPolicy";
import { formatVariantLabel } from "./preferredVariant";

/*
 * What one live stream session goes through, shared by the single player and multi-view.
 */

/**
 * `suspended` keeps the channel but holds no stream: the background player gave its slot back,
 * and tuning again resumes it.
 */
export type LiveTvPlaybackStatus =
  | "idle"
  | "tuning"
  | "playing"
  | "retrying"
  | "error"
  | "suspended";

/** The session holds a stream slot, or is about to ask for one. */
export function isLiveTvSessionActive(status: LiveTvPlaybackStatus): boolean {
  return status === "tuning" || status === "playing" || status === "retrying";
}

export interface LiveTvRetryInfo {
  attempt: number;
  maxAttempts: number;
  nextVariant: StreamVariant | null;
}

export interface LiveTvPlaybackError {
  kind: LiveErrorKind;
  title: string;
  detail: string;
  reason?: string;
}

/** A failure as the player or the gateway reports it, before the session adds its variant. */
export type LiveStreamFailure = Omit<LiveFailure, "currentVariant" | "supportsVariants">;

const RENEWAL_LEAD_MS = 30 * 60_000;
const RENEWAL_SHORT_TTL_THRESHOLD_MS = 35 * 60_000;
const RENEWAL_MIN_DELAY_MS = 30_000;
/** How long a stream must play before its earlier failures are forgotten. */
export const STABLE_PLAYBACK_RESET_MS = 10_000;

export function computeRenewalDelayMs(expiresAt: string): number | null {
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresMs)) {
    return null;
  }
  const remainingMs = expiresMs - Date.now();
  if (remainingMs <= 0) {
    return null;
  }
  if (remainingMs < RENEWAL_SHORT_TTL_THRESHOLD_MS) {
    return Math.max(RENEWAL_MIN_DELAY_MS, Math.round(remainingMs * 0.8));
  }
  return remainingMs - RENEWAL_LEAD_MS;
}

export function buildErrorState(
  errorKind: LiveErrorKind,
  reason: string | undefined,
): LiveTvPlaybackError {
  if (errorKind === "not_enabled") {
    return {
      kind: errorKind,
      title: "Live TV unavailable",
      detail: "Live TV is not enabled for this account on the gateway.",
      reason,
    };
  }
  if (errorKind === "unauthorized") {
    return {
      kind: errorKind,
      title: "Session expired",
      detail: "Your session is no longer authorized for Live TV. Sign in again and retry.",
      reason,
    };
  }
  if (reason === "not_found") {
    return {
      kind: errorKind,
      title: "Channel unavailable",
      detail: "This channel could not be found on the Live TV gateway.",
      reason,
    };
  }
  const described = describeStreamLimitReason(reason);
  return {
    kind: errorKind,
    title: described.title,
    detail: described.detail,
    reason,
  };
}

export function mapIssuanceError(err: unknown): LiveStreamFailure {
  if (err instanceof GatewayProblemError) {
    if (err.status === 401) {
      return { kind: "UNAUTHORIZED", status: 401, reason: err.reason ?? err.code };
    }
    if (err.status === 403) {
      if (err.code === "livetv_not_enabled" || err.reason === "livetv_not_enabled") {
        return { kind: "NOT_ENABLED", status: 403, reason: "livetv_not_enabled" };
      }
      return { kind: "FORBIDDEN", status: 403, reason: err.reason ?? err.code };
    }
    if (err.status === 404) {
      return { kind: "NOT_FOUND", status: 404, reason: err.reason ?? err.code };
    }
    if (err.status === 429) {
      return { kind: "STREAM_LIMIT", status: 429, reason: err.reason ?? err.code };
    }
    if (err.status === 503 || err.status >= 500) {
      return {
        kind: "UNAVAILABLE",
        status: err.status,
        reason: err.reason ?? (err.status === 503 ? "backend_unavailable" : err.code),
        retryAfterMs: err.retryAfterMs,
      };
    }
    return { kind: "UNKNOWN", status: err.status, reason: err.reason ?? err.code };
  }
  if (err instanceof GatewayUnreachableError) {
    return { kind: "UNAVAILABLE", reason: "backend_unavailable" };
  }
  return { kind: "UNKNOWN" };
}

/** What to show while a stream connects, or null when it is not connecting. */
export function describeConnecting(
  status: LiveTvPlaybackStatus,
  retryInfo: LiveTvRetryInfo | null,
  channelName: string,
): string | null {
  if (status !== "tuning" && status !== "retrying") {
    return null;
  }
  if (retryInfo) {
    if (retryInfo.nextVariant === "aac") {
      return "Switching to AAC audio compatibility...";
    }
    if (retryInfo.nextVariant) {
      return `Switching to ${formatVariantLabel(retryInfo.nextVariant)}...`;
    }
    return `Reconnecting (attempt ${retryInfo.attempt} of ${retryInfo.maxAttempts})...`;
  }
  return status === "retrying" ? "Reconnecting..." : `Tuning ${channelName}...`;
}
