// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScheduleTeamDto, SportsGameState } from "../api/types";

export interface SportsLabels {
  live: string;
  liveHidden: string;
  final: string;
  postponed: string;
  canceled: string;
  delayed: string;
  tbd: string;
}

export const DEFAULT_SPORTS_LABELS: SportsLabels = {
  live: "Live",
  liveHidden: "Live",
  final: "Final",
  postponed: "Postponed",
  canceled: "Canceled",
  delayed: "Delayed",
  tbd: "TBD",
};

export function normalizeGameState(state: string): SportsGameState {
  switch (state.trim().toLowerCase()) {
    case "pre":
      return "pre";
    case "in":
      return "in";
    case "post":
      return "post";
    case "postponed":
      return "postponed";
    case "canceled":
    case "cancelled":
      return "canceled";
    case "delayed":
      return "delayed";
    default:
      return "unknown";
  }
}

export function shouldShowScore(state: string, hideScores: boolean): boolean {
  if (hideScores) {
    return false;
  }
  switch (normalizeGameState(state)) {
    case "in":
    case "post":
    case "delayed":
      return true;
    default:
      return false;
  }
}

export function isScoreHidden(state: string, hideScores: boolean): boolean {
  return hideScores && shouldShowScore(state, false);
}

export function isWinnerEmphasis(
  team: ScheduleTeamDto | null | undefined,
  state: string,
  hideScores: boolean,
): boolean {
  if (hideScores || team?.winner !== true) {
    return false;
  }
  return normalizeGameState(state) === "post";
}

export function visibleScore(
  team: ScheduleTeamDto | null | undefined,
  hideScores: boolean,
): string | null {
  if (hideScores || team?.score === undefined || team.score === null) {
    return null;
  }
  const trimmed = String(team.score).trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function visibleRecord(
  team: ScheduleTeamDto | null | undefined,
  hideScores: boolean,
): string | null {
  if (hideScores) {
    return null;
  }
  const trimmed = team?.record?.trim();
  return trimmed ? trimmed : null;
}

function pendingLabel(
  labels: SportsLabels,
  trimmedTime: string | null,
  trimmedDetail: string | null,
  hideScores: boolean,
): string {
  return trimmedTime ?? (!hideScores ? (trimmedDetail ?? labels.tbd) : labels.tbd);
}

/**
 * Status pill text. With scores hidden, live clocks and final period suffixes
 * (such as OT) are dropped with the score.
 */
export function statusLabel(
  state: string,
  detail: string | null | undefined,
  hideScores: boolean,
  upcomingTimeLabel?: string | null,
  labels: SportsLabels = DEFAULT_SPORTS_LABELS,
): string {
  const trimmedDetail = detail?.trim() || null;
  const trimmedTime = upcomingTimeLabel?.trim() || null;
  switch (normalizeGameState(state)) {
    case "in":
      if (hideScores) {
        return labels.liveHidden;
      }
      if (trimmedDetail && trimmedDetail.toLowerCase() !== labels.live.toLowerCase()) {
        return `${labels.live} - ${trimmedDetail}`;
      }
      return labels.live;
    case "post":
      return hideScores ? labels.final : (trimmedDetail ?? labels.final);
    case "pre":
      return pendingLabel(labels, trimmedTime, trimmedDetail, hideScores);
    case "postponed":
      return labels.postponed;
    case "canceled":
      return labels.canceled;
    case "delayed":
      return hideScores ? labels.delayed : (trimmedDetail ?? labels.delayed);
    default:
      return pendingLabel(labels, trimmedTime, trimmedDetail, hideScores);
  }
}
