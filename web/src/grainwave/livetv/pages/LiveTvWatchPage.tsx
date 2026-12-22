// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useNavigate, useParams } from "react-router";
import { AlertCircle, ArrowLeft, Loader2 } from "lucide-react";
import { useLiveTvAccess, useLiveTvChannels } from "../api/queries";
import { useLiveTvPlayback } from "../player/LiveTvPlaybackContext";

export function LiveTvWatchPage() {
  const { channelId: rawChannelId } = useParams();
  const navigate = useNavigate();
  const access = useLiveTvAccess();
  const baseUrl = access.allowed ? access.baseUrl : null;

  const channelsQuery = useLiveTvChannels(baseUrl, Boolean(baseUrl));
  const {
    channel: sessionChannel,
    ensureChannelTuned,
    stopPlayback,
    leaveWatchPage,
    setForegroundSlot,
  } = useLiveTvPlayback();

  const channelId = Number(rawChannelId);
  const lineup = channelsQuery.data?.channels;
  // A channel already playing in the background does not wait for the lineup, or depend on it
  // loading, to come back to the foreground.
  const channel =
    (lineup
      ? lineup.find((item) => item.id === channelId)
      : sessionChannel?.id === channelId
        ? sessionChannel
        : null) ?? null;

  const channelRef = useRef(channel);
  const resolvedChannelId = channel?.id ?? null;

  useEffect(() => {
    channelRef.current = channel;
  }, [channel]);

  // Tune whenever the gateway or resolved channel changes.
  useEffect(() => {
    if (access.isLoading) {
      return;
    }
    const activeChannel = channelRef.current;
    if (!baseUrl || (!channelsQuery.isLoading && resolvedChannelId === null)) {
      void stopPlayback();
      return;
    }
    if (resolvedChannelId === null || !activeChannel) {
      return;
    }
    void ensureChannelTuned(baseUrl, activeChannel);
  }, [
    access.isLoading,
    baseUrl,
    channelsQuery.isLoading,
    ensureChannelTuned,
    resolvedChannelId,
    stopPlayback,
  ]);

  // Before paint, so a failed channel never shows in the background bar.
  useLayoutEffect(() => leaveWatchPage, [leaveWatchPage]);

  const handleBack = useCallback(() => {
    navigate("/tv");
  }, [navigate]);

  if (access.isLoading || (baseUrl && channelsQuery.isLoading && !channel)) {
    return (
      <div className="flex h-[calc(100dvh-2rem)] min-h-[420px] w-full flex-col items-center justify-center gap-3 rounded-xl bg-black text-white lg:h-[calc(100dvh-4rem)]">
        <Loader2 className="h-8 w-8 animate-spin text-white/80" />
        <p className="text-sm text-white/75">Loading channel...</p>
      </div>
    );
  }

  if (!access.allowed || !baseUrl) {
    return (
      <div className="flex h-[calc(100dvh-2rem)] min-h-[420px] w-full flex-col items-center justify-center gap-4 rounded-xl bg-zinc-950 p-6 text-center text-white lg:h-[calc(100dvh-4rem)]">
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

  if (channelsQuery.isError && !channel) {
    return (
      <div className="flex h-[calc(100dvh-2rem)] min-h-[420px] w-full flex-col items-center justify-center gap-4 rounded-xl bg-zinc-950 p-6 text-center text-white lg:h-[calc(100dvh-4rem)]">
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
      <div className="flex h-[calc(100dvh-2rem)] min-h-[420px] w-full flex-col items-center justify-center gap-4 rounded-xl bg-zinc-950 p-6 text-center text-white lg:h-[calc(100dvh-4rem)]">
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

  // LiveTvPlaybackHost covers this box with the player.
  return (
    <div
      ref={setForegroundSlot}
      className="h-[calc(100dvh-2rem)] min-h-[420px] w-full rounded-xl bg-black lg:h-[calc(100dvh-4rem)]"
    />
  );
}

export default LiveTvWatchPage;
