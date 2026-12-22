// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { Loader2, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ScheduleGameDto } from "../../api/types";
import { BOARD_FOCUS_INSET } from "../ui/boardClasses";
import { BoardButton, BoardSection, LiveDot } from "../ui/BoardKit";
import {
  airingLabel,
  describeGame,
  gameLeagueCode,
  gameStatus,
  isBehind,
  matchupTitle,
  shownScore,
  type GameTextOptions,
} from "../ui/gameText";
import { TeamStrip } from "../ui/TeamParts";
import type { HubTextOptions } from "./TeamsRail";

export interface AlsoLiveProps {
  games: ScheduleGameDto[];
  textOptions: HubTextOptions;
  hidesScores: (game: ScheduleGameDto) => boolean;
  onOpenGame: (game: ScheduleGameDto) => void;
  onWatch: (game: ScheduleGameDto) => void;
  /** The game whose channel is being looked up. */
  tuningGameId: string | null;
}

/** The other games in progress, one strip each. */
export function AlsoLive({
  games,
  textOptions,
  hidesScores,
  onOpenGame,
  onWatch,
  tuningGameId,
}: AlsoLiveProps) {
  return (
    <BoardSection title="Also live" live>
      <ul className="space-y-2">
        {games.map((game) => (
          <li
            key={game.id}
            className="bg-card flex flex-col @[18rem]/main:flex-row @[18rem]/main:items-stretch"
          >
            <LiveStrip
              game={game}
              options={{ ...textOptions, hideScores: hidesScores(game) }}
              onOpen={() => onOpenGame(game)}
            />
            {game.channelCount > 0 ? (
              <BoardButton
                aria-label={`Watch ${matchupTitle(game)}`}
                aria-busy={tuningGameId === game.id}
                onClick={() => onWatch(game)}
                className="@[18rem]/main:h-auto @[18rem]/main:flex-col @[18rem]/main:gap-1 @3xl/main:w-28 @3xl/main:flex-row @3xl/main:gap-2"
              >
                {tuningGameId === game.id ? (
                  <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <Play className="fill-current" aria-hidden="true" />
                )}
                Watch
              </BoardButton>
            ) : null}
          </li>
        ))}
      </ul>
    </BoardSection>
  );
}

function LiveStrip({
  game,
  options,
  onOpen,
}: {
  game: ScheduleGameDto;
  options: GameTextOptions;
  onOpen: () => void;
}) {
  const airing = airingLabel(game);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={[describeGame(game, options), airingLabel(game, true)].filter(Boolean).join(", ")}
      className={cn(
        "hover:bg-accent grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] text-start transition-colors",
        "@3xl/main:min-h-16 @3xl/main:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1fr)_10rem] @3xl/main:gap-x-4",
        // Keeps the columns in line with the rows that have a Watch button.
        game.channelCount <= 0 && "@3xl/main:me-28",
        BOARD_FOCUS_INSET,
      )}
    >
      <span className="bg-secondary flex items-center py-1.5 ps-3 pe-6 text-base leading-tight font-bold tracking-wider uppercase [clip-path:var(--board-slant-end)] @max-[15rem]/main:col-span-2 @max-[15rem]/main:justify-self-start">
        {gameLeagueCode(game)}
      </span>
      <span className="flex min-w-0 items-center gap-2 px-3 py-1.5 @max-[15rem]/main:col-span-2 @3xl/main:order-last @3xl/main:px-0">
        <LiveDot />
        <span className="min-w-0 leading-tight wrap-anywhere">
          <span className="block text-lg leading-tight font-bold uppercase">
            {gameStatus(game, options)}
          </span>
          {airing ? (
            <span className="text-muted-foreground block text-sm leading-tight uppercase">
              {airing}
            </span>
          ) : null}
        </span>
      </span>
      {game.away && game.home ? (
        ([game.away, game.home] as const).map((team, index) => (
          <TeamStrip
            key={index}
            league={game.league}
            team={team}
            score={shownScore(game, team, options.hideScores)}
            behind={isBehind(game, index === 0 ? "away" : "home", options.hideScores)}
            className="col-span-2 mx-3 last:mb-2.5 @max-[15rem]/main:mx-2 @3xl/main:col-span-1 @3xl/main:mx-0 @3xl/main:last:mb-0"
          />
        ))
      ) : (
        <span className="col-span-2 self-center px-3 pt-1 pb-3 text-lg leading-tight font-bold tracking-wide wrap-anywhere uppercase @3xl/main:px-0 @3xl/main:py-2">
          {game.title}
        </span>
      )}
    </button>
  );
}
