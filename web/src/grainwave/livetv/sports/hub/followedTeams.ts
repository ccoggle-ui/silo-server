// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScheduleTeamDto, SportsTeamDto } from "../../api/types";
import { findTeamFollow, leagueLabel } from "../../components/SportsTeamBadge";
import type { FollowedTeamTile } from "../hubSections";
import { teamShortName } from "../ui/gameText";

export interface FollowedSide {
  own: ScheduleTeamDto;
  opponent: ScheduleTeamDto;
  isHome: boolean;
}

/** The followed team's side of its game, or null for a game without two teams. */
export function followedSide({ follow, game }: FollowedTeamTile): FollowedSide | null {
  if (!game?.home || !game.away) {
    return null;
  }
  return findTeamFollow([follow], game.league, game.home)
    ? { own: game.home, opponent: game.away, isHome: true }
    : { own: game.away, opponent: game.home, isHome: false };
}

/** A follow stores only a key: a name says who it is, an ESPN id does not. */
export function followedTeamName({ follow, team }: FollowedTeamTile): string {
  if (team) {
    return teamShortName(team);
  }
  return /^\d+$/.test(follow.teamKey)
    ? `${leagueLabel(follow.league)} team`
    : follow.teamKey.replace(/[-_]+/g, " ");
}

/** The address of a tile's team page, or null when the catalogue does not have the team. */
export function teamPagePath(
  { team }: FollowedTeamTile,
  catalogue: readonly SportsTeamDto[],
): string | null {
  const entry = team
    ? catalogue.find(
        (item) => item.id === team.id && item.league.toLowerCase() === team.league.toLowerCase(),
      )
    : undefined;
  return entry
    ? `/tv/sports/teams/${encodeURIComponent(entry.league)}/${encodeURIComponent(entry.id)}`
    : null;
}
