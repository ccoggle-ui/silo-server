// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  FollowedTeamDto,
  ScheduleGameDto,
  SportsGameChannelDto,
  UserReminderDto,
} from "../api/types";
import { parseSportsChannelId } from "../player/recordingPlayback";
import { isGameFollowed } from "../sports/hubSections";
import { tuneOrder } from "../sports/tuneOrder";
import { reminderKey } from "./reminderNotifier";

/** How long a game or move that failed waits before the next try. */
export const FOLLOW_REMINDER_RETRY_MS = 10 * 60_000;
/** How often the 2-day schedule window refreshes while a Live TV tab stays open. */
export const FOLLOW_REMINDER_REFRESH_MS = 5 * 60_000;
/** Schedule window length starting from today in the viewer's time zone. */
export const FOLLOW_REMINDER_SCHEDULE_DAYS = 2;
/** Drop persisted handled game entries once their game started more than a day ago. */
export const HANDLED_GAME_RETENTION_MS = 24 * 60 * 60_000;
export const TEAM_CHANNELS_FEATURE = "sports.teamChannels";
export const HANDLED_GAMES_STORAGE_PREFIX = "grainwave.livetv.followReminders.handled.";

export interface FollowReminderScope {
  userId: string | number | null | undefined;
  profileId: string | null | undefined;
  baseUrl: string | null | undefined;
}

export interface GameChannelRef {
  key: string;
  gameId: string;
  streamId: number | null;
}

export interface MoveCandidate {
  channel: GameChannelRef;
  reminders: UserReminderDto[];
}

export interface HandledGameRecord {
  gameId: string;
  startMs: number;
}

export interface PlanFollowReminderCreatesInput {
  games: readonly ScheduleGameDto[];
  followedTeams: readonly FollowedTeamDto[];
  reminders: readonly UserReminderDto[];
  nowMs: number;
  handledGameIds: ReadonlySet<string>;
  createRetryAtMs: ReadonlyMap<string, number>;
}

export interface CreatePlanResult {
  gamesToCreate: ScheduleGameDto[];
  alreadyReminded: HandledGameRecord[];
}

export interface PlanFollowReminderMovesInput {
  games: readonly ScheduleGameDto[];
  reminders: readonly UserReminderDto[];
  nowMs: number;
  settledChannels: ReadonlySet<string>;
  moveRetryAtMs: ReadonlyMap<string, number>;
  teamChannelsEnabled: boolean;
}

export interface PlanFollowRemindersInput
  extends PlanFollowReminderCreatesInput, PlanFollowReminderMovesInput {}

export interface FollowReminderPlan extends CreatePlanResult {
  moveCandidates: MoveCandidate[];
}

export type ChannelMoveDecision =
  | { action: "retry" }
  | { action: "settle" }
  | { action: "move"; toStreamId: number };

/** Epoch milliseconds of a reminder or game start timestamp, or null when unreadable. */
export function parseReminderStartMs(startUtc: string): number | null {
  const ms = Date.parse(startUtc);
  return Number.isFinite(ms) ? ms : null;
}

export function hasUpcomingReminder(reminders: readonly UserReminderDto[], nowMs: number): boolean {
  return reminders.some((reminder) => {
    const startMs = parseReminderStartMs(reminder.startUtc);
    return startMs !== null && startMs > nowMs;
  });
}

export function shouldSyncFollowReminders(
  follows: readonly FollowedTeamDto[],
  reminders: readonly UserReminderDto[],
  nowMs: number,
): boolean {
  return follows.length > 0 || hasUpcomingReminder(reminders, nowMs);
}

export function hasTeamChannelsFeature(features: readonly string[] | null | undefined): boolean {
  return Boolean(features?.includes(TEAM_CHANNELS_FEATURE));
}

export function followReminderScopeKey(scope: FollowReminderScope): string {
  return `${scope.userId ?? ""}|${scope.profileId ?? ""}|${scope.baseUrl ?? ""}`;
}

