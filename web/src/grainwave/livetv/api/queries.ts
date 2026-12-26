// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOptionalAuth } from "@/hooks/useAuth";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { MAX_FAVORITE_IDS, normalizeChannelIds } from "../prefs/channelOrder";
import { discoverGatewayBaseUrl, type GatewayDiscoverySource } from "./discovery";
import {
  addFollow,
  createReminder,
  deleteRecording,
  deleteReminder,
  fetchChannelOrder,
  fetchChannels,
  fetchFavorites,
  fetchFollows,
  fetchGuideChunk,
  fetchMe,
  fetchNow,
  fetchRecordings,
  fetchReminders,
  fetchSportsCalendar,
  fetchSportsGameDetail,
  fetchSportsGameEnrichment,
  fetchSportsLive,
  fetchSportsSchedule,
  fetchSportsTeam,
  fetchSportsTeams,
  GatewayProblemError,
  removeFollow,
  saveChannelOrder,
  saveFavorites,
  scheduleRecording,
  searchLiveTv,
  stopRecording,
} from "./gatewayClient";
import { getLiveTvAccessBlockReason, type LiveTvAccessBlockReason } from "./profileAccess";
import type {
  ChannelOrderResponse,
  FavoritesResponse,
  FollowedTeamDto,
  FollowsResponse,
  GuideChunkParams,
  MeResponse,
  RecordingsResponse,
  RemindersResponse,
  ScheduleRecordingInput,
  SportsCalendarParams,
  SportsScheduleParams,
  UserReminderDto,
} from "./types";

const NOW_REFETCH_INTERVAL_MS = 60_000;
const DISCOVERY_STALE_TIME_MS = 5 * 60_000;
const RECORDINGS_REFETCH_INTERVAL_MS = 30_000;
const SPORTS_LIVE_REFETCH_INTERVAL_MS = 20_000;
const SPORTS_TEAM_REFETCH_INTERVAL_MS = 60_000;

export const liveTvKeys = {
  all: ["grainwave", "livetv"] as const,
  discovery: () => [...liveTvKeys.all, "discovery"] as const,
  me: (baseUrl: string) => [...liveTvKeys.all, "me", baseUrl] as const,
  channels: (baseUrl: string) => [...liveTvKeys.all, "channels", baseUrl] as const,
  now: (baseUrl: string, channelIds?: readonly number[]) =>
    [...liveTvKeys.all, "now", baseUrl, channelIds?.join(",") ?? "all"] as const,
  guideChunk: (baseUrl: string, start: string, end: string, channelIds: readonly number[]) =>
    [...liveTvKeys.all, "guide", baseUrl, start, end, channelIds.join(",")] as const,
  search: (baseUrl: string, query: string, limit?: number) =>
    [...liveTvKeys.all, "search", baseUrl, query, limit ?? "default"] as const,
  favorites: (baseUrl: string) => [...liveTvKeys.all, "favorites", baseUrl] as const,
  channelOrder: (baseUrl: string) => [...liveTvKeys.all, "channelOrder", baseUrl] as const,
  reminders: (baseUrl: string) => [...liveTvKeys.all, "reminders", baseUrl] as const,
  recordings: (baseUrl: string) => [...liveTvKeys.all, "recordings", baseUrl] as const,
  follows: (baseUrl: string) => [...liveTvKeys.all, "follows", baseUrl] as const,
  /** Without `params`, matches every cached schedule window (for invalidation). */
  sportsSchedule: (baseUrl: string, params?: SportsScheduleParams) =>
    [...liveTvKeys.all, "sportsSchedule", baseUrl, ...(params ? [params] : [])] as const,
  sportsLive: (baseUrl: string, tz?: string) =>
    [...liveTvKeys.all, "sportsLive", baseUrl, tz ?? "default"] as const,
  sportsCalendar: (baseUrl: string, params: SportsCalendarParams) =>
    [...liveTvKeys.all, "sportsCalendar", baseUrl, params] as const,
  /** Without `gameId`, matches every cached game detail (for invalidation). */
  sportsGameDetail: (baseUrl: string, gameId?: string, tz?: string) =>
    [
      ...liveTvKeys.all,
      "sportsGameDetail",
      baseUrl,
      ...(gameId === undefined ? [] : [gameId, tz ?? "default"]),
    ] as const,
  sportsGameEnrichment: (baseUrl: string, gameId: string) =>
    [...liveTvKeys.all, "sportsGameEnrichment", baseUrl, gameId] as const,
  sportsTeams: (baseUrl: string) => [...liveTvKeys.all, "sportsTeams", baseUrl] as const,
  /** Without `league` and `teamId`, matches every cached team page (for invalidation). */
  sportsTeam: (baseUrl: string, league?: string, teamId?: string, tz?: string) =>
    [
      ...liveTvKeys.all,
      "sportsTeam",
      baseUrl,
      ...(league === undefined
        ? []
        : teamId === undefined
          ? [league]
          : [league, teamId, tz ?? "default"]),
    ] as const,
};

