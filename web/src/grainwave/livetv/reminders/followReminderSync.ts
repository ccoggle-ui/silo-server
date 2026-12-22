// SPDX-License-Identifier: AGPL-3.0-or-later
import { GatewayProblemError } from "../api/gatewayClient";
import type {
  FollowedTeamDto,
  RemindersResponse,
  ScheduleGameDto,
  SportsGameChannelDto,
  SportsGameDetailResponse,
  UserReminderDto,
} from "../api/types";
import {
  buildGameReminder,
  buildMovedReminder,
  decideChannelMove,
  FOLLOW_REMINDER_RETRY_MS,
  followReminderScopeKey,
  gameChannelKey,
  gameHasReminder,
  HANDLED_GAME_RETENTION_MS,
  handledGamesStorageKey,
  isGameHandled,
  isSameReminder,
  parseHandledGames,
  parseReminderStartMs,
  planFollowReminderCreates,
  planFollowReminderMoves,
  pruneHandledGames,
  type FollowReminderScope,
} from "./followReminderPlan";

export interface HandledGameStore {
  read(scope: FollowReminderScope, nowMs: number): Record<string, number>;
  write(
    scope: FollowReminderScope,
    additions: Readonly<Record<string, number>>,
    nowMs: number,
  ): Record<string, number>;
}

export function readHandledGames(
  scope: FollowReminderScope,
  nowMs: number,
): Record<string, number> {
  if (typeof window === "undefined") {
    return {};
  }
  const key = handledGamesStorageKey(scope);
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(key);
  } catch {
    return {};
  }
  const entries = parseHandledGames(raw, nowMs);
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw);
      const rawCount =
        typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
          ? Object.keys(parsed).length
          : -1;
      const keptCount = Object.keys(entries).length;
      if (rawCount !== keptCount) {
        if (keptCount === 0) {
          window.localStorage.removeItem(key);
        } else {
          window.localStorage.setItem(key, JSON.stringify(entries));
        }
      }
    } catch {
      // Ignore storage failures.
    }
  }
  return entries;
}

export function writeHandledGames(
  scope: FollowReminderScope,
  additions: Readonly<Record<string, number>>,
  nowMs: number,
): Record<string, number> {
  const merged = pruneHandledGames({ ...readHandledGames(scope, nowMs), ...additions }, nowMs);
  if (typeof window === "undefined") {
    return merged;
  }
  const key = handledGamesStorageKey(scope);
  try {
    if (Object.keys(merged).length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(merged));
    }
  } catch {
    // Ignore storage failures (for example restricted browsing contexts or quota limits).
  }
  return merged;
}

export const browserHandledGameStore: HandledGameStore = {
  read: readHandledGames,
  write: writeHandledGames,
};

export interface FollowReminderSyncDeps {
  fetchGameDetail: (
    baseUrl: string,
    gameId: string,
    tz: string,
    signal: AbortSignal,
  ) => Promise<SportsGameDetailResponse>;
  createReminder: (
    baseUrl: string,
    reminder: UserReminderDto,
    etag?: string,
  ) => Promise<RemindersResponse>;
  refetchReminders: (baseUrl: string, signal: AbortSignal) => Promise<RemindersResponse>;
  getLatestReminders: (baseUrl: string) => RemindersResponse | undefined;
  onRemindersUpdated: (baseUrl: string, response: RemindersResponse) => void;
  clockMs?: () => number;
  store?: HandledGameStore;
}

export interface FollowReminderSyncSnapshot {
  games: readonly ScheduleGameDto[];
  followedTeams: readonly FollowedTeamDto[];
  teamChannelsEnabled: boolean;
  tz: string;
}

type PassOutcome = "done" | "refetched_after_412";

function isPreconditionFailed(error: unknown): boolean {
  return error instanceof GatewayProblemError && error.status === 412;
}

