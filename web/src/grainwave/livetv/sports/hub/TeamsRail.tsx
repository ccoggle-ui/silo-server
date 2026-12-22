// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useState } from "react";
import { Link } from "react-router";
import { Star } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { ScheduleGameDto, SportsTeamDto } from "../../api/types";
import type { FollowedTeamTile } from "../hubSections";
import { BOARD_FOCUS_INSET } from "../ui/boardClasses";
import { BoardButton, BoardSection, LiveDot } from "../ui/BoardKit";
import {
  airingLabel,
  describeGame,
  gameLeagueCode,
  gameStatus,
  matchupTitle,
  shownScore,
  teamCode,
  type GameTextOptions,
} from "../ui/gameText";
import { fitWord } from "../ui/fitWord";
import { TeamLogo, TeamLogoSlab } from "../ui/TeamParts";
import { followedSide, followedTeamName, teamPagePath } from "./followedTeams";

/** Text options without the score setting, which can differ from game to game. */
export type HubTextOptions = Omit<GameTextOptions, "hideScores">;

interface HubGameProps {
  textOptions: HubTextOptions;
  hidesScores: (game: ScheduleGameDto) => boolean;
  onOpenGame: (game: ScheduleGameDto) => void;
}

/** The logo block goes above the text when both would not fit next to each other. */
const TILE =
  "bg-card flex h-full min-h-24 w-full items-stretch text-start transition-colors @max-[17rem]/board:flex-col";
const TILE_TEXT = "min-w-0 self-center @max-[17rem]/board:self-stretch @max-[17rem]/board:px-3";
const TILE_ACTION = cn("hover:bg-accent", BOARD_FOCUS_INSET);

export interface YourTeamsProps extends HubGameProps {
  tiles: FollowedTeamTile[];
  catalogue: readonly SportsTeamDto[];
  status: "loading" | "error" | "ready";
  /** True while the coming days' games load, when a team without a game may still have one. */
  isLoadingGames: boolean;
  /** The team browser's route; without it the empty tile calls `onManageTeams`. */
  teamsPath: string | null;
  onManageTeams: () => void;
}

/** A tile per followed team: a column in the wide layout, a sideways row otherwise. */
export function YourTeams({
  tiles,
  catalogue,
  status,
  teamsPath,
  onManageTeams,
  ...actions
}: YourTeamsProps) {
  return (
    <BoardSection title="Your teams">
      {status === "loading" ? (
        <Skeleton className="h-24 w-full rounded-none" />
      ) : status === "error" ? (
        <p className="text-muted-foreground bg-card px-3 py-4 text-base">
          Your teams could not be loaded.
        </p>
      ) : tiles.length === 0 ? (
        <FollowTeamsTile teamsPath={teamsPath} onManageTeams={onManageTeams} />
      ) : (
        <ul className="relative flex gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] @4xl/board:flex-col @4xl/board:overflow-visible">
          {tiles.map((tile) => (
            <li
              key={tile.key}
              className="max-w-[min(20rem,100cqi)] min-w-[min(16rem,85cqi)] shrink-0 @4xl/board:w-full @4xl/board:max-w-none @4xl/board:min-w-0 @4xl/board:shrink"
            >
              <TeamTile tile={tile} pagePath={teamPagePath(tile, catalogue)} {...actions} />
            </li>
          ))}
        </ul>
      )}
    </BoardSection>
  );
}

function FollowTeamsTile({
  teamsPath,
  onManageTeams,
}: Pick<YourTeamsProps, "teamsPath" | "onManageTeams">) {
  const content = (
    <>
      <span className="bg-secondary flex shrink-0 items-center py-2 ps-4 pe-7 [clip-path:var(--board-slant-end)]">
        <Star className="size-7" aria-hidden="true" />
      </span>
      <span className={cn(TILE_TEXT, "px-3 py-2")}>
        <span className="block text-xl leading-tight font-bold tracking-wide uppercase">
          Follow teams
        </span>
        <span className="text-muted-foreground block text-base leading-snug">
          Their scores and channels show up here.
        </span>
      </span>
    </>
  );
  return teamsPath ? (
    <Link to={teamsPath} className={cn(TILE, TILE_ACTION)}>
      {content}
    </Link>
  ) : (
    <button type="button" onClick={onManageTeams} className={cn(TILE, TILE_ACTION)}>
      {content}
    </button>
  );
}

