// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { Fragment, memo, useMemo } from "react";
import { Link } from "react-router";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { sportsWatchState } from "../../player/sportsWatch";
import type { SportsChannelKind, SportsTuneTarget } from "../tuneOrder";
import { BOARD_FOCUS } from "./boardClasses";

const KIND_LABELS: Record<SportsChannelKind, string> = {
  game: "Game channel",
  network: "Network",
  team: "Team channel",
  other: "Channel",
};
const EXPECTED = "Expected";

export interface ChannelButtonProps {
  /** The gateway's id, `"{backendId}:{channelId}"`. */
  channelId: string;
  /** The numeric id to play, or null for a channel that the web player cannot open. */
  streamId: number | null;
  /** The game or team this channel is for, and all of its channels in tune order: when the channel
   * fails, the player offers the next one. Pass a stable array: the button is memoized. */
  watchTitle: string;
  tuneTargets: readonly SportsTuneTarget[];
  kind: SportsChannelKind;
  /** False under a header that already says the kind. Screen readers always hear it. */
  showKind?: boolean;
  name: string;
  number?: string | number | null;
  /** The station, such as "FOX (KDFW)", when the name does not say it. */
  station?: string | null;
  /** True for a channel that is not confirmed to carry the game. */
  expected?: boolean;
  /** "On now" or when it starts. */
  airing?: string | null;
  /** The guide's title, when it adds something. */
  programme?: string | null;
  /** Color of the bar at the start; see `channelTag`. */
  tag: string;
  className?: string;
}

/** A channel to watch: its kind over its name, the number at the end. Links to the player. */
export const ChannelButton = memo(function ChannelButton({
  channelId,
  streamId,
  watchTitle,
  tuneTargets,
  kind,
  showKind = true,
  name,
  number,
  station,
  expected = false,
  airing,
  programme,
  tag,
  className,
}: ChannelButtonProps) {
  const state = useMemo(
    () => sportsWatchState(watchTitle, tuneTargets, channelId),
    [channelId, tuneTargets, watchTitle],
  );
  const channelNumber = String(number ?? "").trim();
  const facts = [station, expected ? EXPECTED : null, airing, programme];
  const shownFacts = [showKind ? KIND_LABELS[kind] : null, ...facts].filter((fact) => fact);
  const label = [
    `Watch ${name}`,
    KIND_LABELS[kind],
    ...facts,
    channelNumber ? `number ${channelNumber}` : null,
  ]
    .filter(Boolean)
    .join(", ");
  const classes = cn(
    "bg-card flex min-h-16 min-w-0 items-stretch text-start transition-colors",
    BOARD_FOCUS,
    className,
  );

  const content = (
    <>
      <span aria-hidden="true" style={{ backgroundColor: tag }} className="w-2 shrink-0" />
      <span className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 px-3 py-2">
        <span className="min-w-0">
          {shownFacts.length > 0 ? (
            <span className="text-muted-foreground block text-sm leading-snug font-bold tracking-wider wrap-anywhere uppercase">
              {shownFacts.map((fact, index) => (
                <Fragment key={index}>
                  {index > 0 ? " · " : null}
                  {fact === EXPECTED ? <span className="text-foreground">{fact}</span> : fact}
                </Fragment>
              ))}
            </span>
          ) : null}
          <span className="block text-lg leading-tight font-bold wrap-anywhere">{name}</span>
        </span>
        {channelNumber ? (
          <span className="text-muted-foreground text-lg font-bold">{channelNumber}</span>
        ) : null}
      </span>
    </>
  );

  if (streamId === null) {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              aria-disabled="true"
              aria-label={label}
              className={cn(classes, "cursor-not-allowed opacity-60")}
            >
              {content}
            </button>
          </TooltipTrigger>
          <TooltipContent>This channel can&rsquo;t be opened in the web player.</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }
  return (
    <Link
      to={`/tv/watch/${streamId}`}
      state={state}
      aria-label={label}
      className={cn(classes, "hover:bg-accent")}
    >
      {content}
    </Link>
  );
});
