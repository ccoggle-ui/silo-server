// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useLocation, useNavigate } from "react-router";
import { Loader2, Tv } from "lucide-react";
import { toast } from "sonner";
import { useRootHeightProperty } from "@/hooks/useRootHeightProperty";
import { cn } from "@/lib/utils";
import {
  useLiveTvAccess,
  useLiveTvChannelOrder,
  useLiveTvChannels,
  useLiveTvFavorites,
  useLiveTvNow,
  useToggleLiveTvFavorite,
} from "../api/queries";
import type { ChannelDto } from "../api/types";
import { canUseMultiView, MULTI_VIEW_PATH } from "../multiview/multiViewAccess";
import {
  compareChannelsByNumber,
  type GroupFilter,
  normalizeChannelIds,
  orderGroups,
  resolveGroupFilter,
  selectChannels,
  selectZapChannels,
} from "../prefs/channelOrder";
import { useGuidePreferences } from "../prefs/guidePreferences";
import type { SportsTuneTarget } from "../sports/tuneOrder";
import { LiveTvBackgroundBar } from "./LiveTvBackgroundBar";
import {
  isLiveTvSessionActive,
  isLiveTvWatchPath,
  useLiveTvBackgroundBarVisible,
  useLiveTvPlayback,
} from "./LiveTvPlaybackContext";
import { LiveTvPlayer } from "./LiveTvPlayer";
import { readSportsWatch, sportsWatchState } from "./sportsWatch";
import { useBackgroundIdleRelease, useIsDocumentHidden } from "./useBackgroundIdleRelease";
import { useLiveStreamEngine, type LiveStreamEngine } from "./useLiveStreamEngine";
import { useSlotPosition } from "./useSlotPosition";
import { readWatchGroup, watchGroupState } from "./watchGroup";

function showErrorToast(message: string): void {
  toast.error(message);
}

interface ForegroundControlsProps {
  engine: LiveStreamEngine;
  containerRef: RefObject<HTMLDivElement | null>;
  baseUrl: string;
  channel: ChannelDto;
}

function ForegroundControls({ engine, containerRef, baseUrl, channel }: ForegroundControlsProps) {
  const navigate = useNavigate();
  const { state: locationState } = useLocation();
  const { me } = useLiveTvAccess();
  const channelsQuery = useLiveTvChannels(baseUrl);
  const nowQuery = useLiveTvNow(baseUrl);
  const favoritesQuery = useLiveTvFavorites(baseUrl);
  const orderQuery = useLiveTvChannelOrder(baseUrl);
  const { mutate: toggleFavorite } = useToggleLiveTvFavorite(baseUrl);
  const { preferences } = useGuidePreferences();
  const { hiddenGroupIds, groupOrder, groupNames } = preferences;

  const channels = useMemo(
    () => [...(channelsQuery.data?.channels ?? [])].sort(compareChannelsByNumber),
    [channelsQuery.data],
  );
  const rawGroups = useMemo(() => channelsQuery.data?.groups ?? [], [channelsQuery.data]);
  const groups = useMemo(
    () =>
      orderGroups(rawGroups, channels, groupOrder, groupNames).filter(
        (group) => !hiddenGroupIds.includes(group.id),
      ),
    [channels, groupNames, groupOrder, hiddenGroupIds, rawGroups],
  );

  // Channel up and down move through the group being watched, in that group's own order, as in the
  // Android app. The mini guide switches the group.
  const [chosenGroup, setChosenGroup] = useState<GroupFilter>(() => readWatchGroup(locationState));
  const activeGroup = resolveGroupFilter(chosenGroup, groups);
  const groupChannels = useMemo(
    () =>
      selectChannels({
        channels,
        groups: rawGroups,
        filter: activeGroup,
        favoriteIds: favoritesQuery.data?.channelIds ?? [],
        orderIds: orderQuery.data?.channelIds ?? [],
        hiddenGroupIds,
      }),
    [activeGroup, channels, favoritesQuery.data, hiddenGroupIds, orderQuery.data, rawGroups],
  );
  const resolvedChannel = useMemo(
    () => channels.find((item) => item.id === channel.id) ?? channel,
    [channel, channels],
  );
  const zapChannels = useMemo(
    () =>
      selectZapChannels({
        currentChannel: resolvedChannel,
        groupChannels,
        channels,
        groups: rawGroups,
        orderIds: orderQuery.data?.channelIds ?? [],
      }),
    [channels, groupChannels, orderQuery.data, rawGroups, resolvedChannel],
  );
  const nowMap = useMemo(() => nowQuery.data?.channels ?? {}, [nowQuery.data]);
  const favoriteIds = useMemo(
    () => new Set(normalizeChannelIds(favoritesQuery.data?.channelIds ?? [])),
    [favoritesQuery.data],
  );

  const handleToggleFavorite = useCallback(
    (channelId: number) => {
      toggleFavorite(channelId, {
        onError: (error) => showErrorToast(error.message || "Could not update favorites"),
      });
    },
    [toggleFavorite],
  );

  const sportsWatch = useMemo(() => readSportsWatch(locationState), [locationState]);

  const handleSelectChannel = useCallback(
    (channelId: number) => {
      void navigate(`/tv/watch/${channelId}`, { replace: true });
    },
    [navigate],
  );

  const handleSelectSportsChannel = useCallback(
    (target: SportsTuneTarget) => {
      if (!sportsWatch) {
        return;
      }
      const nextSports = sportsWatchState(
        sportsWatch.gameTitle,
        sportsWatch.targets,
        target.channelId,
      );
      const nextState =
        typeof locationState === "object" &&
        locationState !== null &&
        "liveTvGroup" in locationState
          ? { ...watchGroupState(readWatchGroup(locationState)), ...nextSports }
          : nextSports;
      void navigate(`/tv/watch/${target.streamId}`, { replace: true, state: nextState });
    },
    [locationState, navigate, sportsWatch],
  );

  return (
    <LiveTvPlayer
      engine={engine}
      containerRef={containerRef}
      baseUrl={baseUrl}
      channel={resolvedChannel}
      channels={channels}
      groups={groups}
      allGroups={rawGroups}
      activeGroup={activeGroup}
      groupChannels={groupChannels}
      zapChannels={zapChannels}
      onSelectGroup={setChosenGroup}
      favoriteIds={favoriteIds}
      nowMap={nowMap}
      sportsWatch={sportsWatch}
      onSelectChannel={handleSelectChannel}
      onSelectSportsChannel={handleSelectSportsChannel}
      onToggleFavorite={handleToggleFavorite}
      onOpenMultiView={canUseMultiView(me) ? () => void navigate(MULTI_VIEW_PATH) : undefined}
      onBack={() => void navigate("/tv")}
    />
  );
}

