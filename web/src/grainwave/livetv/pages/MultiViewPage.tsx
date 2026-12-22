// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Link, useNavigate } from "react-router";
import { ArrowLeft, Keyboard, LayoutGrid, Maximize, Minimize, Play, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useOptionalAuth } from "@/hooks/useAuth";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { useLiveTvAccess, useLiveTvChannels, useLiveTvNow } from "../api/queries";
import type { ChannelDto } from "../api/types";
import { LiveTvShortcutsDialog } from "../components/LiveTvShortcutsDialog";
import {
  isShortcutKeyPress,
  leaveFullscreen,
  useShortcutsHotkey,
} from "../components/useShortcutsHotkey";
import { ChannelPickerDialog } from "../multiview/ChannelPickerDialog";
import { canUseMultiView, MAX_MULTI_VIEW_TILES } from "../multiview/multiViewAccess";
import { MultiViewController } from "../multiview/multiViewController";
import {
  getInitialChannels,
  readMultiViewChannelIds,
  writeMultiViewChannelIds,
} from "../multiview/multiViewLayout";
import { MultiViewSkeleton } from "../multiview/MultiViewSkeleton";
import { MultiViewTile } from "../multiview/MultiViewTile";
import { isLiveTvSessionActive, useLiveTvPlayback } from "../player/LiveTvPlaybackContext";
import { useBackgroundIdleRelease, useIsDocumentHidden } from "../player/useBackgroundIdleRelease";
import { useOtherPlayback } from "../player/useOtherPlayback";

function subscribeToFullscreen(onChange: () => void): () => void {
  document.addEventListener("fullscreenchange", onChange);
  return () => document.removeEventListener("fullscreenchange", onChange);
}

interface MultiViewGridProps {
  baseUrl: string;
  profileId: string;
  lineup: readonly ChannelDto[];
}

function MultiViewGrid({ baseUrl, profileId, lineup }: MultiViewGridProps) {
  const navigate = useNavigate();
  const {
    status: singleStatus,
    channel: singleChannel,
    stopPlayback: stopSinglePlayer,
    registerPendingSlotRelease,
  } = useLiveTvPlayback();
  const nowQuery = useLiveTvNow(baseUrl);
  const nowMap = nowQuery.data?.channels ?? {};

  // Built once, before the effect below stops the single player and its channel is forgotten.
  const [controller] = useState(() => {
    const playingId = singleStatus === "idle" ? null : (singleChannel?.id ?? null);
    const channels = getInitialChannels(lineup, playingId, readMultiViewChannelIds(profileId));
    return new MultiViewController(baseUrl, channels);
  });
  const { tiles, audibleKey } = useSyncExternalStore(controller.subscribe, controller.getSnapshot);

  const releaseAll = useCallback(() => void controller.releaseAll(), [controller]);
  const stopOtherPlayback = useOtherPlayback(releaseAll);

  // The tiles own up to four stream slots, so they wait for the slot the single player frees, and
  // the next player waits for theirs.
  useEffect(() => {
    stopOtherPlayback();
    controller.openAll(stopSinglePlayer());
    const handlePageHide = () => void controller.releaseAll({ keepalive: true });
    window.addEventListener("pagehide", handlePageHide);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      registerPendingSlotRelease(controller.releaseAll({ keepalive: true }));
    };
  }, [controller, registerPendingSlotRelease, stopOtherPlayback, stopSinglePlayer]);

  useBackgroundIdleRelease({
    enabled: tiles.some((tile) => isLiveTvSessionActive(tile.state.status)),
    isPaused: false,
    isHidden: useIsDocumentHidden(),
    onRelease: releaseAll,
  });

  const channelIds = tiles.map((tile) => tile.state.channel.id).join(",");
  useEffect(() => {
    writeMultiViewChannelIds(profileId, channelIds ? channelIds.split(",").map(Number) : []);
  }, [channelIds, profileId]);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const isFullscreen = useSyncExternalStore(subscribeToFullscreen, () =>
    Boolean(document.fullscreenElement),
  );
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [replaceKey, setReplaceKey] = useState<number | null>(null);

  const isFull = tiles.length >= MAX_MULTI_VIEW_TILES;
  const isStopped = tiles.some((tile) => tile.state.status === "suspended");

  const openShortcuts = useCallback(() => {
    leaveFullscreen();
    setShortcutsOpen(true);
  }, []);
  useShortcutsHotkey(openShortcuts);

  const openPicker = useCallback((key: number | null) => {
    leaveFullscreen();
    setReplaceKey(key);
    setPickerOpen(true);
  }, []);

  const pickChannel = (channel: ChannelDto) => {
    setPickerOpen(false);
    stopOtherPlayback();
    if (replaceKey === null) {
      controller.add(channel);
    } else {
      controller.replace(replaceKey, channel);
    }
  };

  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await containerRef.current?.requestFullscreen();
      }
    } catch {
      // The browser refused fullscreen; the grid stays in the page.
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShortcutKeyPress(event)) {
        return;
      }
      const key = event.key.toLowerCase();
      const tile = /^[1-9]$/.test(key) ? tiles[Number(key) - 1] : undefined;
      if (tile) {
        controller.setAudible(tile.key);
      } else if (key === "a" && !isFull) {
        openPicker(null);
      } else if (key === "f") {
        void toggleFullscreen();
      } else {
        return;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [controller, isFull, openPicker, tiles, toggleFullscreen]);

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      className="bg-background flex w-full min-w-0 flex-col gap-3 outline-none md:h-[calc(100dvh-2rem)] md:min-h-[420px] lg:h-[calc(100dvh-4rem)] [&:fullscreen]:overflow-y-auto [&:fullscreen]:p-3"
    >
      <header className="flex items-center gap-2">
        <Button asChild variant="ghost" size="icon-sm">
          <Link to="/tv" aria-label="Back to Channels" title="Back to Channels">
            <ArrowLeft className="rtl:rotate-180" aria-hidden="true" />
          </Link>
        </Button>
        <h1 className="text-foreground min-w-0 truncate text-lg font-semibold tracking-tight">
          Multi-view
        </h1>
        <div className="ms-auto flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={isFull}
            title={isFull ? "The grid is full" : "Add a channel (A)"}
            onClick={() => openPicker(null)}
          >
            <Plus aria-hidden="true" />
            <span className="max-sm:sr-only">Add channel</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Keyboard shortcuts"
            title="Keyboard shortcuts (?)"
            onClick={openShortcuts}
          >
            <Keyboard aria-hidden="true" />
          </Button>
          {document.fullscreenEnabled ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={isFullscreen ? "Exit full screen" : "Full screen"}
              title="Full screen (F)"
              onClick={() => void toggleFullscreen()}
            >
              {isFullscreen ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
            </Button>
          ) : null}
        </div>
      </header>

      {isStopped ? (
        <div
          role="status"
          className="border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3"
        >
          <p className="text-foreground min-w-0 text-sm">
            Multi-view stopped to free up its streams.
          </p>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              stopOtherPlayback();
              controller.openAll(stopSinglePlayer());
            }}
          >
            <Play className="fill-current" aria-hidden="true" />
            Resume all
          </Button>
        </div>
      ) : null}

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-2 md:grid-rows-2">
        {tiles.map((tile, index) => {
          const { channel } = tile.state;
          return (
            <MultiViewTile
              key={tile.key}
              baseUrl={baseUrl}
              tile={tile}
              position={index + 1}
              isAudible={tile.key === audibleKey}
              programmeTitle={nowMap[String(channel.id)]?.current?.title}
              onSelectSound={() => controller.setAudible(tile.key)}
              onOpenFullSize={() => void navigate(`/tv/watch/${channel.id}`)}
              onReplace={() => openPicker(tile.key)}
              onRemove={() => {
                controller.remove(tile.key);
                // The button is gone, so keep keyboard focus in the grid.
                containerRef.current?.focus();
              }}
              onRetry={() => {
                stopOtherPlayback();
                controller.retry(tile.key);
              }}
            />
          );
        })}
        {isFull ? null : (
          <button
            type="button"
            onClick={() => openPicker(null)}
            className="border-border text-muted-foreground hover:bg-accent/50 hover:text-foreground focus-visible:ring-ring/50 flex aspect-video min-h-0 flex-col items-center justify-center gap-2 rounded-xl border border-dashed text-sm font-medium transition-colors focus-visible:ring-[3px] focus-visible:outline-none md:aspect-auto"
          >
            <Plus className="size-6" aria-hidden="true" />
            {tiles.length === 0 ? "Add your first channel" : "Add another channel"}
          </button>
        )}
      </div>

      <ChannelPickerDialog
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        replacing={tiles.find((tile) => tile.key === replaceKey)?.state.channel ?? null}
        baseUrl={baseUrl}
        lineup={lineup}
        nowMap={nowMap}
        usedChannelIds={new Set(tiles.map((tile) => tile.state.channel.id))}
        onPick={pickChannel}
      />
      <LiveTvShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  );
}

