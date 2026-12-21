// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useNavigate, useParams } from "react-router";
import { AlertCircle, ArrowLeft, Loader2 } from "lucide-react";
import {
  useLiveTvAccess,
  useLiveTvChannels,
  useLiveTvFavorites,
  useLiveTvNow,
  useToggleLiveTvFavorite,
} from "../api/queries";
import type { ChannelDto } from "../api/types";
import { useLiveTvPlayback } from "../player/LiveTvPlaybackContext";
import { LiveTvPlayer } from "../player/LiveTvPlayer";

function compareChannels(a: ChannelDto, b: ChannelDto): number {
  if (a.number != null && b.number != null && a.number !== b.number) {
    return a.number - b.number;
  }
  if (a.number != null && b.number == null) {
    return -1;
  }
  if (a.number == null && b.number != null) {
    return 1;
  }
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}

export function LiveTvWatchPage() {
  const { channelId: rawChannelId } = useParams();
  const navigate = useNavigate();
  const access = useLiveTvAccess();
  const baseUrl = access.allowed ? access.baseUrl : null;

  const channelsQuery = useLiveTvChannels(baseUrl, Boolean(baseUrl));
  const nowQuery = useLiveTvNow(baseUrl, undefined, Boolean(baseUrl));
  const favoritesQuery = useLiveTvFavorites(baseUrl, Boolean(baseUrl));
  const toggleFavoriteMutation = useToggleLiveTvFavorite(baseUrl);
  const { tuneChannel, stopPlayback } = useLiveTvPlayback();

  const parsedChannelId = rawChannelId ? Number(rawChannelId) : NaN;
  const channels = useMemo(
    () => [...(channelsQuery.data?.channels ?? [])].sort(compareChannels),
    [channelsQuery.data],
  );
  const groups = useMemo(() => channelsQuery.data?.groups ?? [], [channelsQuery.data]);
  const nowMap = useMemo(() => nowQuery.data?.channels ?? {}, [nowQuery.data]);
  const favoriteIds = useMemo(
    () => new Set<string>(favoritesQuery.data?.channelIds ?? []),
    [favoritesQuery.data],
  );

  const channel = useMemo(
    () =>
      Number.isFinite(parsedChannelId)
        ? (channels.find((item) => item.id === parsedChannelId) ?? null)
        : null,
    [channels, parsedChannelId],
  );

  const channelRef = useRef(channel);
  const resolvedChannelId = channel?.id ?? null;

  useEffect(() => {
    channelRef.current = channel;
  }, [channel]);

  // Tune whenever the gateway or resolved channel changes.
  useEffect(() => {
    const activeChannel = channelRef.current;
    if (!baseUrl || (!channelsQuery.isLoading && resolvedChannelId === null)) {
      void stopPlayback();
      return;
    }
    if (resolvedChannelId === null || !activeChannel) {
      return;
    }
    void tuneChannel(baseUrl, activeChannel);
  }, [baseUrl, channelsQuery.isLoading, resolvedChannelId, stopPlayback, tuneChannel]);

  // Release the active Live TV stream slot when leaving the watch page.
  useEffect(() => {
    return () => {
      void stopPlayback();
    };
  }, [stopPlayback]);

  const handleSelectChannel = useCallback(
    (nextChannelId: number) => {
      navigate(`/tv/watch/${nextChannelId}`, { replace: true });
    },
    [navigate],
  );

  const handleToggleFavorite = useCallback(
    (id: number) => {
      toggleFavoriteMutation.mutate(id);
    },
    [toggleFavoriteMutation],
  );

  const handleBack = useCallback(() => {
    navigate("/tv");
  }, [navigate]);

  if (access.isLoading || (baseUrl && channelsQuery.isLoading)) {
    return (
      <div className="flex h-[calc(100dvh-2rem)] min-h-[420px] w-full flex-col items-center justify-center gap-3 rounded-xl bg-black text-white">
        <Loader2 className="h-8 w-8 animate-spin text-white/80" />
        <p className="text-sm text-white/75">Loading channel...</p>
      </div>
    );
  }

  if (!access.allowed || !baseUrl) {
    return (
      <div className="flex h-[calc(100dvh-2rem)] min-h-[420px] w-full flex-col items-center justify-center gap-4 rounded-xl bg-zinc-950 p-6 text-center text-white">
        <AlertCircle className="h-10 w-10 text-amber-400" />
        <div>
          <h1 className="text-lg font-semibold">Live TV unavailable</h1>
          <p className="mt-1 text-sm text-white/70">
            {access.blockReason === "impersonating"
              ? "Live TV is unavailable while impersonating another user."
              : access.blockReason === "parental_restricted"
                ? "Live TV is restricted for this profile."
                : "Could not connect to a Live TV gateway for this account."}
          </p>
        </div>
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black transition hover:bg-white/90"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Channels
        </button>
      </div>
    );
  }

  if (channelsQuery.isError) {
    return (
      <div className="flex h-[calc(100dvh-2rem)] min-h-[420px] w-full flex-col items-center justify-center gap-4 rounded-xl bg-zinc-950 p-6 text-center text-white">
        <AlertCircle className="h-10 w-10 text-red-400" />
        <div>
          <h1 className="text-lg font-semibold">Unable to load channels</h1>
          <p className="mt-1 text-sm text-white/70">
            The Live TV gateway did not return the channel lineup. Try again shortly.
          </p>
        </div>
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black transition hover:bg-white/90"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Channels
        </button>
      </div>
    );
  }

  if (!channel) {
    return (
      <div className="flex h-[calc(100dvh-2rem)] min-h-[420px] w-full flex-col items-center justify-center gap-4 rounded-xl bg-zinc-950 p-6 text-center text-white">
        <AlertCircle className="h-10 w-10 text-white/60" />
        <div>
          <h1 className="text-lg font-semibold">Channel not found</h1>
          <p className="mt-1 text-sm text-white/70">
            This channel is not available in the current Live TV lineup.
          </p>
        </div>
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black transition hover:bg-white/90"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Channels
        </button>
      </div>
    );
  }

  return (
    <div className="h-[calc(100dvh-2rem)] min-h-[420px] w-full overflow-hidden rounded-xl bg-black">
      <LiveTvPlayer
        baseUrl={baseUrl}
        channel={channel}
        channels={channels}
        groups={groups}
        favoriteIds={favoriteIds}
        nowMap={nowMap}
        onSelectChannel={handleSelectChannel}
        onToggleFavorite={handleToggleFavorite}
        onBack={handleBack}
      />
    </div>
  );
}

export default LiveTvWatchPage;