type HostMode = "foreground" | "bar" | "hidden";

const ROOT_CLASSES: Record<HostMode, string> = {
  // Moves with the page while the sidebar collapses: same distance, same clock. Above the page
  // content's z-10, which comes later in the DOM.
  foreground: "follows-sidebar-collapse absolute z-20",
  // Placed like WatchPlaybackBar, which explains the offsets.
  bar: "follows-sidebar-collapse pointer-events-none fixed start-[calc(var(--app-sidebar-offset,0px)+0.75rem)] end-3 bottom-3 z-40 flex justify-center [--sidebar-follow-shift:98px]",
  hidden: "pointer-events-none fixed start-0 top-0 size-px overflow-hidden opacity-0",
};

const CONTAINER_CLASSES: Record<HostMode, string> = {
  foreground:
    "relative flex h-full w-full overflow-hidden rounded-xl bg-black text-white select-none",
  bar: "glass-dark border-border/70 focus-visible:ring-ring/60 focus-visible:ring-2 focus-visible:outline-none pointer-events-auto grid w-full max-w-4xl grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-2xl border px-3 py-2.5 shadow-[0_24px_80px_-32px_rgba(0,0,0,0.7)] backdrop-blur-xl sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:gap-3 sm:px-4 sm:py-3",
  hidden: "h-full w-full",
};

const STAGE_CLASSES: Record<HostMode, string> = {
  foreground: "relative h-full min-w-0 flex-1 overflow-hidden",
  bar: "relative aspect-video w-20 overflow-hidden rounded-lg bg-black sm:w-28",
  hidden: "h-full w-full",
};

/**
 * Owns the Live TV `<video>` for as long as a session lasts, on every page.
 *
 * Moving a playing video to another parent interrupts it, so nothing here moves in the DOM. The
 * same elements are restyled instead: on the watch page they cover the slot that page provides,
 * and elsewhere they are the card and small picture of the background bar.
 */
