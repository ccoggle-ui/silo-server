// SPDX-License-Identifier: AGPL-3.0-or-later
import { nextTuneChannel, type SportsTuneTarget } from "../sports/tuneOrder";
import type { LiveTvPlaybackError } from "./liveSession";

export const MAX_SPORTS_WATCH_TARGETS = 50;

/**
 * The game and playable channels the viewer started from Sports, passed to the watch page as
 * navigation state so a channel-specific failure can offer the next channel carrying the game.
 */
export interface SportsWatchContext {
  gameTitle: string;
  targets: SportsTuneTarget[];
  currentChannelId?: string;
}

export interface SportsWatchLocationState {
  sportsWatch: SportsWatchContext;
}

function normalizeTarget(raw: unknown): SportsTuneTarget | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const channelId = typeof record.channelId === "string" ? record.channelId.trim() : "";
  const streamId = record.streamId;
  const name = typeof record.name === "string" ? record.name.trim() : "";
  if (
    !channelId ||
    typeof streamId !== "number" ||
    !Number.isSafeInteger(streamId) ||
    streamId <= 0 ||
    !name
  ) {
    return null;
  }
  const teamarr = typeof record.teamarr === "boolean" ? record.teamarr : false;
  const source =
    typeof record.source === "string" && record.source.trim() ? record.source.trim() : "unknown";
  const confirmed = typeof record.confirmed === "boolean" ? record.confirmed : false;
  const label =
    typeof record.label === "string" && record.label.trim() ? record.label.trim() : undefined;

  return label !== undefined
    ? { channelId, streamId, name, teamarr, source, confirmed, label }
    : { channelId, streamId, name, teamarr, source, confirmed };
}

function capTargets(
  targets: readonly SportsTuneTarget[],
  chosenChannelId?: string,
): SportsTuneTarget[] {
  if (targets.length <= MAX_SPORTS_WATCH_TARGETS) {
    return [...targets];
  }
  const chosenIndex = chosenChannelId
    ? targets.findIndex((target) => target.channelId === chosenChannelId)
    : -1;
  if (chosenIndex < 0) {
    return targets.slice(0, MAX_SPORTS_WATCH_TARGETS);
  }
  // Keep the chosen target and as many subsequent fallback channels as fit within the cap.
  const start = Math.min(chosenIndex, targets.length - MAX_SPORTS_WATCH_TARGETS);
  return targets.slice(start, start + MAX_SPORTS_WATCH_TARGETS);
}

/**
 * Builds router location state for `/tv/watch/{streamId}` from a game's title and its ordered
 * `SportsTuneTarget` list. Spreads cleanly alongside `watchGroupState`.
 */
export function sportsWatchState(
  gameTitle: string,
  targets: readonly SportsTuneTarget[],
  chosenChannelId?: string,
): SportsWatchLocationState {
  const trimmedChosen = chosenChannelId?.trim() || undefined;
  const normalized: SportsTuneTarget[] = [];
  for (const target of targets) {
    const clean = normalizeTarget(target);
    if (clean) {
      normalized.push(clean);
    }
  }
  const capped = capTargets(normalized, trimmedChosen);
  return {
    sportsWatch:
      trimmedChosen !== undefined
        ? { gameTitle: gameTitle.trim(), targets: capped, currentChannelId: trimmedChosen }
        : { gameTitle: gameTitle.trim(), targets: capped },
  };
}

/** Defensively parses `sportsWatch` from untrusted router `location.state`. */
export function readSportsWatch(state: unknown): SportsWatchContext | null {
  if (typeof state !== "object" || state === null || !("sportsWatch" in state)) {
    return null;
  }
  const raw = (state as { sportsWatch: unknown }).sportsWatch;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.gameTitle !== "string" || !Array.isArray(record.targets)) {
    return null;
  }
  if (record.currentChannelId !== undefined && typeof record.currentChannelId !== "string") {
    return null;
  }
  const currentChannelId =
    typeof record.currentChannelId === "string"
      ? record.currentChannelId.trim() || undefined
      : undefined;

  const parsed: SportsTuneTarget[] = [];
  for (const item of record.targets) {
    const clean = normalizeTarget(item);
    if (clean) {
      parsed.push(clean);
    }
  }
  if (parsed.length === 0) {
    return null;
  }
  const targets = capTargets(parsed, currentChannelId);
  const gameTitle = record.gameTitle.trim();
  return currentChannelId !== undefined
    ? { gameTitle, targets, currentChannelId }
    : { gameTitle, targets };
}

/** Returns the next channel carrying the game after `currentStreamId`, or null when spent. */
export function nextSportsWatchTarget(
  sportsWatch: SportsWatchContext | null,
  currentStreamId: number,
): SportsTuneTarget | null {
  if (!sportsWatch || !Number.isSafeInteger(currentStreamId) || currentStreamId <= 0) {
    return null;
  }
  const current =
    sportsWatch.currentChannelId !== undefined
      ? sportsWatch.targets.find(
          (target) =>
            target.channelId === sportsWatch.currentChannelId &&
            target.streamId === currentStreamId,
        )
      : sportsWatch.targets.find((target) => target.streamId === currentStreamId);
  if (!current) {
    return null;
  }
  return nextTuneChannel(sportsWatch.targets, current.channelId);
}

/**
 * True when a failure is channel-specific (503 / backend unavailable, 429 stream limit, or a
 * timeout) so offering another channel carrying the game can help. Access errors (401/403, not
 * enabled) and 404 offer nothing.
 */
export function offersNextSportsChannel(error: LiveTvPlaybackError | null): boolean {
  if (!error) {
    return false;
  }
  if (error.kind === "upstream_unavailable" || error.kind === "stream_limit") {
    return true;
  }
  if (error.kind === "not_enabled" || error.kind === "unauthorized") {
    return false;
  }
  const reason = error.reason?.toLowerCase();
  return reason === "backend_unavailable" || (reason !== undefined && reason.includes("timeout"));
}
