// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScheduleGameDto, ScheduleTeamDto } from "../../api/types";
import { hasGameEnded, isGameInProgress } from "../hubSections";
import {
  isScoreHidden,
  isWinnerEmphasis,
  normalizeGameState,
  shouldShowScore,
  statusLabel,
  visibleScore,
} from "../spoiler";
import { compactName, sportsLeagueCode } from "../sportsNames";
import type { BoardTeam } from "./boardPaint";

/** How a game is written for one viewer: when, where, and whether its scores may show. */
export interface GameTextOptions {
  hideScores: boolean;
  nowMs: number;
  tz: string;
  /** Today (`yyyy-MM-dd`). When set, games on another day get their weekday before the time. */
  today?: string;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** "7:00 PM", or "Tue 7:00 PM" with `withDay`. */
export function formatStart(iso: string, tz: string, withDay = false): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return "Time TBD";
  }
  const key = `${tz}|${withDay}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(undefined, {
      timeZone: tz,
      hour: "numeric",
      minute: "2-digit",
      ...(withDay ? { weekday: "short" } : {}),
    });
    formatters.set(key, formatter);
  }
  return formatter.format(ms);
}

/** "Mon, Dec 21, 7:00 PM". */
export function formatDateTime(iso: string, tz: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return "Time TBD";
  }
  const key = `${tz}|date`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(undefined, {
      timeZone: tz,
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    formatters.set(key, formatter);
  }
  return formatter.format(ms);
}

/** The short name for the screen, such as "Patriots". */
export function teamShortName(team: BoardTeam): string {
  return compactName(team) || team.abbr.trim();
}

/** The abbreviation, or the short name when there is none. */
export function teamCode(team: BoardTeam): string {
  return team.abbr.trim() || compactName(team);
}

export function gameLeagueCode(game: ScheduleGameDto): string {
  return sportsLeagueCode(game.league, game.leagueName);
}

/** "Jazz at Nuggets", or the event's own title. */
export function matchupTitle(game: ScheduleGameDto, short = false): string {
  if (!game.away || !game.home) {
    return game.title;
  }
  const name = (team: ScheduleTeamDto) =>
    short ? teamShortName(team) : team.name.trim() || team.abbr;
  return `${name(game.away)} at ${name(game.home)}`;
}

/** The score a team may show in this game, or null when it has none or it is hidden. */
export function shownScore(
  game: ScheduleGameDto,
  team: ScheduleTeamDto | undefined,
  hideScores: boolean,
): string | null {
  return shouldShowScore(game.state, hideScores) ? visibleScore(team, hideScores) : null;
}

/** True for the side that lost or is behind. Never true while scores are hidden. */
export function isBehind(
  game: ScheduleGameDto,
  side: "away" | "home",
  hideScores: boolean,
): boolean {
  const team = game[side];
  const opponent = side === "away" ? game.home : game.away;
  if (isWinnerEmphasis(opponent, game.state, hideScores)) {
    return true;
  }
  if (isWinnerEmphasis(team, game.state, hideScores)) {
    return false;
  }
  const own = shownScore(game, team, hideScores);
  const other = shownScore(game, opponent, hideScores);
  return own !== null && other !== null && Number(own) < Number(other);
}

/** A live game's clock and period, or null when it is not live, has none, or scores are hidden. */
export function liveDetail(game: ScheduleGameDto, hideScores: boolean): string | null {
  if (hideScores || normalizeGameState(game.state) !== "in") {
    return null;
  }
  const detail = game.detail?.trim();
  return detail && detail.toLowerCase() !== "live" ? detail : null;
}

/** Splits "4:12 - 4th" or "Q4 4:12" for drawing; without a clock ("Halftime") it is all period. */
export function splitClock(detail: string): { clock: string | null; period: string | null } {
  const match = /\d{1,2}:\d{2}(?:\.\d+)?|\d{1,2}\.\d+/.exec(detail);
  if (!match) {
    return { clock: null, period: detail.trim() };
  }
  const rest = detail.slice(0, match.index) + detail.slice(match.index + match[0].length);
  const period = rest.replace(/^[\s\-–·,]+|[\s\-–·,]+$/g, "");
  return { clock: match[0], period: period || null };
}

function fullStatus(game: ScheduleGameDto, options: GameTextOptions): string {
  if (normalizeGameState(game.state) === "unknown") {
    if (isGameInProgress(game, options.nowMs)) {
      return "On now";
    }
    if (hasGameEnded(game, options.nowMs)) {
      return "Ended";
    }
  }
  const withDay = options.today !== undefined && game.day !== options.today;
  return statusLabel(
    game.state,
    game.detail,
    options.hideScores,
    formatStart(game.startUtc, options.tz, withDay),
  );
}

/** One short status: the clock or "Live", "On now", "Final", or the start time. */
export function gameStatus(game: ScheduleGameDto, options: GameTextOptions): string {
  return liveDetail(game, options.hideScores) ?? fullStatus(game, options);
}

/** "1 channel", "5 channels". */
export function channelCountLabel(count: number): string {
  return `${count} ${count === 1 ? "channel" : "channels"}`;
}

/** Where a game is on: "ESPN · 5 ch", or "ESPN, 5 channels" when `spoken`. */
export function airingLabel(game: ScheduleGameDto, spoken = false): string | null {
  const count = game.channelCount;
  const channels = count <= 0 ? null : spoken ? channelCountLabel(count) : `${count} ch`;
  return [game.network?.trim(), channels].filter(Boolean).join(spoken ? ", " : " · ") || null;
}

/** What a screen reader says for a game. Scores and the clock are in it only when they may show. */
export function describeGame(game: ScheduleGameDto, options: GameTextOptions): string {
  const away = shownScore(game, game.away, options.hideScores);
  const home = shownScore(game, game.home, options.hideScores);
  const teams =
    game.away && game.home && away !== null && home !== null
      ? `${game.away.name} ${away}, ${game.home.name} ${home}`
      : matchupTitle(game);
  return [
    game.leagueName.trim() || gameLeagueCode(game),
    teams,
    fullStatus(game, options),
    isScoreHidden(game.state, options.hideScores) ? "scores hidden" : null,
  ]
    .filter(Boolean)
    .join(", ");
}

/** True when a reminder makes sense: the game is scheduled, or untracked and not started. */
export function canRemind(game: ScheduleGameDto, nowMs: number): boolean {
  const state = normalizeGameState(game.state);
  return state === "pre" || (state === "unknown" && Date.parse(game.startUtc) > nowMs);
}