export function useLiveTvDiscovery(enabled = true) {
  return useQuery({
    queryKey: liveTvKeys.discovery(),
    queryFn: ({ signal }) => discoverGatewayBaseUrl(signal),
    enabled,
    staleTime: DISCOVERY_STALE_TIME_MS,
    retry: false,
  });
}

export function useLiveTvMe(baseUrl: string | null, enabled = true) {
  return useQuery({
    queryKey: liveTvKeys.me(baseUrl ?? ""),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchMe(baseUrl, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    retry: (failureCount, error) => {
      if (error instanceof GatewayProblemError && (error.status === 401 || error.status === 403)) {
        return false;
      }
      return failureCount < 1;
    },
  });
}

export interface LiveTvAccessState {
  allowed: boolean;
  blockReason: LiveTvAccessBlockReason | null;
  isLoading: boolean;
  baseUrl: string | null;
  source: GatewayDiscoverySource | null;
  me: MeResponse | null;
  error: Error | null;
}

export function useLiveTvAccess(): LiveTvAccessState {
  const auth = useOptionalAuth();
  const { profile, hasSelectedProfile, isLoading: profilesLoading } = useCurrentProfile();

  const isSignedIn = Boolean(auth?.user);
  const isImpersonating = Boolean(auth?.isImpersonating);
  const waitingForProfile =
    isSignedIn && !isImpersonating && !profile && hasSelectedProfile && profilesLoading;
  const blockReason: LiveTvAccessBlockReason | null = !isSignedIn
    ? null
    : isImpersonating
      ? "impersonating"
      : waitingForProfile
        ? null
        : getLiveTvAccessBlockReason({ profile, isImpersonating });

  const canProbe = isSignedIn && !waitingForProfile && blockReason === null;
  const discoveryQuery = useLiveTvDiscovery(canProbe);
  const baseUrl = canProbe ? (discoveryQuery.data?.baseUrl ?? null) : null;
  const meQuery = useLiveTvMe(baseUrl, canProbe && Boolean(baseUrl));

  const isLoading =
    waitingForProfile ||
    (canProbe && discoveryQuery.isLoading) ||
    (canProbe && Boolean(baseUrl) && meQuery.isLoading);

  const error =
    discoveryQuery.error instanceof Error
      ? discoveryQuery.error
      : meQuery.error instanceof Error
        ? meQuery.error
        : null;

  return {
    allowed: Boolean(canProbe && baseUrl && meQuery.data?.enabled),
    blockReason,
    isLoading,
    baseUrl,
    source: canProbe ? (discoveryQuery.data?.source ?? null) : null,
    me: canProbe ? (meQuery.data ?? null) : null,
    error,
  };
}

export function useLiveTvChannels(baseUrl: string | null, enabled = true) {
  return useQuery({
    queryKey: liveTvKeys.channels(baseUrl ?? ""),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchChannels(baseUrl, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    staleTime: 60_000,
  });
}

export function useLiveTvNow(baseUrl: string | null, channelIds?: number[], enabled = true) {
  return useQuery({
    queryKey: liveTvKeys.now(baseUrl ?? "", channelIds),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchNow(baseUrl, channelIds, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    refetchInterval: NOW_REFETCH_INTERVAL_MS,
  });
}

export function useLiveTvGuideChunks(
  baseUrl: string | null,
  chunks: GuideChunkParams[],
  enabled = true,
) {
  return useQueries({
    queries: chunks.map((chunk) => ({
      queryKey: liveTvKeys.guideChunk(baseUrl ?? "", chunk.start, chunk.end, chunk.channelIds),
      queryFn: ({ signal }: { signal: AbortSignal }) => {
        if (!baseUrl) {
          throw new Error("Live TV gateway URL is required.");
        }
        return fetchGuideChunk(baseUrl, chunk, signal);
      },
      enabled: Boolean(baseUrl) && enabled && chunk.channelIds.length > 0,
      staleTime: 5 * 60_000,
    })),
  });
}

export function useLiveTvSearch(
  baseUrl: string | null,
  query: string,
  limit?: number,
  enabled = true,
) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: liveTvKeys.search(baseUrl ?? "", trimmed, limit),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return searchLiveTv(baseUrl, trimmed, limit, signal);
    },
    enabled: Boolean(baseUrl) && enabled && trimmed.length > 0,
    staleTime: 30_000,
  });
}

