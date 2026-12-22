// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScheduleGameDto, SportsLiveGameDto } from "../api/types";
import type { SportsTeam } from "../components/SportsTeamBadge";

interface SportsSnapshot {
  data: { now: string } | undefined;
  dataUpdatedAt: number;
}

const TERMINAL_STATES: ReadonlySet<string> = new Set(["post", "canceled", "postponed"]);

/** False when a cached live response is older than the schedule it would be merged into. */
export function isLiveFeedCurrent(live: SportsSnapshot, schedule: SportsSnapshot): boolean {
  if (!live.data || !schedule.data) {
    return false;
  }
  const liveMs = Date.parse(live.data.now);
  const scheduleMs = Date.parse(schedule.data.now);
  return Number.isFinite(liveMs) && Number.isFinite(scheduleMs)
    ? liveMs >= scheduleMs
    : live.dataUpdatedAt >= schedule.dataUpdatedAt;
}

export function mergeLiveUpdate(game: ScheduleGameDto, live: SportsLiveGameDto): ScheduleGameDto {
  // A finished game never restarts, so an update that says otherwise is out of date.
  if (TERMINAL_STATES.has(game.state) && !TERMINAL_STATES.has(live.state)) {
    return game;
  }
  const mergeTeam = (
    team: SportsTeam | undefined,
    score: number | string | undefined,
    winner: boolean | undefined,
  ) => (team ? { ...team, score: score ?? team.score, winner: winner ?? team.winner } : team);
  return {
    ...game,
    state: live.state,
    // A detail from the previous state ("7:00 PM") would be wrong for the new one.
    detail: live.detail ?? (live.state === game.state ? game.detail : undefined),
    away: mergeTeam(game.away, live.awayScore, live.awayWinner),
    home: mergeTeam(game.home, live.homeScore, live.homeWinner),
  };
}
