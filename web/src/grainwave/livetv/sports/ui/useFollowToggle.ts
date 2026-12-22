// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMemo, useState } from "react";
import type { FollowedTeamDto, SportsTeamDto } from "../../api/types";
import {
  findTeamFollow,
  followKey,
  showErrorToast,
  useTeamFollows,
  type SportsTeam,
} from "../../components/SportsTeamBadge";

/** A catalogue team in the shape the follow helpers read. */
export function catalogueSide(team: SportsTeamDto): SportsTeam {
  return { ...team, espnId: team.id };
}

/**
 * The follows plus the ones unfollowed from a list on this screen. The list keeps their rows, so that
 * the pressed button keeps focus and can undo the change. Call `keep` when unfollowing.
 */
export function useKeptFollows(follows: readonly FollowedTeamDto[]) {
  const [kept, setKept] = useState<readonly FollowedTeamDto[]>([]);
  const listed = useMemo(() => {
    const keys = new Set(follows.map(followKey));
    return [...follows, ...kept.filter((follow) => !keys.has(followKey(follow)))].sort((a, b) =>
      followKey(a).localeCompare(followKey(b)),
    );
  }, [follows, kept]);
  const keep = (follow: FollowedTeamDto) =>
    setKept((entries) =>
      entries.some((entry) => followKey(entry) === followKey(follow))
        ? entries
        : [...entries, follow],
    );
  return { listed, keep };
}

/** `useTeamFollows` with toggles that wait for the follows to load, and props for `FollowButton`. */
export function useFollowToggle(baseUrl: string | null) {
  const { follows, isLoading, isError, pendingKey, followFor, toggleFollow } =
    useTeamFollows(baseUrl);

  // Until the follows load, a toggle could remove a team that the button shows as new.
  const toggle = (follow: FollowedTeamDto, onDone?: () => void) => {
    if (isError) {
      showErrorToast("Your teams could not be loaded. Try again in a moment.");
    } else if (!isLoading) {
      toggleFollow(follow, onDone);
    }
  };
  const isPending = (follow: FollowedTeamDto) => pendingKey === followKey(follow);

  return {
    follows,
    isLoading,
    isError,
    isPending,
    isFollowing: (follow: FollowedTeamDto) =>
      follows.some((entry) => followKey(entry) === followKey(follow)),
    followFor,
    toggle,
    buttonProps: (league: string, team: SportsTeam) => {
      const follow = followFor(league, team);
      return {
        teamName: team.name,
        isFollowed: findTeamFollow(follows, league, team) !== undefined,
        isPending: isPending(follow),
        onToggle: () => toggle(follow),
      };
    },
  };
}
