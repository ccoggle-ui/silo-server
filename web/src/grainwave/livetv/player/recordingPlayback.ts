// SPDX-License-Identifier: AGPL-3.0-or-later
import { GatewayProblemError, GatewayUnreachableError } from "../api/gatewayClient";
import type { RecordingDto } from "../api/types";
import { describeStreamLimitReason } from "./liveRetryPolicy";

export const PROACTIVE_RECORDING_REFRESH_LEAD_MS = 60_000;
export const DEFAULT_RECORDING_REFRESH_MS = 240_000;
export const MIN_RECORDING_REFRESH_MS = 30_000;
export const SPORTS_HIDE_SCORES_STORAGE_KEY = "grainwave.livetv.sports.hideScores";

/**
 * Delay before proactively refreshing a signed recording URL: 60 s before it
 * expires. A missing, invalid, or past expiry, or one that leaves less than 30 s,
 * falls back to 240 s, because a device clock running ahead of the server would
 * otherwise refresh in a tight loop.
 */
export function recordingRefreshDelayMs(
  expiresAtIso: string | null | undefined,
  nowMs: number = Date.now(),
): number {
  if (!expiresAtIso) {
    return DEFAULT_RECORDING_REFRESH_MS;
  }
  const delayMs = Date.parse(expiresAtIso) - nowMs - PROACTIVE_RECORDING_REFRESH_LEAD_MS;
  // Negated so that NaN, from an invalid expiry, also falls back.
  return !(delayMs >= MIN_RECORDING_REFRESH_MS) ? DEFAULT_RECORDING_REFRESH_MS : delayMs;
}

/** Sets or replaces `start` on an fMP4 recording URL, dropping it when seeking to the beginning. */
export function buildFmp4SeekUrl(baseUrl: string, startSeconds: number): string {
  const [withoutHash = ""] = baseUrl.split("#", 1);
  const queryIndex = withoutHash.indexOf("?");
  const path = queryIndex === -1 ? withoutHash : withoutHash.slice(0, queryIndex);
  const query = new URLSearchParams(queryIndex === -1 ? "" : withoutHash.slice(queryIndex + 1));

  query.delete("start");
  const rounded = Number.isFinite(startSeconds) ? Math.round(startSeconds * 100) / 100 : 0;
  if (rounded > 0) {
    query.set("start", String(rounded));
  }
  return query.size > 0 ? `${path}?${query.toString()}` : path;
}

/** Extracts the numeric channel id from `"{backendId}:{channelId}"` or a plain numeric string. */
export function parseSportsChannelId(rawId: string): number | null {
  const match = /^(?:.+:)?(\d+)$/.exec(rawId.trim());
  if (!match) {
    return null;
  }
  const channelId = Number(match[1]);
  return Number.isSafeInteger(channelId) && channelId > 0 ? channelId : null;
}

const TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

/** Explains why a new recording covers less than was asked for, or null when it does not. */
export function describeRecordingNotice(
  recording: Pick<RecordingDto, "notice" | "recordStart">,
): string | null {
  switch (recording.notice) {
    case "starts_late": {
      const startMs = Date.parse(recording.recordStart ?? "");
      const when = Number.isFinite(startMs) ? `at ${TIME_FORMATTER.format(startMs)}` : "late";
      return `It starts ${when}, because another recording is still running.`;
    }
    case "padding_shortened":
      return "The extra time was shortened to fit another recording.";
    default:
      return null;
  }
}

export function describeRecordingError(err: unknown): string {
  if (err instanceof GatewayUnreachableError) {
    return "The Live TV server could not be reached. Check your connection and try again.";
  }
  if (!(err instanceof GatewayProblemError)) {
    return "Something went wrong with this recording. Try again in a moment.";
  }

  const code = err.code ?? err.reason;
  switch (code) {
    case "recording_conflict":
      return "This overlaps with another recording you have scheduled or in progress.";
    case "recording_limit_reached":
      return "You have reached the limit of 50 recordings. Delete one and try again.";
    case "recording_in_progress":
      return "This recording is still in progress. Try again once it has finished.";
    case "recording_completed":
      return "This recording has already finished. Reopen it to play the completed version.";
    case "recording_not_active":
      return "This recording is no longer running, so there was nothing to stop.";
    case "user_limit_reached":
    case "group_limit_reached":
    case "global_limit_reached":
    case "transcode_limit_reached":
    case "audio_transcode_limit_reached":
      return describeStreamLimitReason(code).detail;
  }

  switch (err.status) {
    case 404:
      return "This recording is no longer available. It may have been deleted.";
    case 429:
      return "The server has reached its stream limit. Stop another stream or try again shortly.";
    case 503:
      return "The recording service is temporarily unavailable. Try again in a moment.";
    default:
      return err.message;
  }
}

export function getSportsHideScores(): boolean {
  if (typeof window === "undefined") {
    return true;
  }
  try {
    return window.localStorage.getItem(SPORTS_HIDE_SCORES_STORAGE_KEY) !== "false";
  } catch {
    return true;
  }
}

export function setSportsHideScores(hidden: boolean): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(SPORTS_HIDE_SCORES_STORAGE_KEY, String(hidden));
  } catch {
    // Ignore storage failures (for example restricted browsing contexts).
  }
}