export function useLiveTvFavorites(baseUrl: string | null, enabled = true) {
  return useQuery({
    queryKey: liveTvKeys.favorites(baseUrl ?? ""),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchFavorites(baseUrl, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    staleTime: 60_000,
  });
}

export function useToggleLiveTvFavorite(baseUrl: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (channelId: string | number): Promise<FavoritesResponse> => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      // PUT replaces the whole list, so never build it from favorites that have not loaded or
      // that a 412 marked out of date.
      const current = await queryClient.fetchQuery({
        queryKey: liveTvKeys.favorites(baseUrl),
        queryFn: ({ signal }) => fetchFavorites(baseUrl, signal),
        staleTime: Infinity,
      });
      const id = String(channelId);
      const existingIds = normalizeChannelIds(current.channelIds);
      const isFavorite = existingIds.includes(id);
      if (!isFavorite && existingIds.length >= MAX_FAVORITE_IDS) {
        throw new Error(
          `You can have up to ${MAX_FAVORITE_IDS} favorites. Remove one to add another.`,
        );
      }
      const nextIds = isFavorite ? existingIds.filter((item) => item !== id) : [...existingIds, id];
      return saveFavorites(baseUrl, nextIds, current.etag);
    },
    onSuccess: (data) => {
      if (baseUrl) {
        queryClient.setQueryData(liveTvKeys.favorites(baseUrl), data);
      }
    },
    onError: (error) => {
      if (baseUrl && error instanceof GatewayProblemError && error.status === 412) {
        void queryClient.invalidateQueries({ queryKey: liveTvKeys.favorites(baseUrl) });
      }
    },
  });
}

export function useLiveTvChannelOrder(baseUrl: string | null, enabled = true) {
  return useQuery({
    queryKey: liveTvKeys.channelOrder(baseUrl ?? ""),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchChannelOrder(baseUrl, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    staleTime: 60_000,
  });
}

export interface SaveChannelListInput {
  channelIds: string[];
  /** The etag of the list the edit started from; the gateway answers 412 when it is outdated. */
  etag: string;
}

/** Replaces the whole favorites list. Callers handle a 412 themselves so no edit is lost. */
export function useSaveLiveTvFavorites(baseUrl: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ channelIds, etag }: SaveChannelListInput): Promise<FavoritesResponse> => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return saveFavorites(baseUrl, channelIds, etag);
    },
    onSuccess: (data) => {
      if (baseUrl) {
        queryClient.setQueryData(liveTvKeys.favorites(baseUrl), data);
      }
    },
  });
}

/** Replaces the whole channel order. Callers handle a 412 themselves so no edit is lost. */
export function useSaveLiveTvChannelOrder(baseUrl: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ channelIds, etag }: SaveChannelListInput): Promise<ChannelOrderResponse> => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return saveChannelOrder(baseUrl, channelIds, etag);
    },
    onSuccess: (data) => {
      if (baseUrl) {
        queryClient.setQueryData(liveTvKeys.channelOrder(baseUrl), data);
      }
    },
  });
}

