// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useMemo } from "react";
import { Loader2 } from "lucide-react";
import { useSportsSchedule } from "../../api/queries";
import type { FollowedTeamDto } from "../../api/types";
import { followKey, leagueLabel } from "../../components/SportsTeamBadge";
import { followedTeamName } from "../hub/followedTeams";
import { buildFollowedTeamTiles } from "../hubSections";
import { BoardButton, BoardSection } from "../ui/BoardKit";
import type { useFollowToggle } from "../ui/useFollowToggle";
import { TEAM_GRID, TeamTileFrame } from "./TeamTile";

const UPCOMING_DAYS = 7;

export interface OtherTeamsProps {
  baseUrl: string | null;
  tz: string;
  nowMs: number;
  today: string;
  /** Follows that no catalogue team matches, and the ones just unfollowed here. Never empty. */
  follows: readonly FollowedTeamDto[];
  toggles: Pick<ReturnType<typeof useFollowToggle>, "isFollowing" | "isPending" | "toggle">;
  /** Called before a team is unfollowed, to keep its tile in `follows`. */
  onUnfollow: (follow: FollowedTeamDto) => void;
}

/** Followed teams without a page, such as college teams. Their names come from this week's games. */
export function OtherTeams({
  baseUrl,
  tz,
  nowMs,
  today,
  follows,
  toggles,
  onUnfollow,
}: OtherTeamsProps) {
  const weekQuery = useSportsSchedule(baseUrl, { from: today, days: UPCOMING_DAYS, tz });
  const tiles = useMemo(
    () =>
      buildFollowedTeamTiles({
        games: weekQuery.data?.games ?? [],
        followedTeams: follows,
        nowMs,
      }),
    [follows, nowMs, weekQuery.data?.games],
  );

  return (
    <BoardSection title="Other teams you follow">
      <ul className={TEAM_GRID}>
        {tiles.map((tile) => {
          const { follow, team } = tile;
          const name = team?.name || followedTeamName(tile);
          const isFollowed = toggles.isFollowing(follow);
          const isPending = toggles.isPending(follow);
          // Without a game this week only the id tells such teams apart.
          const id = !team && /^\d+$/.test(follow.teamKey) ? `ID ${follow.teamKey}` : null;
          return (
            <li key={followKey(follow)} className="min-w-0">
              <TeamTileFrame
                league={follow.league}
                team={team ?? { name, abbr: "" }}
                detail={[leagueLabel(follow.league), id].filter(Boolean).join(" · ")}
              >
                <BoardButton
                  aria-label={[isFollowed ? "Unfollow" : "Follow", name, id]
                    .filter(Boolean)
                    .join(" ")}
                  aria-busy={isPending}
                  onClick={() => {
                    if (isFollowed) {
                      onUnfollow(follow);
                    }
                    toggles.toggle(follow);
                  }}
                  className="focus-visible:-outline-offset-3"
                >
                  {isPending ? (
                    <Loader2
                      className="animate-spin motion-reduce:animate-none"
                      aria-hidden="true"
                    />
                  ) : null}
                  {isFollowed ? "Unfollow" : "Follow"}
                </BoardButton>
              </TeamTileFrame>
            </li>
          );
        })}
      </ul>
    </BoardSection>
  );
}