/**
 * Runs automatic follow-reminder creates and confirmed-channel moves one write at a time.
 * Resets in-memory state when the viewer scope changes and drops results that arrive afterward.
 */
export class FollowReminderSyncController {
  private readonly deps: FollowReminderSyncDeps;
  private readonly clockMs: () => number;
  private readonly store: HandledGameStore;

  private scope: FollowReminderScope | null = null;
  private scopeKey: string | null = null;
  private generation = 0;
  private activeAbort: AbortController | null = null;
  private runningGeneration: number | null = null;
  private activePromise: Promise<void> | null = null;
  private queuedSnapshot: FollowReminderSyncSnapshot | null = null;

  private readonly handledGames = new Map<string, number>();
  private readonly createRetryAtMs = new Map<string, number>();
  private readonly settledChannels = new Set<string>();
  private readonly moveRetryAtMs = new Map<string, number>();

  constructor(deps: FollowReminderSyncDeps) {
    this.deps = deps;
    this.clockMs = deps.clockMs ?? Date.now;
    this.store = deps.store ?? browserHandledGameStore;
  }

  setScope(scope: FollowReminderScope | null): void {
    const nextKey = scope && scope.baseUrl ? followReminderScopeKey(scope) : null;
    if (nextKey === this.scopeKey) {
      return;
    }
    this.scope = nextKey ? scope : null;
    this.scopeKey = nextKey;
    this.resetInMemoryState();
    if (this.scope) {
      const stored = this.store.read(this.scope, this.clockMs());
      for (const [gameId, startMs] of Object.entries(stored)) {
        this.handledGames.set(gameId, startMs);
      }
    }
  }

  dispose(): void {
    this.scope = null;
    this.scopeKey = null;
    this.resetInMemoryState();
  }

  sync(snapshot: FollowReminderSyncSnapshot): Promise<void> {
    const baseUrl = this.scope?.baseUrl;
    if (!this.scope || !baseUrl) {
      return Promise.resolve();
    }
    if (this.runningGeneration === this.generation && this.activePromise) {
      this.queuedSnapshot = snapshot;
      return this.activePromise;
    }
    const myGen = this.generation;
    const promise = this.runLoop(snapshot, baseUrl, myGen);
    this.activePromise = promise;
    return promise;
  }

  private isCurrent(generation: number): boolean {
    return this.generation === generation;
  }

  private resetInMemoryState(): void {
    this.generation += 1;
    this.activeAbort?.abort();
    this.activeAbort = null;
    this.runningGeneration = null;
    this.activePromise = null;
    this.queuedSnapshot = null;
    this.handledGames.clear();
    this.createRetryAtMs.clear();
    this.settledChannels.clear();
    this.moveRetryAtMs.clear();
  }

  private pruneInMemoryHandled(nowMs: number): void {
    for (const [gameId, startMs] of this.handledGames) {
      if (nowMs - startMs > HANDLED_GAME_RETENTION_MS) {
        this.handledGames.delete(gameId);
      }
    }
  }

  private recordHandled(additions: Readonly<Record<string, number>>, nowMs: number): void {
    let changed = false;
    for (const [gameId, startMs] of Object.entries(additions)) {
      if (!this.handledGames.has(gameId)) {
        changed = true;
      }
      this.handledGames.set(gameId, startMs);
    }
    if (changed && this.scope) {
      const merged = this.store.write(this.scope, additions, nowMs);
      for (const [gameId, startMs] of Object.entries(merged)) {
        this.handledGames.set(gameId, startMs);
      }
    }
  }

