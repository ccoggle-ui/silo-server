// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { useOptionalAuth } from "@/hooks/useAuth";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { discoverGatewayBaseUrl, type GatewayDiscoverySource } from "./discovery";
import {
  createReminder,
  deleteReminder,
  fetchChannels,
  fetchFavorites,
  fetchGuideChunk,
  fetchMe,
  fetchNow,
  fetchReminders,
  GatewayProblemError,
  saveFavorites,
  scheduleRecording,
  searchLiveTv,
} from "./gatewayClient";
import { getLiveTvAccessBlockReason, type LiveTvAccessBlockReason } from "./profileAccess";
import type {
  FavoritesResponse,
  GuideChunkParams,
  MeResponse,
  RemindersResponse,
  ScheduleRecordingInput,
  UserReminderDto,
} from "./types";

const NOW_REFETCH_INTERVAL_MS = 60_000;
const DISCOVERY_STALE_TIME_MS = 5 * 60_000;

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
  reminders: (baseUrl: string) => [...liveTvKeys.all, "reminders", baseUrl] as const,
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
      const key = liveTvKeys.favorites(baseUrl);
      const current = queryClient.getQueryData<FavoritesResponse>(key);
      const id = String(channelId);
      const existingIds = current?.channelIds ?? [];
      const nextIds = existingIds.includes(id)
        ? existingIds.filter((item) => item !== id)
        : [...existingIds, id];
      return saveFavorites(baseUrl, nextIds, current?.etag);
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

export function useScheduleLiveTvRecording(baseUrl: string | null) {
  return useMutation({
    mutationFn: (input: ScheduleRecordingInput) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      return scheduleRecording(baseUrl, input);
    },
  });
}
