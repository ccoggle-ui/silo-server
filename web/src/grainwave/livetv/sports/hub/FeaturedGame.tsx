// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { useSportsGameDetail } from "../../api/queries";
import type { ScheduleGameDto } from "../../api/types";
import { prepareSportsWatch } from "../../player/sportsWatch";
import type { FeaturedGame as FeaturedPick, FeaturedReason } from "../hubSections";
import { channelKind, channelStationLabel, isExpectedChannel, tuneOrder } from "../tuneOrder";
import { BOARD_FOCUS } from "../ui/boardClasses";
import { BoardButton, BoardSection } from "../ui/BoardKit";
import { channelTag } from "../ui/boardPaint";
import { ChannelButton } from "../ui/ChannelButton";
import { canRemind, channelCountLabel, describeGame } from "../ui/gameText";
import { RevealRow } from "../ui/RevealRow";
import { Scoreboard } from "../ui/Scoreboard";
import { RemindButton } from "./RemindButton";
import type { HubTextOptions } from "./TeamsRail";
import { watchSlots } from "./watchSlots";

const TITLES: Record<FeaturedReason, string> = {
  live_followed: "Your team live",
  live: "Live now",
  next_followed: "Your next game",
  next: "Next game",
};

export interface FeaturedGameProps {
  featured: FeaturedPick;
  baseUrl: string | null;
  /** The gateway ranks channels and says which are confirmed (`sports.teamChannels`). */
  teamChannels: boolean;
  textOptions: HubTextOptions;
  /** The viewer's setting. `isRevealed` lifts it for this game. */
  hideScores: boolean;
  isRevealed: boolean;
  onRevealedChange: (game: ScheduleGameDto, isRevealed: boolean) => void;
  onOpenGame: (game: ScheduleGameDto, section?: "channels") => void;
}

/** The game on top of the hub: its scoreboard, what can be done about it, and where to watch it. */
export function FeaturedGame({
  featured,
  baseUrl,
  teamChannels,
  textOptions,
  hideScores,
  isRevealed,
  onRevealedChange,
  onOpenGame,
}: FeaturedGameProps) {
  const { game, reason } = featured;
  const detailQuery = useSportsGameDetail(baseUrl, game.id, textOptions.tz);
  const channels = detailQuery.data?.channels;
  const tuneTargets = useMemo(
    () => tuneOrder(channels ?? [], teamChannels),
    [channels, teamChannels],
  );
  const watchList = useMemo(
    () => prepareSportsWatch(game.title, tuneTargets),
    [game.title, tuneTargets],
  );
  const slots = watchSlots({
    channels,
    isLoading: detailQuery.isLoading,
    channelCount: game.channelCount,
    gatewayRanked: teamChannels,
  });
  const options = { ...textOptions, hideScores: hideScores && !isRevealed };
  const isLive = reason === "live" || reason === "live_followed";

  return (
    <BoardSection title={TITLES[reason]} live={isLive} className="@container/featured">
      <button
        type="button"
        onClick={() => onOpenGame(game)}
        aria-label={describeGame(game, options)}
        className={cn("block w-full", BOARD_FOCUS)}
      >
        <Scoreboard game={game} {...options} />
      </button>

      <RevealRow
        game={game}
        hideScores={hideScores}
        isRevealed={isRevealed}
        onRevealedChange={onRevealedChange}
      />
      {canRemind(game, textOptions.nowMs) ? (
        <RemindButton
          key={game.id}
          baseUrl={baseUrl}
          game={game}
          channelId={channels ? (tuneTargets[0]?.streamId ?? null) : undefined}
          className="@[40rem]/featured:w-auto"
        />
      ) : null}

      {slots.length > 0 ? (
        <ul
          aria-label="Watch on"
          aria-busy={detailQuery.isLoading}
          className="grid gap-2 @[40rem]/featured:grid-cols-3"
        >
          {slots.map((slot, index) => (
            <li
              key={slot.kind === "channel" ? slot.channel.id : `${slot.kind}-${index}`}
              className="flex min-w-0"
            >
              {slot.kind === "channel" ? (
                <ChannelButton
                  channelId={slot.channel.id}
                  streamId={slot.target.streamId}
                  watchList={watchList}
                  kind={channelKind(slot.channel.source)}
                  name={slot.target.name}
                  number={slot.channel.num}
                  station={channelStationLabel(slot.channel)}
                  expected={isExpectedChannel(slot.channel, teamChannels)}
                  tag={channelTag(slot.channel, game)}
                  className="flex-1"
                />
              ) : slot.kind === "all" ? (
                <BoardButton
                  onClick={() => onOpenGame(game, "channels")}
                  className="min-h-16 flex-1 justify-between text-lg"
                >
                  {slot.count === 1 ? "1 channel" : `All ${channelCountLabel(slot.count)}`}
                  <ChevronRight className="rtl:rotate-180" aria-hidden="true" />
                </BoardButton>
              ) : (
                <Skeleton className="min-h-16 flex-1 rounded-none" />
              )}
            </li>
          ))}
        </ul>
      ) : isLive && !detailQuery.isLoading ? (
        <p className="text-muted-foreground text-base">No channel found for this game yet.</p>
      ) : null}
    </BoardSection>
  );
}