  private async runLoop(
    initialSnapshot: FollowReminderSyncSnapshot,
    baseUrl: string,
    myGen: number,
  ): Promise<void> {
    this.runningGeneration = myGen;
    const abortController = new AbortController();
    this.activeAbort = abortController;
    let nextSnapshot: FollowReminderSyncSnapshot | null = initialSnapshot;

    try {
      while (nextSnapshot && this.isCurrent(myGen)) {
        const current = nextSnapshot;
        nextSnapshot = null;
        const outcome = await this.runPass(current, baseUrl, myGen, abortController.signal);
        if (!this.isCurrent(myGen)) {
          break;
        }
        if (outcome === "refetched_after_412") {
          // Retry at most once per pass after a 412 refetch so remaining creates and moves run
          // right away with the fresh etag, while repeated 412s cannot loop.
          const retrySnapshot = this.queuedSnapshot ?? current;
          this.queuedSnapshot = null;
          await this.runPass(retrySnapshot, baseUrl, myGen, abortController.signal);
          if (!this.isCurrent(myGen)) {
            break;
          }
        }
        if (this.queuedSnapshot) {
          nextSnapshot = this.queuedSnapshot;
          this.queuedSnapshot = null;
        }
      }
    } finally {
      if (this.runningGeneration === myGen) {
        this.runningGeneration = null;
        this.activeAbort = null;
        this.activePromise = null;
      }
    }
  }

