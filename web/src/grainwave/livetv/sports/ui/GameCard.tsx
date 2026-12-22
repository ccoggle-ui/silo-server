// SPDX-License-Identifier: AGPL-3.0-or-later
import { memo } from "react";
import { Star } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ScheduleGameDto } from "../../api/types";
import { isGameInProgress } from "../hubSections";
import { normalizeGameState } from "../spoiler";
import { BOARD_FOCUS_INSET } from "./boardClasses";
import { LiveDot } from "./BoardKit";
import { BOARD_NEUTRAL, teamPaint } from "./boardPaint";
import {
  airingLabel,
  describeGame,
  gameLeagueCode,
  gameStatus,
  isBehind,
  shownScore,
  type GameTextOptions,
} from "./gameText";
import { TeamStrip } from "./TeamParts";

export interface GameCardProps extends GameTextOptions {
  game: ScheduleGameDto;
  /** Pass a stable function: the card is memoized for lists of 100 games and more. */
  onOpen: (game: ScheduleGameDto) => void;
}

/**
 * A game as a card button: status and league, both teams, and where an unfinished game is on. For
 * lists, see `GAME_GRID` and `GAME_GRID_ITEM`.
 */
export const GameCard = memo(function GameCard({ game, onOpen, ...options }: GameCardProps) {
  const { hideScores, nowMs } = options;
  const state = normalizeGameState(game.state);
  const isOver = state === "post" || state === "postponed" || state === "canceled";
  const airing = isOver ? null : airingLabel(game);

  return (
    <button
      type="button"
      onClick={() => onOpen(game)}
      aria-label={[
        describeGame(game, options),
        isOver ? null : airingLabel(game, true),
        game.followed ? "a team you follow" : null,
      ]
        .filter(Boolean)
        .join(", ")}
      className={cn(
        "bg-card hover:bg-accent @container/card relative flex h-full w-full min-w-0 flex-col px-3 pt-3.5 pb-2.5 text-start transition-colors",
        BOARD_FOCUS_INSET,
      )}
    >
      <span aria-hidden="true" className="absolute inset-x-0 top-0 flex h-1">
        {[game.away, game.home].map((team, index) => (
          <span
            key={index}
            style={{ backgroundColor: isOver ? BOARD_NEUTRAL : teamPaint(game.league, team).slab }}
            className="flex-1"
          />
        ))}
      </span>
      <span className="flex w-full flex-wrap items-center justify-between gap-x-2 pb-0.5">
        <span className="flex min-w-0 items-center gap-1.5 text-base leading-tight font-bold uppercase">
          {isGameInProgress(game, nowMs) ? <LiveDot /> : null}
          <span className="min-w-0 wrap-anywhere">{gameStatus(game, options)}</span>
        </span>
        <span className="text-muted-foreground flex items-center gap-1 text-sm tracking-wide uppercase">
          {game.followed ? <Star className="size-3.5 fill-current" aria-hidden="true" /> : null}
          {gameLeagueCode(game)}
        </span>
      </span>
      {game.away && game.home ? (
        <>
          <TeamStrip
            league={game.league}
            team={game.away}
            score={shownScore(game, game.away, hideScores)}
            behind={isBehind(game, "away", hideScores)}
            underline={false}
            names="code"
            logoSize={28}
          />
          <TeamStrip
            league={game.league}
            team={game.home}
            score={shownScore(game, game.home, hideScores)}
            behind={isBehind(game, "home", hideScores)}
            underline={false}
            names="code"
            logoSize={28}
          />
        </>
      ) : (
        <span className="py-1.5 text-lg leading-tight font-bold tracking-wide wrap-anywhere uppercase">
          {game.title}
        </span>
      )}
      {airing ? (
        <span className="text-muted-foreground mt-auto pt-1 text-sm leading-tight tracking-wide wrap-anywhere uppercase">
          {airing}
        </span>
      ) : null}
    </button>
  );
});