export function handledGamesStorageKey(scope: FollowReminderScope): string {
  return `${HANDLED_GAMES_STORAGE_PREFIX}${followReminderScopeKey(scope)}`;
}

export function gameChannelKey(gameId: string, streamId: number | null): string {
  return `${gameId}|${streamId === null ? "none" : streamId}`;
}

export function gameAllIds(game: Pick<ScheduleGameDto, "id" | "aliases">): string[] {
  const aliases = game.aliases ?? [];
  return aliases.length === 0 ? [game.id] : [game.id, ...aliases];
}

function hasReminderInKeySet(
  game: Pick<ScheduleGameDto, "id" | "aliases">,
  existingKeys: ReadonlySet<string>,
): boolean {
  for (const id of gameAllIds(game)) {
    if (
      existingKeys.has(reminderKey({ kind: "game", refId: id })) ||
      existingKeys.has(reminderKey({ kind: "programme", refId: id }))
    ) {
      return true;
    }
  }
  return false;
}

export function gameHasReminder(
  game: Pick<ScheduleGameDto, "id" | "aliases">,
  reminders: readonly UserReminderDto[],
): boolean {
  return hasReminderInKeySet(game, new Set(reminders.map(reminderKey)));
}

export function isGameHandled(
  game: Pick<ScheduleGameDto, "id" | "aliases">,
  handledGameIds: ReadonlySet<string>,
): boolean {
  return gameAllIds(game).some((id) => handledGameIds.has(id));
}

export function isSameReminder(a: UserReminderDto, b: UserReminderDto): boolean {
  return (
    a.kind === b.kind &&
    a.refId === b.refId &&
    a.channelId === b.channelId &&
    a.startUtc === b.startUtc &&
    a.title === b.title
  );
}

/**
 * Picks upcoming followed games that need a reminder created, and reports those that already have
 * a reminder of either kind (canonical id or alias) so later deletion does not recreate them.
 */
export function planFollowReminderCreates({
  games,
  followedTeams,
  reminders,
  nowMs,
  handledGameIds,
  createRetryAtMs,
}: PlanFollowReminderCreatesInput): CreatePlanResult {
  const existingKeys = new Set(reminders.map(reminderKey));
  const gamesToCreate: ScheduleGameDto[] = [];
  const alreadyReminded: HandledGameRecord[] = [];

  for (const game of games) {
    if (!(game.followed || isGameFollowed(game, followedTeams))) {
      continue;
    }
    const startMs = parseReminderStartMs(game.startUtc);
    if (startMs === null || startMs <= nowMs) {
      continue;
    }
    if (isGameHandled(game, handledGameIds)) {
      continue;
    }
    if (hasReminderInKeySet(game, existingKeys)) {
      alreadyReminded.push({ gameId: game.id, startMs });
      continue;
    }
    if ((createRetryAtMs.get(game.id) ?? -Infinity) > nowMs) {
      continue;
    }
    gamesToCreate.push(game);
  }

  return { gamesToCreate, alreadyReminded };
}

/**
 * Groups upcoming reminders whose game reports `confirmedChannelCount > 0` by `(gameId, streamId)`.
 * Skips moves altogether when `sports.teamChannels` is absent.
 */