function MultiViewMessage({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="mx-auto flex min-h-[60vh] w-full max-w-lg items-center justify-center py-8">
      <div className="border-border bg-card flex w-full flex-col items-center gap-4 rounded-2xl border p-8 text-center shadow-sm">
        <div className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-full">
          <LayoutGrid className="size-6" aria-hidden="true" />
        </div>
        <div className="space-y-2">
          <h1 className="text-foreground text-xl font-semibold tracking-tight">{title}</h1>
          <p className="text-muted-foreground text-sm leading-relaxed">{children}</p>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
          {action}
          <Button asChild variant="outline">
            <Link to="/tv">Back to Channels</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

export function MultiViewPage() {
  const { baseUrl, me } = useLiveTvAccess();
  const userId = useOptionalAuth()?.user?.id;
  const { profile } = useCurrentProfile();
  const isAvailable = canUseMultiView(me);
  const channelsQuery = useLiveTvChannels(baseUrl, isAvailable);
  const lineup = channelsQuery.data?.channels;

  if (!isAvailable) {
    return (
      <MultiViewMessage title="Multi-view needs four streams">
        It plays up to {MAX_MULTI_VIEW_TILES} channels at once, and each one counts as a stream.
        Your account can play {me?.streamLimit ?? 0} at a time. Ask your server administrator to
        raise the limit.
      </MultiViewMessage>
    );
  }

  if (!lineup) {
    return channelsQuery.isError ? (
      <MultiViewMessage
        title="Unable to load channels"
        action={
          <Button type="button" onClick={() => void channelsQuery.refetch()}>
            Retry
          </Button>
        }
      >
        The Live TV gateway did not return the channel lineup. Try again shortly.
      </MultiViewMessage>
    ) : (
      <MultiViewSkeleton />
    );
  }

  if (!baseUrl || !profile) {
    return null;
  }

  // Another viewer or gateway gets a new grid; the old one frees its streams as it goes.
  return (
    <MultiViewGrid
      key={`${baseUrl} ${userId} ${profile.id}`}
      baseUrl={baseUrl}
      profileId={profile.id}
      lineup={lineup}
    />
  );
}

export default MultiViewPage;