function TeamTile({
  tile,
  pagePath,
  isLoadingGames,
  textOptions,
  hidesScores,
  onOpenGame,
}: HubGameProps & {
  tile: FollowedTeamTile;
  pagePath: string | null;
  isLoadingGames: boolean;
}) {
  const { game } = tile;
  const name = followedTeamName(tile);
  const side = followedSide(tile);
  const options = { ...textOptions, hideScores: !game || hidesScores(game) };
  const ownScore = game && side ? shownScore(game, side.own, options.hideScores) : null;
  const opponentScore = game && side ? shownScore(game, side.opponent, options.hideScores) : null;

  const content = (
    <>
      <TeamLogoSlab league={tile.follow.league} team={tile.team ?? { name, abbr: "" }} />
      <span className={cn(TILE_TEXT, "flex-1 py-2 ps-2 pe-3")}>
        <span
          style={fitWord(name)}
          className="board-fit block leading-tight font-bold tracking-wide wrap-anywhere uppercase [--fit-room:calc(100cqi-1.5rem)]"
        >
          {name}
        </span>
        <span className="text-muted-foreground block text-lg leading-tight wrap-anywhere">
          {!game ? (
            isLoadingGames ? (
              "Loading games"
            ) : (
              "No game this week"
            )
          ) : !side ? (
            game.title
          ) : ownScore !== null && opponentScore !== null ? (
            <>
              <span className="text-foreground font-bold">{ownScore}</span>
              {` · ${teamCode(side.opponent)} ${opponentScore}`}
            </>
          ) : (
            `${side.isHome ? "vs" : "at"} ${teamCode(side.opponent)}`
          )}
        </span>
        {game ? (
          <span className="flex items-center gap-1.5 text-base leading-snug">
            {tile.isLive ? <LiveDot /> : null}
            <span className="min-w-0 wrap-anywhere">{gameStatus(game, options)}</span>
          </span>
        ) : null}
      </span>
    </>
  );

  const label = game ? `${name}, ${describeGame(game, options)}` : undefined;
  if (pagePath) {
    return (
      <Link to={pagePath} aria-label={label} className={cn(TILE, TILE_ACTION)}>
        {content}
      </Link>
    );
  }
  return game ? (
    <button
      type="button"
      aria-label={label}
      onClick={() => onOpenGame(game)}
      className={cn(TILE, TILE_ACTION)}
    >
      {content}
    </button>
  ) : (
    <div className={TILE}>{content}</div>
  );
}

const UP_NEXT_FOLDED = 4;

/** The followed teams' coming games, the first few until the viewer asks for the rest. */
export function UpNext({
  games,
  textOptions,
  hidesScores,
  onOpenGame,
}: HubGameProps & { games: ScheduleGameDto[] }) {
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? games : games.slice(0, UP_NEXT_FOLDED);

  return (
    <BoardSection title="Up next">
      <ul className="space-y-1">
        {shown.map((game) => {
          const options = { ...textOptions, hideScores: hidesScores(game) };
          return (
            <li key={game.id}>
              <button
                type="button"
                onClick={() => onOpenGame(game)}
                aria-label={[describeGame(game, options), airingLabel(game, true)]
                  .filter(Boolean)
                  .join(", ")}
                className={cn(
                  "bg-card flex min-h-14 w-full items-center gap-2 px-3 py-2 text-start transition-colors @max-[17rem]/board:flex-wrap",
                  TILE_ACTION,
                )}
              >
                {[game.away, game.home].map((team, index) =>
                  team ? <TeamLogo key={index} team={team} size={24} /> : null,
                )}
                <span className="min-w-0 flex-1 ps-1 @max-[17rem]/board:basis-full @max-[17rem]/board:ps-0">
                  <span className="block text-base leading-tight font-bold tracking-wide wrap-anywhere uppercase">
                    {matchupTitle(game, true)}
                  </span>
                  <span className="text-muted-foreground block text-sm leading-snug wrap-anywhere">
                    {`${gameStatus(game, options)} · ${airingLabel(game) ?? gameLeagueCode(game)}`}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {games.length > UP_NEXT_FOLDED ? (
        <BoardButton
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
          className="w-full"
        >
          {showAll ? "Show fewer" : `Show all ${games.length}`}
        </BoardButton>
      ) : null}
    </BoardSection>
  );
}
