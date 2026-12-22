// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useMemo, useRef, useState } from "react";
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
  const followsQuery = useLiveTvFollows(baseUrl, enabled);
  const remindersQuery = useLiveTvReminders(baseUrl, enabled);
  const followsData = followsQuery.data;
  const remindersData = remindersQuery.data;

  const scheduleEnabled =
    enabled &&
    shouldSyncFollowReminders(
      followsData?.follows ?? [],
      remindersData?.reminders ?? [],
      tick.nowMs,
    );
  const scheduleQuery = useSportsSchedule(baseUrl, scheduleParams, scheduleEnabled);
  const scheduleData = scheduleQuery.data;
  const teamChannelsEnabled = hasTeamChannelsFeature(features);
  const scopeKey =
    enabled && baseUrl ? followReminderScopeKey({ userId, profileId, baseUrl }) : null;

  const controllerRef = useRef<FollowReminderSyncController | null>(null);
  const lastSelfRemindersRef = useRef<RemindersResponse | null>(null);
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

  useEffect(() => {
    const controller = new FollowReminderSyncController({
      fetchGameDetail: (gatewayUrl, gameId, gameTz, signal) =>
        fetchSportsGameDetail(gatewayUrl, gameId, gameTz, signal),
      createReminder: (gatewayUrl, reminder, etag) => createReminder(gatewayUrl, reminder, etag),
      refetchReminders: (gatewayUrl, signal) => fetchReminders(gatewayUrl, signal),
      getLatestReminders: (gatewayUrl) =>
        queryClient.getQueryData<RemindersResponse>(liveTvKeys.reminders(gatewayUrl)),
      onRemindersUpdated: (gatewayUrl, response) => {
        lastSelfRemindersRef.current = response;
        queryClient.setQueryData(liveTvKeys.reminders(gatewayUrl), response);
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

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) {
      return;
    }
    if (!enabled || !baseUrl) {
      controller.setScope(null);
      prevSyncInputsRef.current = null;
      return;
    }
    controller.setScope({ userId, profileId, baseUrl });

    const prev = prevSyncInputsRef.current;
    const isSelfReminderUpdate =
      prev !== null &&
      remindersData !== undefined &&
      remindersData === lastSelfRemindersRef.current &&
      prev.scopeKey === scopeKey &&
      prev.scheduleData === scheduleData &&
      prev.followsData === followsData &&
      prev.teamChannelsEnabled === teamChannelsEnabled &&
      prev.tickCount === tick.count;

    prevSyncInputsRef.current = {
      scopeKey,
      scheduleData,
      followsData,
      teamChannelsEnabled,
      tickCount: tick.count,
    };

    if (isSelfReminderUpdate || !remindersData || !scheduleData) {
      return;
    }

    void controller.sync({
      games: scheduleData.games,
      followedTeams: followsData?.follows ?? [],
      teamChannelsEnabled,
      tz,
    });
  }, [
    baseUrl,
    clockMs,
    enabled,
    followsData,
    profileId,
    queryClient,
    remindersData,
    scheduleData,
    scopeKey,
    store,
    teamChannelsEnabled,
    tick.count,
    tz,
    userId,
  ]);
}
