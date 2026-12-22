// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { QueryClient } from "@tanstack/react-query";
import { createReminder, fetchReminders, fetchSportsGameDetail } from "../api/gatewayClient";
import {
  liveTvKeys,
  useLiveTvFollows,
  useLiveTvReminders,
  useSportsSchedule,
} from "../api/queries";
import type { FollowsResponse, RemindersResponse, SportsScheduleResponse } from "../api/types";
import { localDayOf } from "../sports/hubSections";
import {
  FOLLOW_REMINDER_REFRESH_MS,
  FOLLOW_REMINDER_SCHEDULE_DAYS,
  followReminderScopeKey,
  hasTeamChannelsFeature,
  shouldSyncFollowReminders,
} from "./followReminderPlan";
import { FollowReminderSyncController, type HandledGameStore } from "./followReminderSync";

function resolveViewerTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

/**
 * Delays enabling queries across a scope transition until passive effects run (after ancestor
 * layout effects have cleared the Live TV query cache), while staying settled on first mount
 * so an already-warm cache still syncs immediately.
 */
class ScopeLatch {
  private committed: string | null;
  private readonly listeners = new Set<() => void>();

  constructor(initial: string | null) {
    this.committed = initial;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): string | null => this.committed;

  commit(next: string | null): void {
    if (this.committed === next) {
      return;
    }
    this.committed = next;
    for (const listener of this.listeners) {
      listener();
    }
  }
}

/**
 * Returns true on first mount (so an already-warm cache works immediately), then returns false
 * for the commit where `key` changes until passive effects run (after ancestor layout effects
 * have cleared shared Live TV caches).
 */
export function useSettledScopeKey(key: string | null): boolean {
  const [latch] = useState(() => new ScopeLatch(key));
  const committed = useSyncExternalStore(latch.subscribe, latch.getSnapshot, latch.getSnapshot);
  const settled = committed === key;
  useEffect(() => {
    if (!settled) {
      latch.commit(key);
    }
  }, [key, latch, settled]);
  return settled;
}

type FreshQueryRead<T> = { status: "fresh"; data: T } | { status: "empty" } | { status: "stale" };

function readFreshQueryData<T>(
  queryClient: QueryClient,
  queryKey: readonly unknown[],
  staleQueryCounts: WeakMap<object, number>,
  expected?: { value: T | undefined },
): FreshQueryRead<T> {
  const query = queryClient.getQueryCache().find({ queryKey, exact: true });
  const cachedData = queryClient.getQueryData<T>(queryKey);
  if (!query || cachedData === undefined) {
    return expected && expected.value !== undefined ? { status: "stale" } : { status: "empty" };
  }
  const staleCount = staleQueryCounts.get(query);
  if (staleCount !== undefined && query.state.dataUpdateCount <= staleCount) {
    return { status: "stale" };
  }
  if (expected && cachedData !== expected.value) {
    return { status: "stale" };
  }
  return { status: "fresh", data: cachedData };
}

function markExistingLiveTvQueriesStale(
  queryClient: QueryClient,
  staleQueryCounts: WeakMap<object, number>,
): void {
  for (const query of queryClient.getQueryCache().findAll({ queryKey: liveTvKeys.all })) {
    if (query.state.data !== undefined) {
      const prev = staleQueryCounts.get(query) ?? -1;
      staleQueryCounts.set(query, Math.max(prev, query.state.dataUpdateCount));
    }
  }
}

export interface UseFollowReminderSyncOptions {
  allowed: boolean;
  baseUrl: string | null;
  userId: string | number | null | undefined;
  profileId: string | null | undefined;
  features: readonly string[] | null | undefined;
  queryClient: QueryClient;
  timeZone?: string;
  clockMs?: () => number;
  refreshIntervalMs?: number;
  store?: HandledGameStore;
}

interface SyncInputsSnapshot {
  scopeKey: string | null;
  scheduleData: SportsScheduleResponse | undefined;
  followsData: FollowsResponse | undefined;
  teamChannelsEnabled: boolean;
  tickCount: number;
}

