// SPDX-License-Identifier: AGPL-3.0-or-later
import type {
  FollowedTeamDto,
  ScheduleGameDto,
  ScheduleTeamDto,
  SportsTeamDto,
} from "../api/types";
import { findTeamFollow } from "../components/SportsTeamBadge";
import { normalizeGameState } from "./spoiler";

export const DEFAULT_LEAGUE_PRIORITY: readonly string[] = [
  "nfl",
  "nba",
  "college-football",
  "mens-college-basketball",
];

export type FeaturedReason = "live_followed" | "live" | "next_followed" | "next";

export interface FeaturedGame {
  game: ScheduleGameDto;
  reason: FeaturedReason;
}

export interface FollowedTeamTile {
  key: string;
  follow: FollowedTeamDto;
  team: SportsTeamDto | null;
  game: ScheduleGameDto | null;
  isLive: boolean;
}

export interface SportsHubSections {
  featured: FeaturedGame | null;
  yourTeams: FollowedTeamTile[];
  upNext: ScheduleGameDto[];
  alsoLive: ScheduleGameDto[];
  today: ScheduleGameDto[];
}

export interface BuildHubSectionsInput {
  games: readonly ScheduleGameDto[];
  followedTeams: readonly FollowedTeamDto[];
  nowMs: number;
  today: string;
  teams?: readonly SportsTeamDto[];
  priority?: readonly string[];
}

function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Position of `league` in `priority`; every league outside the list ties after it. */
export function leaguePriorityRank(
  league: string,
  priority: readonly string[] = DEFAULT_LEAGUE_PRIORITY,
): number {
  const id = league.trim().toLowerCase();
  const index = priority.findIndex((entry) => entry.toLowerCase() === id);
  return index >= 0 ? index : priority.length;
}

/** Epoch milliseconds of a schedule timestamp, or `Number.MAX_SAFE_INTEGER` when unreadable. */
export function scheduleStartMs(game: ScheduleGameDto): number {
  const ms = Date.parse(game.startUtc);
  return Number.isFinite(ms) ? ms : Number.MAX_SAFE_INTEGER;
}

/** True when `game` carries an `endUtc` at or before `nowMs`. */
export function hasGameEnded(game: ScheduleGameDto, nowMs: number): boolean {
  if (!game.endUtc) {
    return false;
  }
  const endMs = Date.parse(game.endUtc);
  return Number.isFinite(endMs) && endMs <= nowMs;
}

/**
 * True when `game` is being played at `nowMs`: ESPN reports it in progress, or an untracked game
 * (`unknown`) has reached its start and is on air. `pre` and `post` games stay excluded even when
 * `onNow` (pre-game shows and replays).
 */
export function isGameInProgress(game: ScheduleGameDto, nowMs: number): boolean {
  switch (normalizeGameState(game.state)) {
    case "in":
      return true;
    case "unknown":
      return game.onNow && scheduleStartMs(game) <= nowMs;
    default:
      return false;
  }
}

/**
 * True when `game` has not been played yet. `pre` and `delayed` games stop counting once `endUtc`
 * has passed; an untracked game (`unknown`) is upcoming until its start time.
 */
export function isGameUpcoming(game: ScheduleGameDto, nowMs: number): boolean {
  switch (normalizeGameState(game.state)) {
    case "pre":
    case "delayed":
      return !hasGameEnded(game, nowMs);
    case "unknown":
      return scheduleStartMs(game) > nowMs;
    default:
      return false;
  }
}

function isGameCalledOff(game: ScheduleGameDto): boolean {
  const state = normalizeGameState(game.state);
  return state === "postponed" || state === "canceled";
}

export function isGameFollowed(
  game: ScheduleGameDto,
  follows: readonly FollowedTeamDto[],
): boolean {
  if (follows.length === 0) {
    return false;
  }
  return (
    findTeamFollow(follows, game.league, game.away) !== undefined ||
    findTeamFollow(follows, game.league, game.home) !== undefined
  );
}

export function findCatalogueTeamFollow(
  follows: readonly FollowedTeamDto[],
  team: SportsTeamDto,
): FollowedTeamDto | undefined {
  return findTeamFollow(follows, team.league, {
    espnId: team.id,
    name: team.name,
    abbr: team.abbr,
  });
}