export function planFollowReminderMoves({
  games,
  reminders,
  nowMs,
  settledChannels,
  moveRetryAtMs,
  teamChannelsEnabled,
}: PlanFollowReminderMovesInput): MoveCandidate[] {
  if (!teamChannelsEnabled) {
    return [];
  }
  const confirmedGames = games.filter((game) => (game.confirmedChannelCount ?? 0) > 0);
  if (confirmedGames.length === 0) {
    return [];
  }

  const gameByRefId = new Map<string, ScheduleGameDto>();
  for (const game of confirmedGames) {
    for (const id of gameAllIds(game)) {
      if (!gameByRefId.has(id)) {
        gameByRefId.set(id, game);
      }
    }
  }

  const pending = new Map<string, MoveCandidate>();
  for (const reminder of reminders) {
    const startMs = parseReminderStartMs(reminder.startUtc);
    if (startMs === null || startMs <= nowMs) {
      continue;
    }
    const game = gameByRefId.get(reminder.refId);
    if (!game) {
      continue;
    }
    const streamId = parseSportsChannelId(reminder.channelId);
    const key = gameChannelKey(game.id, streamId);
    if (settledChannels.has(key)) {
      continue;
    }
    if ((moveRetryAtMs.get(key) ?? -Infinity) > nowMs) {
      continue;
    }
    const group = pending.get(key);
    if (group) {
      group.reminders.push(reminder);
    } else {
      pending.set(key, {
        channel: { key, gameId: game.id, streamId },
        reminders: [reminder],
      });
    }
  }

  return [...pending.values()];
}

export function planFollowReminders(input: PlanFollowRemindersInput): FollowReminderPlan {
  const { gamesToCreate, alreadyReminded } = planFollowReminderCreates(input);
  const moveCandidates = planFollowReminderMoves(input);
  return { gamesToCreate, alreadyReminded, moveCandidates };
}

/** Builds a new game reminder on the game's first playable channel in tune order, or null. */
export function buildGameReminder(
  game: ScheduleGameDto,
  channels: readonly SportsGameChannelDto[],
  teamChannelsEnabled: boolean,
): UserReminderDto | null {
  const first = tuneOrder(channels, teamChannelsEnabled)[0];
  if (!first) {
    return null;
  }
  return {
    kind: "game",
    refId: game.id,
    channelId: String(first.streamId),
    startUtc: game.startUtc,
    title: game.title,
  };
}

/** Decides whether reminders on `currentStreamId` stay put, wait to retry, or move. */
export function decideChannelMove(
  currentStreamId: number | null,
  channels: readonly SportsGameChannelDto[],
  teamChannelsEnabled: boolean,
): ChannelMoveDecision {
  const confirmed = tuneOrder(channels, teamChannelsEnabled).filter((target) => target.confirmed);
  const firstConfirmed = confirmed[0];
  if (!firstConfirmed) {
    return { action: "retry" };
  }
  if (currentStreamId !== null && confirmed.some((target) => target.streamId === currentStreamId)) {
    return { action: "settle" };
  }
  return { action: "move", toStreamId: firstConfirmed.streamId };
}

/** Preserves kind, refId, startUtc, and title while updating the channel id. */
export function buildMovedReminder(reminder: UserReminderDto, toStreamId: number): UserReminderDto {
  return {
    ...reminder,
    channelId: String(toStreamId),
  };
}

/** Drops entries whose game started more than `retentionMs` before `nowMs`. */
export function pruneHandledGames(
  entries: Readonly<Record<string, number>>,
  nowMs: number,
  retentionMs = HANDLED_GAME_RETENTION_MS,
): Record<string, number> {
  const kept: Record<string, number> = {};
  for (const [gameId, startMs] of Object.entries(entries)) {
    if (gameId && Number.isFinite(startMs) && nowMs - startMs <= retentionMs) {
      kept[gameId] = startMs;
    }
  }
  return kept;
}

/** Parses and prunes stored handled game entries; returns empty on missing or malformed input. */
export function parseHandledGames(
  raw: string | null,
  nowMs: number,
  retentionMs = HANDLED_GAME_RETENTION_MS,
): Record<string, number> {
  if (!raw) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return {};
  }
  const valid: Record<string, number> = {};
  for (const [gameId, startMs] of Object.entries(parsed)) {
    if (typeof startMs === "number" && Number.isFinite(startMs)) {
      valid[gameId] = startMs;
    }
  }
  return pruneHandledGames(valid, nowMs, retentionMs);
}