/**
 * Keeps upcoming reminders created for followed teams and moved onto confirmed channels while
 * Live TV is allowed.
 */
export function useFollowReminderSync({
  allowed,
  baseUrl,
  userId,
  profileId,
  features,
  queryClient,
  timeZone,
  clockMs = Date.now,
  refreshIntervalMs = FOLLOW_REMINDER_REFRESH_MS,
  store,
}: UseFollowReminderSyncOptions): void {
  const tz = timeZone ?? resolveViewerTimeZone();
  const [tick, setTick] = useState(() => ({ nowMs: clockMs(), count: 0 }));
  const today = localDayOf(tick.nowMs, tz);
  const scheduleParams = useMemo(
    () => ({ from: today, days: FOLLOW_REMINDER_SCHEDULE_DAYS, tz }),
    [today, tz],
  );

  const enabled = allowed && Boolean(baseUrl);
  const scopeKey =
    enabled && baseUrl ? followReminderScopeKey({ userId, profileId, baseUrl }) : null;
  const viewerKey = enabled ? `${userId ?? ""}|${profileId ?? ""}` : null;

  const [scopeLatch] = useState(() => new ScopeLatch(scopeKey));
  const committedScopeKey = useSyncExternalStore(
    scopeLatch.subscribe,
    scopeLatch.getSnapshot,
    scopeLatch.getSnapshot,
  );
  const isScopeSettled = committedScopeKey === scopeKey;
  const queriesEnabled = enabled && isScopeSettled;

  const followsQuery = useLiveTvFollows(baseUrl, queriesEnabled);
  const remindersQuery = useLiveTvReminders(baseUrl, queriesEnabled);
  const followsData = followsQuery.data;
  const remindersData = remindersQuery.data;

  const scheduleEnabled =
    queriesEnabled &&
    shouldSyncFollowReminders(
      followsData?.follows ?? [],
      remindersData?.reminders ?? [],
      tick.nowMs,
    );
  const scheduleQuery = useSportsSchedule(baseUrl, scheduleParams, scheduleEnabled);
  const scheduleData = scheduleQuery.data;
  const teamChannelsEnabled = hasTeamChannelsFeature(features);

  const controllerRef = useRef<FollowReminderSyncController | null>(null);
  const selfRemindersRef = useRef<WeakSet<RemindersResponse>>(new WeakSet());
  const staleQueryCountsRef = useRef<WeakMap<object, number>>(new WeakMap());
  const lastViewerKeyRef = useRef<string | null>(viewerKey);
  const prevSyncInputsRef = useRef<SyncInputsSnapshot | null>(null);
  const refreshStateRef = useRef({
    scheduleEnabled,
    today,
    refetch: scheduleQuery.refetch,
  });

  useEffect(() => {
    refreshStateRef.current = {
      scheduleEnabled,
      today,
      refetch: scheduleQuery.refetch,
    };
  }, [scheduleEnabled, today, scheduleQuery.refetch]);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    const interval = window.setInterval(() => {
      const nextNowMs = clockMs();
      const nextToday = localDayOf(nextNowMs, tz);
      const { scheduleEnabled: canRefresh, today: prevToday, refetch } = refreshStateRef.current;
      setTick((prev) => ({ nowMs: nextNowMs, count: prev.count + 1 }));
      if (canRefresh && nextToday === prevToday) {
        void refetch();
      }
    }, refreshIntervalMs);
    return () => window.clearInterval(interval);
  }, [clockMs, enabled, refreshIntervalMs, tz]);

  useLayoutEffect(() => {
    const controller = new FollowReminderSyncController({
      fetchGameDetail: (gatewayUrl, gameId, gameTz, signal) =>
        fetchSportsGameDetail(gatewayUrl, gameId, gameTz, signal),
      createReminder: (gatewayUrl, reminder, etag) => createReminder(gatewayUrl, reminder, etag),
      refetchReminders: (gatewayUrl, signal) => fetchReminders(gatewayUrl, signal),
      getLatestReminders: (gatewayUrl) => {
        const read = readFreshQueryData<RemindersResponse>(
          queryClient,
          liveTvKeys.reminders(gatewayUrl),
          staleQueryCountsRef.current,
        );
        return read.status === "fresh" ? read.data : undefined;
      },
      onRemindersUpdated: (gatewayUrl, response) => {
        selfRemindersRef.current.add(response);
        // TanStack Query's structural sharing can return a new wrapper object reference; record
        // the stored reference too so the hook recognizes its own update and never loops.
        const stored = queryClient.setQueryData<RemindersResponse>(
          liveTvKeys.reminders(gatewayUrl),
          response,
        );
        if (stored) {
          selfRemindersRef.current.add(stored);
        }
      },
      clockMs,
      store,
    });
    controllerRef.current = controller;
    return () => {
      controller.dispose();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
  }, [clockMs, queryClient, store]);

  // Update the controller scope synchronously in layout commit so an in-flight write from the
  // previous viewer cannot resolve and write stale reminders back into the cleared cache.
  useLayoutEffect(() => {
    const controller = controllerRef.current;
    if (!controller) {
      return;
    }
    controller.setScope(enabled && baseUrl ? { userId, profileId, baseUrl } : null);
  }, [baseUrl, clockMs, enabled, profileId, queryClient, store, userId]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) {
      return;
    }

    if (lastViewerKeyRef.current !== null && lastViewerKeyRef.current !== viewerKey) {
      markExistingLiveTvQueriesStale(queryClient, staleQueryCountsRef.current);
    }
    lastViewerKeyRef.current = viewerKey;

    if (!isScopeSettled) {
      prevSyncInputsRef.current = null;
      scopeLatch.commit(scopeKey);
      return;
    }

    if (!enabled || !baseUrl) {
      prevSyncInputsRef.current = null;
      return;
    }

    const followsRead = readFreshQueryData<FollowsResponse>(
      queryClient,
      liveTvKeys.follows(baseUrl),
      staleQueryCountsRef.current,
      { value: followsData },
    );
    const remindersRead = readFreshQueryData<RemindersResponse>(
      queryClient,
      liveTvKeys.reminders(baseUrl),
      staleQueryCountsRef.current,
      { value: remindersData },
    );
    const scheduleRead = readFreshQueryData<SportsScheduleResponse>(
      queryClient,
      liveTvKeys.sportsSchedule(baseUrl, scheduleParams),
      staleQueryCountsRef.current,
      { value: scheduleData },
    );

    if (
      followsRead.status === "stale" ||
      remindersRead.status !== "fresh" ||
      scheduleRead.status !== "fresh"
    ) {
      prevSyncInputsRef.current = null;
      return;
    }

    const freshFollows = followsRead.status === "fresh" ? followsRead.data : undefined;
    const freshReminders = remindersRead.data;
    const freshSchedule = scheduleRead.data;

    const prev = prevSyncInputsRef.current;
    const isSelfReminderUpdate =
      prev !== null &&
      selfRemindersRef.current.has(freshReminders) &&
      prev.scopeKey === scopeKey &&
      prev.scheduleData === freshSchedule &&
      prev.followsData === freshFollows &&
      prev.teamChannelsEnabled === teamChannelsEnabled &&
      prev.tickCount === tick.count;

    prevSyncInputsRef.current = {
      scopeKey,
      scheduleData: freshSchedule,
      followsData: freshFollows,
      teamChannelsEnabled,
      tickCount: tick.count,
    };

    if (isSelfReminderUpdate) {
      return;
    }

    void controller.sync({
      games: freshSchedule.games,
      followedTeams: freshFollows?.follows ?? [],
      teamChannelsEnabled,
      tz,
    });
  }, [
    baseUrl,
    clockMs,
    enabled,
    followsData,
    isScopeSettled,
    profileId,
    queryClient,
    remindersData,
    scheduleData,
    scheduleParams,
    scopeKey,
    scopeLatch,
    store,
    teamChannelsEnabled,
    tick.count,
    tz,
    userId,
    viewerKey,
  ]);
}