  private async runPass(
    snapshot: FollowReminderSyncSnapshot,
    baseUrl: string,
    myGen: number,
    signal: AbortSignal,
  ): Promise<PassOutcome> {
    const nowMs = this.clockMs();
    this.pruneInMemoryHandled(nowMs);

    const initialReminders = this.deps.getLatestReminders(baseUrl);
    if (!initialReminders) {
      return "done";
    }

    const detailCache = new Map<string, SportsGameChannelDto[] | null>();
    const loadChannels = async (gameId: string): Promise<SportsGameChannelDto[] | null> => {
      if (detailCache.has(gameId)) {
        return detailCache.get(gameId) ?? null;
      }
      try {
        const detail = await this.deps.fetchGameDetail(baseUrl, gameId, snapshot.tz, signal);
        detailCache.set(gameId, detail.channels);
        return detail.channels;
      } catch {
        detailCache.set(gameId, null);
        return null;
      }
    };

    const createPlan = planFollowReminderCreates({
      games: snapshot.games,
      followedTeams: snapshot.followedTeams,
      reminders: initialReminders.reminders,
      nowMs,
      handledGameIds: new Set(this.handledGames.keys()),
      createRetryAtMs: this.createRetryAtMs,
    });

    if (createPlan.alreadyReminded.length > 0 && this.isCurrent(myGen)) {
      const additions: Record<string, number> = {};
      for (const entry of createPlan.alreadyReminded) {
        additions[entry.gameId] = entry.startMs;
      }
      this.recordHandled(additions, nowMs);
    }

    for (const game of createPlan.gamesToCreate) {
      if (!this.isCurrent(myGen)) {
        return "done";
      }
      const channels = await loadChannels(game.id);
      if (!this.isCurrent(myGen)) {
        return "done";
      }
      const reminder = channels
        ? buildGameReminder(game, channels, snapshot.teamChannelsEnabled)
        : null;
      if (!reminder) {
        this.createRetryAtMs.set(game.id, nowMs + FOLLOW_REMINDER_RETRY_MS);
        continue;
      }

      const latest = this.deps.getLatestReminders(baseUrl);
      if (!latest) {
        return "done";
      }
      if (isGameHandled(game, new Set(this.handledGames.keys()))) {
        continue;
      }
      if (gameHasReminder(game, latest.reminders)) {
        const startMs = parseReminderStartMs(game.startUtc) ?? nowMs;
        this.recordHandled({ [game.id]: startMs }, nowMs);
        continue;
      }

      try {
        const updated = await this.deps.createReminder(baseUrl, reminder, latest.etag);
        if (!this.isCurrent(myGen)) {
          return "done";
        }
        this.deps.onRemindersUpdated(baseUrl, updated);
        const startMs = parseReminderStartMs(game.startUtc) ?? nowMs;
        this.recordHandled({ [game.id]: startMs }, nowMs);
        this.createRetryAtMs.delete(game.id);
      } catch (error: unknown) {
        if (!this.isCurrent(myGen)) {
          return "done";
        }
        if (isPreconditionFailed(error)) {
          const refetched = await this.handlePreconditionFailed(baseUrl, myGen, signal);
          return refetched ? "refetched_after_412" : "done";
        }
        this.createRetryAtMs.set(game.id, nowMs + FOLLOW_REMINDER_RETRY_MS);
      }
    }

    if (!this.isCurrent(myGen) || !snapshot.teamChannelsEnabled) {
      return "done";
    }

    const beforeMoves = this.deps.getLatestReminders(baseUrl);
    if (!beforeMoves) {
      return "done";
    }

    const moveCandidates = planFollowReminderMoves({
      games: snapshot.games,
      reminders: beforeMoves.reminders,
      nowMs,
      settledChannels: this.settledChannels,
      moveRetryAtMs: this.moveRetryAtMs,
      teamChannelsEnabled: snapshot.teamChannelsEnabled,
    });

    for (const candidate of moveCandidates) {
      if (!this.isCurrent(myGen)) {
        return "done";
      }
      const { channel, reminders: onChannel } = candidate;
      const channels = await loadChannels(channel.gameId);
      if (!this.isCurrent(myGen)) {
        return "done";
      }
      if (!channels) {
        this.moveRetryAtMs.set(channel.key, nowMs + FOLLOW_REMINDER_RETRY_MS);
        continue;
      }
      const decision = decideChannelMove(channel.streamId, channels, snapshot.teamChannelsEnabled);
      if (decision.action === "retry") {
        this.moveRetryAtMs.set(channel.key, nowMs + FOLLOW_REMINDER_RETRY_MS);
        continue;
      }
      if (decision.action === "settle") {
        this.settledChannels.add(channel.key);
        this.moveRetryAtMs.delete(channel.key);
        continue;
      }

      let moved = false;
      let refused = false;
      for (const reminder of onChannel) {
        if (!this.isCurrent(myGen)) {
          return "done";
        }
        const latest = this.deps.getLatestReminders(baseUrl);
        if (!latest) {
          return "done";
        }
        // Removed or changed while channels were read: writing it now would bring it back.
        if (!latest.reminders.some((existing) => isSameReminder(existing, reminder))) {
          continue;
        }
        const nextReminder = buildMovedReminder(reminder, decision.toStreamId);
        try {
          const updated = await this.deps.createReminder(baseUrl, nextReminder, latest.etag);
          if (!this.isCurrent(myGen)) {
            return "done";
          }
          this.deps.onRemindersUpdated(baseUrl, updated);
          moved = true;
        } catch (error: unknown) {
          if (!this.isCurrent(myGen)) {
            return "done";
          }
          if (isPreconditionFailed(error)) {
            const refetched = await this.handlePreconditionFailed(baseUrl, myGen, signal);
            return refetched ? "refetched_after_412" : "done";
          }
          refused = true;
        }
      }

      if (refused) {
        this.moveRetryAtMs.set(channel.key, nowMs + FOLLOW_REMINDER_RETRY_MS);
      } else if (moved) {
        this.settledChannels.add(channel.key);
        this.settledChannels.add(gameChannelKey(channel.gameId, decision.toStreamId));
        this.moveRetryAtMs.delete(channel.key);
      }
    }

    return "done";
  }

  private async handlePreconditionFailed(
    baseUrl: string,
    myGen: number,
    signal: AbortSignal,
  ): Promise<boolean> {
    try {
      const fresh = await this.deps.refetchReminders(baseUrl, signal);
      if (!this.isCurrent(myGen)) {
        return false;
      }
      this.deps.onRemindersUpdated(baseUrl, fresh);
      return true;
    } catch {
      // Errors stay silent; the next pass will retry.
      return false;
    }
  }
}