function liveOrder(
  priority: readonly string[],
): (a: ScheduleGameDto, b: ScheduleGameDto) => number {
  return (a, b) =>
    leaguePriorityRank(a.league, priority) - leaguePriorityRank(b.league, priority) ||
    scheduleStartMs(a) - scheduleStartMs(b) ||
    compareStrings(a.id, b.id);
}

function startOrder(
  priority: readonly string[],
): (a: ScheduleGameDto, b: ScheduleGameDto) => number {
  return (a, b) =>
    scheduleStartMs(a) - scheduleStartMs(b) ||
    leaguePriorityRank(a.league, priority) - leaguePriorityRank(b.league, priority) ||
    compareStrings(a.id, b.id);
}

const FINISHED_OR_CALLED_OFF = new Set(["post", "postponed", "canceled"]);

/**
 * Display order of one calendar day at `nowMs`: live games, then upcoming games, then finished or
 * called-off games, each by start time.
 */
export function sportsDayOrder(nowMs: number): (a: ScheduleGameDto, b: ScheduleGameDto) => number {
  const bucket = (game: ScheduleGameDto): number => {
    if (isGameInProgress(game, nowMs)) {
      return 0;
    }
    if (FINISHED_OR_CALLED_OFF.has(normalizeGameState(game.state)) || hasGameEnded(game, nowMs)) {
      return 2;
    }
    return 1;
  };
  return (a, b) => bucket(a) - bucket(b) || scheduleStartMs(a) - scheduleStartMs(b);
}

/** Live and upcoming games of `games`, live first and then by start time. */
export function liveAndUpcomingGames(
  games: readonly ScheduleGameDto[],
  nowMs: number,
  priority: readonly string[] = DEFAULT_LEAGUE_PRIORITY,
): ScheduleGameDto[] {
  const byStart = startOrder(priority);
  return games
    .filter((game) => isGameInProgress(game, nowMs) || isGameUpcoming(game, nowMs))
    .sort((a, b) => {
      const liveDiff = Number(isGameInProgress(b, nowMs)) - Number(isGameInProgress(a, nowMs));
      return liveDiff || byStart(a, b);
    });
}

