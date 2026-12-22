// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { Bell, BellOff, ChevronRight, Loader2 } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { GatewayProblemError } from "../../api/gatewayClient";
import {
  useLiveTvReminders,
  useSportsGameDetail,
  useToggleLiveTvReminder,
} from "../../api/queries";
import type { ScheduleGameDto } from "../../api/types";
import { showErrorToast } from "../../components/SportsTeamBadge";
import type { FeaturedGame as FeaturedPick, FeaturedReason } from "../hubSections";
import { isScoreHidden } from "../spoiler";
import { channelKind, channelStationLabel, isExpectedChannel, tuneOrder } from "../tuneOrder";
import { BOARD_FOCUS } from "../ui/boardClasses";
import { BoardButton, BoardSection } from "../ui/BoardKit";
import { channelTag } from "../ui/boardPaint";
import { ChannelButton } from "../ui/ChannelButton";
import { canRemind, channelCountLabel, describeGame, matchupTitle } from "../ui/gameText";
import { Scoreboard } from "../ui/Scoreboard";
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

      {isScoreHidden(game.state, hideScores) ? (
        <div className="bg-card flex flex-wrap items-center justify-between gap-x-3 ps-3">
          <p role="status" className="py-2 text-base">
            {isRevealed ? "Scores shown for this game" : "Scores hidden"}
          </p>
          {/* One button for both, so that focus stays where it is. */}
          <BoardButton
            aria-label={`${isRevealed ? "Hide" : "Reveal"} scores of ${matchupTitle(game)}`}
            onClick={() => onRevealedChange(game, !isRevealed)}
          >
            {isRevealed ? "Hide" : "Reveal"}
          </BoardButton>
        </div>
      ) : null}

      {canRemind(game, textOptions.nowMs) ? (
        <RemindButton
          key={game.id}
          baseUrl={baseUrl}
          game={game}
          channelId={
            channels ? (tuneOrder(channels, teamChannels)[0]?.streamId ?? null) : undefined
          }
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
                  streamId={slot.target.streamId}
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

function RemindButton({
  baseUrl,
  game,
  channelId,
}: {
  baseUrl: string | null;
  game: ScheduleGameDto;
  /** Undefined until the game's channels are known, null when none can be played. */
  channelId: number | null | undefined;
}) {
  const remindersQuery = useLiveTvReminders(baseUrl);
  const toggleReminder = useToggleLiveTvReminder(baseUrl);
  const hasReminder = (remindersQuery.data?.reminders ?? []).some(
    (reminder) => reminder.kind === "game" && reminder.refId === game.id,
  );
  const hasChannel = channelId !== undefined && channelId !== null;

  const handleToggle = () => {
    if (toggleReminder.isPending) {
      return;
    }
    toggleReminder.mutate(
      {
        kind: "game",
        refId: game.id,
        channelId: hasChannel ? String(channelId) : "",
        startUtc: game.startUtc,
        title: game.title,
      },
      {
        onError: (error) =>
          showErrorToast(
            error instanceof GatewayProblemError && error.status === 412
              ? "Your reminders were just changed somewhere else. Try again."
              : `Unable to update the reminder. ${error.message}`,
          ),
      },
    );
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <BoardButton
        tone={hasReminder ? "raised" : "solid"}
        // The gateway rejects a reminder without a channel, but one can always be removed.
        disabled={!remindersQuery.data || !(hasReminder || hasChannel)}
        onClick={handleToggle}
        className="w-full @[40rem]/featured:w-auto"
      >
        {toggleReminder.isPending ? (
          <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        ) : hasReminder ? (
          <BellOff aria-hidden="true" />
        ) : (
          <Bell aria-hidden="true" />
        )}
        {hasReminder ? "Remove reminder" : "Remind me"}
      </BoardButton>
      {channelId === null && !hasReminder ? (
        <p className="text-muted-foreground min-w-0 text-base">
          You can set a reminder once a channel is matched to this game.
        </p>
      ) : null}
    </div>
  );
}
