// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import {
  AlertCircle,
  ArrowLeftRight,
  Expand,
  Loader2,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ChannelLogo } from "../components/ChannelLogo";
import { describeConnecting, isLiveTvSessionActive } from "../player/liveSession";
import { useLiveStreamEngine } from "../player/useLiveStreamEngine";
import type { MultiViewTileView } from "./multiViewController";

const TILE_BUTTON_CLASS = "bg-black/60 text-white hover:bg-black/80 hover:text-white";

export interface MultiViewTileProps {
  baseUrl: string;
  tile: MultiViewTileView;
  /** From 1; also the key that gives this tile sound. */
  position: number;
  isAudible: boolean;
  programmeTitle: string | undefined;
  onSelectSound: () => void;
  onOpenFullSize: () => void;
  onReplace: () => void;
  onRemove: () => void;
  onRetry: () => void;
}

export function MultiViewTile({
  baseUrl,
  tile,
  position,
  isAudible,
  programmeTitle,
  onSelectSound,
  onOpenFullSize,
  onReplace,
  onRemove,
  onRetry,
}: MultiViewTileProps) {
  const { channel, status, hlsUrl, activeVariant, retryInfo, error } = tile.state;
  const { videoRef, videoProps, isPaused, togglePlayPause } = useLiveStreamEngine({
    sourceKey: channel.id,
    status,
    hlsUrl,
    activeVariant,
    onPlaying: tile.reportPlaying,
    onFailure: tile.reportFailure,
  });

  // The browser can refuse to start sound before the viewer interacts with the page.
  const needsPlayPress = isPaused && isLiveTvSessionActive(status);
  const connecting = needsPlayPress ? null : describeConnecting(status, retryInfo, channel.name);
  const SoundIcon = isAudible ? Volume2 : VolumeX;

  return (
    <section
      aria-label={`Tile ${position}: ${channel.name}`}
      className={cn(
        "group relative aspect-video min-h-0 min-w-0 overflow-hidden rounded-xl bg-black text-white md:aspect-auto",
        isAudible && "ring-primary ring-2",
      )}
    >
      <video
        ref={videoRef}
        className="absolute inset-0 h-full w-full object-contain"
        playsInline
        muted={!isAudible}
        // A picture-in-picture window would keep one tile on screen while the hidden tab stops all.
        disablePictureInPicture
        {...videoProps}
      />

      <button
        type="button"
        aria-pressed={isAudible}
        aria-label={`Sound from ${channel.name}`}
        title={`Play sound from this channel (${position})`}
        onClick={onSelectSound}
        className="absolute inset-0 cursor-pointer rounded-xl focus-visible:ring-4 focus-visible:ring-white focus-visible:outline-none focus-visible:ring-inset"
      />

      <span className="pointer-events-none absolute start-2 top-2 inline-flex items-center gap-1.5 rounded-full bg-black/60 px-2 py-1 text-xs font-medium tabular-nums">
        <SoundIcon className="size-3.5" aria-hidden="true" />
        <span aria-hidden="true">{position}</span>
      </span>

      <div
        role="status"
        className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 px-4 text-center text-sm"
      >
        {connecting ? (
          <>
            <Loader2
              className="size-7 animate-spin text-white/90 motion-reduce:animate-none"
              aria-hidden="true"
            />
            {connecting}
          </>
        ) : status === "suspended" ? (
          `${channel.name} is stopped`
        ) : null}
      </div>

      {needsPlayPress ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <Button
            type="button"
            aria-label={`Play ${channel.name}`}
            className="pointer-events-auto rounded-full"
            onClick={togglePlayPause}
          >
            <Play className="fill-current" aria-hidden="true" />
            Play
          </Button>
        </div>
      ) : null}

      {status === "error" && error ? (
        <div
          role="alert"
          className="absolute inset-0 flex flex-col items-center gap-2 overflow-y-auto bg-zinc-950 px-4 pt-9 pb-14 text-center"
        >
          <AlertCircle className="mt-auto size-5 shrink-0 text-red-400" aria-hidden="true" />
          <p className="text-sm font-semibold">{error.title}</p>
          <p className="max-w-sm text-xs text-white/75">{error.detail}</p>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="mb-auto"
            aria-label={`Retry ${channel.name}`}
            onClick={onRetry}
          >
            <RefreshCw aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : null}

      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 flex items-center gap-2 bg-linear-to-t from-black/85 to-transparent px-2 pt-6 pb-2 transition-opacity",
          status === "playing" &&
            !needsPlayPress &&
            "opacity-0 group-hover:opacity-100 group-has-[:focus-visible]:opacity-100 pointer-coarse:opacity-100",
        )}
      >
        <ChannelLogo
          baseUrl={baseUrl}
          channel={channel}
          size="sm"
          className="border-white/15 bg-white/10 ring-white/10 [&>span]:text-white/85"
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-xs font-semibold sm:text-sm">{channel.name}</p>
          {programmeTitle ? (
            <p className="truncate text-xs text-white/70">{programmeTitle}</p>
          ) : null}
        </div>
        <div className="pointer-events-auto flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={TILE_BUTTON_CLASS}
            aria-label={`Open ${channel.name} full size`}
            title="Open full size"
            onClick={onOpenFullSize}
          >
            <Expand aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={TILE_BUTTON_CLASS}
            aria-label={`Replace ${channel.name}`}
            title="Replace"
            onClick={onReplace}
          >
            <ArrowLeftRight aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={TILE_BUTTON_CLASS}
            aria-label={`Remove ${channel.name}`}
            title="Remove"
            onClick={onRemove}
          >
            <X aria-hidden="true" />
          </Button>
        </div>
      </div>
    </section>
  );
}