export default function LiveTvPlaybackHost() {
  const {
    status,
    baseUrl,
    channel,
    hlsUrl,
    activeVariant,
    foregroundSlot,
    stopPlayback,
    suspendPlayback,
    reportPlaybackPlaying,
    reportPlaybackFailure,
  } = useLiveTvPlayback();
  const { pathname } = useLocation();
  const access = useLiveTvAccess();
  const isBarVisible = useLiveTvBackgroundBarVisible();
  const slotPosition = useSlotPosition(foregroundSlot);
  const isDocumentHidden = useIsDocumentHidden();
  // Shares the VOD bar's property, which every page already clears. Only one of the two can show,
  // because Live TV and VOD stop each other.
  const barRef = useRootHeightProperty("--watch-bar-height", { includeBottomInset: true });
  const containerRef = useRef<HTMLDivElement | null>(null);

  const engine = useLiveStreamEngine({
    sourceKey: channel?.id ?? null,
    status,
    hlsUrl,
    activeVariant,
    onPlaying: reportPlaybackPlaying,
    onFailure: reportPlaybackFailure,
  });
  const { videoRef, videoProps, isPaused, isPipActive } = engine;

  // Hidden covers the moment before the watch page has loaded far enough to provide its slot.
  const mode: HostMode = slotPosition ? "foreground" : isBarVisible ? "bar" : "hidden";

  useBackgroundIdleRelease({
    enabled: isBarVisible && isLiveTvSessionActive(status),
    isPaused,
    isHidden: isDocumentHidden && !isPipActive,
    onRelease: suspendPlayback,
  });

  // The access gate replaces the watch page when access is lost. That is not leaving the page, so
  // playback must not carry on unseen behind the gate's message.
  const isBlockedOnWatchPage = isLiveTvWatchPath(pathname) && !access.isLoading && !access.allowed;
  useEffect(() => {
    if (isBlockedOnWatchPage) {
      void stopPlayback();
    }
  }, [isBlockedOnWatchPage, stopPlayback]);

  // Browser Back leaves the watch page without leaving fullscreen.
  useEffect(() => {
    if (
      mode !== "foreground" &&
      document.fullscreenElement &&
      document.fullscreenElement === containerRef.current
    ) {
      document.exitFullscreen().catch(() => {});
    }
  }, [mode]);

  // Leaving the player removes the control that had focus. Without this, Tab would carry on from
  // the page, past a channel list that keeps loading rows, and not reach the bar.
  const leftPlayerRef = useRef(false);
  useEffect(() => {
    if (mode === "foreground") {
      leftPlayerRef.current = true;
    } else if (mode === "bar" && leftPlayerRef.current) {
      leftPlayerRef.current = false;
      if (!document.activeElement || document.activeElement === document.body) {
        containerRef.current?.focus({ preventScroll: true });
      }
    }
  }, [mode]);

  // A picture-in-picture window without a stream would stay open and black.
  useEffect(() => {
    if (
      (status === "suspended" || status === "error") &&
      document.pictureInPictureElement &&
      document.pictureInPictureElement === videoRef.current
    ) {
      document.exitPictureInPicture().catch(() => {});
    }
  }, [status, videoRef]);

  if (!baseUrl || !channel) {
    return null;
  }

  const isConnecting = status === "tuning" || status === "retrying";
  const StageIcon = isConnecting ? Loader2 : Tv;

  return (
    <div
      ref={mode === "bar" ? barRef : undefined}
      role="region"
      aria-label={mode === "bar" ? "Live TV background playback" : "Live TV player"}
      inert={mode === "hidden"}
      className={ROOT_CLASSES[mode]}
      style={mode === "foreground" ? (slotPosition ?? undefined) : undefined}
    >
      <div
        ref={containerRef}
        tabIndex={mode === "bar" ? -1 : undefined}
        className={CONTAINER_CLASSES[mode]}
      >
        <div className={STAGE_CLASSES[mode]}>
          <video
            ref={videoRef}
            className="h-full w-full bg-black object-contain"
            playsInline
            {...videoProps}
          />
          {mode === "bar" && status !== "playing" && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/55 text-white/80">
              <StageIcon
                className={cn("h-5 w-5", isConnecting && "animate-spin")}
                aria-hidden="true"
              />
            </div>
          )}
        </div>

        {mode === "foreground" && (
          <ForegroundControls
            engine={engine}
            containerRef={containerRef}
            baseUrl={baseUrl}
            channel={channel}
          />
        )}
        {mode === "bar" && <LiveTvBackgroundBar engine={engine} />}
      </div>
    </div>
  );
}
