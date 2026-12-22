// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { Link } from "react-router";
import { cn } from "@/lib/utils";
import type { SportsChannelKind } from "../tuneOrder";
import { BOARD_FOCUS } from "./boardClasses";

const KIND_LABELS: Record<SportsChannelKind, string> = {
  game: "Game channel",
  network: "Network",
  team: "Team channel",
  other: "Channel",
};

export interface ChannelButtonProps {
  /** The numeric channel id to play. */
  streamId: number;
  kind: SportsChannelKind;
  name: string;
  number?: string | number | null;
  /** The station, such as "FOX (KDFW)", when the name does not say it. */
  station?: string | null;
  /** True for a channel that is not confirmed to carry the game. */
  expected?: boolean;
  /** Color of the bar at the start; see `channelTag`. */
  tag: string;
  className?: string;
}

/** A channel to watch: its kind over its name, the number at the end. Links to the player. */
export function ChannelButton({
  streamId,
  kind,
  name,
  number,
  station,
  expected = false,
  tag,
  className,
}: ChannelButtonProps) {
  const kindLabel = KIND_LABELS[kind];
  const channelNumber = String(number ?? "").trim();
  return (
    <Link
      to={`/tv/watch/${streamId}`}
      aria-label={[
        `Watch ${name}`,
        kindLabel,
        station,
        expected ? "Expected" : null,
        channelNumber ? `number ${channelNumber}` : null,
      ]
        .filter(Boolean)
        .join(", ")}
      className={cn(
        "bg-card hover:bg-accent flex min-h-16 min-w-0 items-stretch transition-colors",
        BOARD_FOCUS,
        className,
      )}
    >
      <span aria-hidden="true" style={{ backgroundColor: tag }} className="w-2 shrink-0" />
      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 px-3 py-2">
        <span className="min-w-0">
          <span className="text-muted-foreground block text-sm leading-snug font-bold tracking-wider wrap-anywhere uppercase">
            {[kindLabel, station].filter(Boolean).join(" · ")}
            {expected ? <span className="text-foreground"> · Expected</span> : null}
          </span>
          <span className="block text-lg leading-tight font-bold wrap-anywhere">{name}</span>
        </span>
        {channelNumber ? (
          <span className="text-muted-foreground text-lg font-bold">{channelNumber}</span>
        ) : null}
      </span>
    </Link>
  );
}