export function useLiveTvReminders(baseUrl: string | null, enabled = true) {
  return useQuery({
    queryKey: liveTvKeys.reminders(baseUrl ?? ""),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchReminders(baseUrl, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    staleTime: 60_000,
  });
}

export function useToggleLiveTvReminder(baseUrl: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (reminder: UserReminderDto): Promise<RemindersResponse> => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      const key = liveTvKeys.reminders(baseUrl);
      const current = queryClient.getQueryData<RemindersResponse>(key);
      const exists = (current?.reminders ?? []).some(
        (item) => item.kind === reminder.kind && item.refId === reminder.refId,
      );
      if (exists) {
        return deleteReminder(baseUrl, reminder.kind, reminder.refId);
      }
      return createReminder(baseUrl, reminder, current?.etag);
    },
    onSuccess: (data) => {
      if (baseUrl) {
        queryClient.setQueryData(liveTvKeys.reminders(baseUrl), data);
      }
    },
    onError: (error) => {
      if (baseUrl && error instanceof GatewayProblemError && error.status === 412) {
        void queryClient.invalidateQueries({ queryKey: liveTvKeys.reminders(baseUrl) });
      }
    },
  });
}

export function useLiveTvRecordings(baseUrl: string | null, enabled = true) {
  return useQuery({
    queryKey: liveTvKeys.recordings(baseUrl ?? ""),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchRecordings(baseUrl, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    refetchInterval: RECORDINGS_REFETCH_INTERVAL_MS,
  });
}

export function useDeleteLiveTvRecording(baseUrl: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (recordingId: string) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return deleteRecording(baseUrl, recordingId);
    },
    // Also refetch on failure: a 404 means the cached list is out of date.
    onSettled: () => {
      if (baseUrl) {
        void queryClient.invalidateQueries({ queryKey: liveTvKeys.recordings(baseUrl) });
      }
    },
  });
}

export function useStopLiveTvRecording(baseUrl: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (recordingId: string) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return stopRecording(baseUrl, recordingId);
    },
    // Show the stopped recording at once, so the list does not offer to stop it again.
    onSuccess: (stopped) => {
      if (baseUrl) {
        queryClient.setQueryData<RecordingsResponse>(liveTvKeys.recordings(baseUrl), (current) =>
          current
            ? {
                ...current,
                recordings: current.recordings.map((item) =>
                  item.id === stopped.id ? stopped : item,
                ),
              }
            : current,
        );
      }
    },
    // Also refetch on failure: a 404 or 409 means the cached list is out of date.
    onSettled: () => {
      if (baseUrl) {
        void queryClient.invalidateQueries({ queryKey: liveTvKeys.recordings(baseUrl) });
      }
    },
  });
}

export function useScheduleLiveTvRecording(baseUrl: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ScheduleRecordingInput) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return scheduleRecording(baseUrl, input);
    },
    onSuccess: () => {
      if (baseUrl) {
        void queryClient.invalidateQueries({ queryKey: liveTvKeys.recordings(baseUrl) });
      }
    },
  });
}

export function useLiveTvFollows(baseUrl: string | null, enabled = true) {
  return useQuery({
    queryKey: liveTvKeys.follows(baseUrl ?? ""),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchFollows(baseUrl, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    staleTime: 60_000,
  });
}

export function useToggleLiveTvFollow(baseUrl: string | null) {
  const queryClient = useQueryClient();

  // Schedule, game detail, team list, and team page responses carry per-user `followed` flags.
  const invalidateFollowedGames = (gatewayUrl: string) => {
    void queryClient.invalidateQueries({ queryKey: liveTvKeys.sportsSchedule(gatewayUrl) });
    void queryClient.invalidateQueries({ queryKey: liveTvKeys.sportsGameDetail(gatewayUrl) });
    void queryClient.invalidateQueries({ queryKey: liveTvKeys.sportsTeams(gatewayUrl) });
    void queryClient.invalidateQueries({ queryKey: liveTvKeys.sportsTeam(gatewayUrl) });
  };

  return useMutation({
    mutationFn: async (follow: FollowedTeamDto): Promise<FollowsResponse> => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      // Toggle against what the user sees, loading only when follows are missing or were
      // invalidated by a 412 (otherwise the stale etag would conflict again).
      const current = await queryClient.fetchQuery({
        queryKey: liveTvKeys.follows(baseUrl),
        queryFn: ({ signal }) => fetchFollows(baseUrl, signal),
        staleTime: Infinity,
      });
      const exists = current.follows.some(
        (item) => item.teamKey === follow.teamKey && item.league === follow.league,
      );
      if (!exists) {
        return addFollow(baseUrl, follow, current.etag);
      }
      try {
        return await removeFollow(baseUrl, follow, current.etag);
      } catch (error: unknown) {
        // Already removed elsewhere: the requested state holds, so just resync.
        if (error instanceof GatewayProblemError && error.status === 404) {
          return fetchFollows(baseUrl);
        }
        throw error;
      }
    },
    onSuccess: (data) => {
      if (baseUrl) {
        queryClient.setQueryData(liveTvKeys.follows(baseUrl), data);
        invalidateFollowedGames(baseUrl);
      }
    },
    onError: (error) => {
      if (baseUrl && error instanceof GatewayProblemError && error.status === 412) {
        void queryClient.invalidateQueries({ queryKey: liveTvKeys.follows(baseUrl) });
        invalidateFollowedGames(baseUrl);
      }
    },
  });
}

