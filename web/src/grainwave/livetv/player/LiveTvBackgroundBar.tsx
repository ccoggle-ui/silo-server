// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useNavigate } from "react-router";
import { Pause, Play, Tv, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLiveTvNow } from "../api/queries";
import { ChannelLogo } from "../components/ChannelLogo";
import { useLiveTvPlayback } from "./LiveTvPlaybackContext";
import type { LiveStreamEngine } from "./useLiveStreamEngine";

export interface LiveTvBackgroundBarProps {
  engine: Pick<LiveStreamEngine, "isPaused" | "togglePlayPause">;
}

/** The details and buttons beside the small picture; the playback host draws the bar around them. */
export function LiveTvBackgroundBar({ engine }: LiveTvBackgroundBarProps) {
  const navigate = useNavigate();
  const { status, baseUrl, channel, error, stopPlayback, retryCurrentChannel } =
    useLiveTvPlayback();
  const nowQuery = useLiveTvNow(baseUrl, channel ? [channel.id] : [], channel !== null);

  if (!channel) {
    return null;
  }

  const programme = nowQuery.data?.channels[String(channel.id)]?.current;
  const isEnded = status === "suspended" || status === "error";

  let subtitle = programme?.title ?? "Live TV";
  if (status === "suspended") {
    subtitle = "Stopped to free up the stream";
  } else if (status === "error") {
    subtitle = error?.title ?? "Playback stopped";
  } else if (status === "tuning") {
    subtitle = "Tuning...";
  } else if (status === "retrying") {
    subtitle = "Reconnecting...";
  }

  return (
    <>
      <div className="flex min-w-0 items-center gap-2.5">
        <ChannelLogo
          baseUrl={baseUrl}
          channel={channel}
          size="sm"
          className="border-white/15 bg-white/10 ring-white/10 [&>span]:text-white/85"
        />
        <div className="min-w-0">
          <div dir="auto" className="bidi-text truncate text-sm font-semibold text-white">
            {channel.name}
          </div>
          <div dir="auto" aria-live="polite" className="bidi-text truncate text-xs text-white/60">
            {subtitle}
          </div>
        </div>
      </div>

      <div className="col-span-2 flex items-center gap-2 sm:col-span-1">
        {isEnded ? (
          <Button
            type="button"
            className="h-10 flex-1 rounded-full px-4 sm:flex-none"
            onClick={() => void retryCurrentChannel()}
          >
            <Play className="me-2 h-4 w-4 fill-current" aria-hidden="true" />
            Resume
          </Button>
        ) : (
          <Button
            type="button"
            className="h-10 flex-1 rounded-full px-4 sm:flex-none"
            onClick={engine.togglePlayPause}
            // While a stream connects there is nothing to pause, unless the browser refused to
            // start it and it needs this press.
            disabled={status !== "playing" && !engine.isPaused}
          >
            {engine.isPaused ? (
              <Play className="me-2 h-4 w-4 fill-current" aria-hidden="true" />
            ) : (
              <Pause className="me-2 h-4 w-4" aria-hidden="true" />
            )}
            {engine.isPaused ? "Play" : "Pause"}
          </Button>
        )}
        <Button
          type="button"
          variant="glass"
          className="h-10 flex-1 rounded-full px-4 sm:flex-none"
          onClick={() => void navigate(`/tv/watch/${channel.id}`)}
          title="Return to the full player"
        >
          <Tv className="me-2 h-4 w-4" aria-hidden="true" />
          Watch
        </Button>
        <Button
          type="button"
          variant="glass"
          size="icon"
          className="h-10 w-10 shrink-0 rounded-full"
          onClick={() => void stopPlayback()}
          title="Stop Live TV"
          aria-label="Stop Live TV"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </>
  );
}
