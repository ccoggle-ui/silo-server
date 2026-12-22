// SPDX-License-Identifier: AGPL-3.0-or-later
import { cn } from "@/lib/utils";
import type { ScheduleGameDto, ScheduleTeamDto } from "../../api/types";
import { isGameInProgress } from "../hubSections";
import { normalizeGameState, visibleRecord } from "../spoiler";
import { LiveBadge } from "./BoardKit";
import {
  gameLeagueCode,
  gameStatus,
  isBehind,
  liveDetail,
  shownScore,
  splitClock,
  type GameTextOptions,
} from "./gameText";
import { Score, TeamSlab } from "./TeamParts";

export interface ScoreboardProps extends GameTextOptions {
  game: ScheduleGameDto;
  /** The route of a team's page, or null. Leave it out when the scoreboard is inside a button. */
  teamPath?: (team: ScheduleTeamDto) => string | null;
  onFollowLink?: () => void;
}

/**
 * The big scoreboard: slanted team blocks around the clock, stacked when narrow. It is only spans
 * and leaves hidden scores out, so it can sit inside a button named with `describeGame`.
 */
export function Scoreboard({ game, teamPath, onFollowLink, ...options }: ScoreboardProps) {
  const { hideScores } = options;
  const side = { game, hideScores, teamPath, onFollowLink };
  if (!game.away || !game.home) {
    return (
      <span className="block w-full bg-(--board-panel) text-start">
        <Status game={game} {...options} />
        <span className="bg-secondary block py-5 ps-4 pe-8 text-2xl leading-tight font-bold tracking-wide wrap-anywhere uppercase [clip-path:var(--board-slant-end)]">
          {game.title}
        </span>
      </span>
    );
  }
  return (
    <span className="@container/score block w-full bg-(--board-panel) text-start">
      <span className="grid grid-cols-1 gap-y-0.5 @[40rem]/score:min-h-32 @[40rem]/score:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
        <Side {...side} side="away" team={game.away} />
        <Status
          game={game}
          {...options}
          className="order-first @[40rem]/score:order-none @[40rem]/score:w-36 @[40rem]/score:flex-col @[40rem]/score:flex-nowrap @[40rem]/score:justify-center @[40rem]/score:text-center @[54rem]/score:w-44"
        />
        <Side {...side} side="home" team={game.home} />
      </span>
    </span>
  );
}

function Side({
  game,
  side,
  team,
  hideScores,
  teamPath,
  onFollowLink,
}: Pick<ScoreboardProps, "game" | "hideScores" | "teamPath" | "onFollowLink"> & {
  side: "away" | "home";
  team: ScheduleTeamDto;
}) {
  return (
    <span
      className={cn(
        "flex min-w-0 @max-[18rem]/score:flex-col",
        side === "home" && "@[40rem]/score:flex-row-reverse",
      )}
    >
      <TeamSlab
        league={game.league}
        team={team}
        detail={visibleRecord(team, hideScores)}
        slant={side === "home" ? "scoreboard-home" : "end"}
        to={teamPath?.(team)}
        onFollowLink={onFollowLink}
      />
      <Score
        value={shownScore(game, team, hideScores)}
        behind={isBehind(game, side, hideScores)}
        className="min-w-20 self-center px-2 text-center text-5xl leading-none @max-[18rem]/score:self-start @max-[18rem]/score:pt-1.5 @max-[18rem]/score:pb-2.5 @max-[18rem]/score:text-start @[40rem]/score:text-[3.5rem] @[40rem]/score:leading-none @[54rem]/score:min-w-28 @[54rem]/score:text-[5rem] @[54rem]/score:leading-none"
      />
    </span>
  );
}

function Status({
  game,
  className,
  ...options
}: GameTextOptions & {
  game: ScheduleGameDto;
  className?: string;
}) {
  const isLive = isGameInProgress(game, options.nowMs);
  const liveLabel = normalizeGameState(game.state) === "in" ? "Live" : "On now";
  const detail = liveDetail(game, options.hideScores);
  const { clock, period } = detail ? splitClock(detail) : { clock: null, period: null };
  const headline = isLive ? clock : gameStatus(game, options);
  const facts = [gameLeagueCode(game), period, game.network?.trim()].filter(Boolean).join(" · ");

  return (
    <span
      className={cn("flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5", className)}
    >
      {isLive ? <LiveBadge label={liveLabel} /> : null}
      {headline ? (
        <span className="text-2xl leading-tight font-bold uppercase @[54rem]/score:text-3xl">
          {headline}
        </span>
      ) : null}
      <span className="text-muted-foreground max-w-full min-w-0 text-sm leading-tight tracking-wide wrap-anywhere uppercase">
        {facts}
      </span>
    </span>
  );
}