export function useSportsSchedule(
  baseUrl: string | null,
  params: SportsScheduleParams,
  enabled = true,
) {
  return useQuery({
    queryKey: liveTvKeys.sportsSchedule(baseUrl ?? "", params),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchSportsSchedule(baseUrl, params, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    staleTime: 60_000,
  });
}

export function useSportsLive(baseUrl: string | null, tz?: string, enabled = true) {
  return useQuery({
    queryKey: liveTvKeys.sportsLive(baseUrl ?? "", tz),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchSportsLive(baseUrl, tz, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    refetchInterval: SPORTS_LIVE_REFETCH_INTERVAL_MS,
  });
}

export function useSportsCalendar(
  baseUrl: string | null,
  params: SportsCalendarParams,
  enabled = true,
) {
  return useQuery({
    queryKey: liveTvKeys.sportsCalendar(baseUrl ?? "", params),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchSportsCalendar(baseUrl, params, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    staleTime: 5 * 60_000,
  });
}

export function useSportsGameDetail(
  baseUrl: string | null,
  gameId: string | null,
  tz?: string,
  enabled = true,
) {
  return useQuery({
    queryKey: liveTvKeys.sportsGameDetail(baseUrl ?? "", gameId ?? "", tz),
    queryFn: ({ signal }) => {
      if (!baseUrl || !gameId) {
        throw new Error("Live TV gateway URL and game id are required.");
      }
      return fetchSportsGameDetail(baseUrl, gameId, tz, signal);
    },
    enabled: Boolean(baseUrl) && Boolean(gameId) && enabled,
    staleTime: 30_000,
  });
}

export function useSportsGameEnrichment(
  baseUrl: string | null,
  gameId: string | null,
  enabled = true,
) {
  return useQuery({
    queryKey: liveTvKeys.sportsGameEnrichment(baseUrl ?? "", gameId ?? ""),
    queryFn: ({ signal }) => {
      if (!baseUrl || !gameId) {
        throw new Error("Live TV gateway URL and game id are required.");
      }
      return fetchSportsGameEnrichment(baseUrl, gameId, signal);
    },
    enabled: Boolean(baseUrl) && Boolean(gameId) && enabled,
    staleTime: 5 * 60_000,
  });
}

export function useSportsTeams(baseUrl: string | null, enabled = true) {
  return useQuery({
    queryKey: liveTvKeys.sportsTeams(baseUrl ?? ""),
    queryFn: ({ signal }) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return fetchSportsTeams(baseUrl, signal);
    },
    enabled: Boolean(baseUrl) && enabled,
    staleTime: 5 * 60_000,
  });
}

export function useSportsTeam(
  baseUrl: string | null,
  league: string | null,
  teamId: string | null,
  tz?: string,
  enabled = true,
) {
  return useQuery({
    queryKey: liveTvKeys.sportsTeam(baseUrl ?? "", league ?? "", teamId ?? "", tz),
    queryFn: ({ signal }) => {
      if (!baseUrl || !league || !teamId) {
        throw new Error("Live TV gateway URL, league, and team id are required.");
      }
      return fetchSportsTeam(baseUrl, league, teamId, tz, signal);
    },
    enabled: Boolean(baseUrl) && Boolean(league) && Boolean(teamId) && enabled,
    refetchInterval: SPORTS_TEAM_REFETCH_INTERVAL_MS,
  });
}