/** Local calendar day (`yyyy-MM-dd`) of `nowMs` in `timeZone`. */
export function localDayOf(nowMs: number, timeZone: string): string {
  const tz = timeZone.trim();
  const format = (zone?: string) => {
    const parts = new Intl.DateTimeFormat("en-US", {
      ...(zone ? { timeZone: zone } : {}),
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(nowMs);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((entry) => entry.type === type)?.value ?? "";
    return `${part("year")}-${part("month")}-${part("day")}`;
  };
  try {
    return format(tz || undefined);
  } catch {
    return format("UTC");
  }
}

/**
 * Picks the hub's featured game: live followed, else any live, else next followed, else next.
 * Neither ordering looks at scores so the pick holds while scores are hidden.
 */
export function selectFeaturedGame(
  games: readonly ScheduleGameDto[],
  nowMs: number,
  priority: readonly string[] = DEFAULT_LEAGUE_PRIORITY,
): FeaturedGame | null {
  const live = games.filter((game) => isGameInProgress(game, nowMs)).sort(liveOrder(priority));
  const next = games.filter((game) => isGameUpcoming(game, nowMs)).sort(startOrder(priority));

  const liveFollowed = live.find((game) => game.followed);
  if (liveFollowed) {
    return { game: liveFollowed, reason: "live_followed" };
  }
  if (live[0]) {
    return { game: live[0], reason: "live" };
  }
  const nextFollowed = next.find((game) => game.followed);
  if (nextFollowed) {
    return { game: nextFollowed, reason: "next_followed" };
  }
  return next[0] ? { game: next[0], reason: "next" } : null;
}

function toSportsTeam(team: ScheduleTeamDto, follow: FollowedTeamDto): SportsTeamDto {
  const espnId = team.espnId?.trim();
  return {
    id: espnId ? espnId : follow.teamKey,
    league: follow.league,
    name: team.name,
    shortName: team.shortName ?? "",
    abbr: team.abbr,
    location: "",
    logo: team.logo,
    logoLarge: team.logoLarge,
    logoDark: team.logoDark,
    color: team.color,
    altColor: team.altColor,
    followed: true,
    channelCount: 0,
  };
}

export interface BuildFollowedTeamTilesInput {
  games: readonly ScheduleGameDto[];
  followedTeams: readonly FollowedTeamDto[];
  nowMs: number;
  teams?: readonly SportsTeamDto[];
  priority?: readonly string[];
}

export function buildFollowedTeamTiles({
  games,
  followedTeams,
  nowMs,
  teams = [],
  priority = DEFAULT_LEAGUE_PRIORITY,
}: BuildFollowedTeamTilesInput): FollowedTeamTile[] {
  const seen = new Set<string>();
  const tiles: FollowedTeamTile[] = [];

  for (const follow of followedTeams) {
    const own = [follow];
    const ownGames = games.filter((game) => isGameFollowed(game, own));
    const nextGame = liveAndUpcomingGames(ownGames, nowMs, priority)[0] ?? null;

    let resolvedTeam =
      teams.find((team) => findCatalogueTeamFollow(own, team) !== undefined) ?? null;
    if (!resolvedTeam) {
      for (const game of ownGames) {
        const match = [game.away, game.home].find(
          (side): side is ScheduleTeamDto =>
            side !== undefined && findTeamFollow(own, game.league, side) !== undefined,
        );
        if (match) {
          resolvedTeam = toSportsTeam(match, follow);
          break;
        }
      }
    }

    const key = `team:${follow.league}:${follow.teamKey}`;
    // The same team can be followed twice, once by id and once by name.
    const dedupeKey = resolvedTeam ? `${follow.league.toLowerCase()}:${resolvedTeam.id}` : key;
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);

    tiles.push({
      key,
      follow,
      team: resolvedTeam,
      game: nextGame,
      isLive: nextGame !== null && isGameInProgress(nextGame, nowMs),
    });
  }

  return tiles.sort(
    (a, b) =>
      Number(b.isLive) - Number(a.isLive) ||
      Number(a.game === null) - Number(b.game === null) ||
      (a.game ? scheduleStartMs(a.game) : Number.MAX_SAFE_INTEGER) -
        (b.game ? scheduleStartMs(b.game) : Number.MAX_SAFE_INTEGER) ||
      leaguePriorityRank(a.follow.league, priority) -
        leaguePriorityRank(b.follow.league, priority) ||
      compareStrings(a.team?.name ?? "", b.team?.name ?? "") ||
      compareStrings(a.key, b.key),
  );
}

/**
 * Sorts games into the hub's sections. A game appears in at most one of `featured`, `upNext`,
 * `alsoLive`, and `today`. `yourTeams` holds team tiles so a tile may point at a game shown above.
 */
export function buildHubSections({
  games,
  followedTeams,
  nowMs,
  today,
  teams = [],
  priority = DEFAULT_LEAGUE_PRIORITY,
}: BuildHubSectionsInput): SportsHubSections {
  const featured = selectFeaturedGame(games, nowMs, priority);
  const byStart = startOrder(priority);
  const byLive = liveOrder(priority);
  const byDay = sportsDayOrder(nowMs);
  const shown = new Set<string>();
  if (featured) {
    shown.add(featured.game.id);
  }

  const upNext = games
    .filter((game) => game.followed && isGameUpcoming(game, nowMs) && !shown.has(game.id))
    .sort(byStart);
  for (const game of upNext) {
    shown.add(game.id);
  }

  const alsoLive = games
    .filter((game) => isGameInProgress(game, nowMs) && !shown.has(game.id))
    .sort(byLive);
  for (const game of alsoLive) {
    shown.add(game.id);
  }

  const todayGames = games
    .filter((game) => game.day === today && !shown.has(game.id) && !isGameCalledOff(game))
    .sort((a, b) => byDay(a, b) || byStart(a, b));

  return {
    featured,
    yourTeams: buildFollowedTeamTiles({ games, followedTeams, nowMs, teams, priority }),
    upNext,
    alsoLive,
    today: todayGames,
  };
}
