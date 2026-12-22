// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { FollowedTeamDto, ScheduleGameDto, SportsTeamDto } from "../api/types";
import {
  buildFollowedTeamTiles,
  buildHubSections,
  leaguePriorityRank,
  liveAndUpcomingGames,
  selectFeaturedGame,
  sportsDayOrder,
} from "../sports/hubSections";

const NOW = Date.parse("2026-12-21T20:00:00Z");
const TODAY = "2026-12-21";

function makeGame(overrides: Partial<ScheduleGameDto> & { id: string }): ScheduleGameDto {
  return {
    aliases: [],
    sport: "hockey",
    league: "nhl",
    leagueName: "NHL",
    kind: "matchup",
    title: overrides.id,
    day: TODAY,
    startUtc: "2026-12-21T22:00:00Z",
    state: "pre",
    followed: false,
    channelCount: 1,
    onNow: false,
    availability: "available",
    ...overrides,
  };
}

describe("selectFeaturedGame", () => {
  it("prefers live followed over any live, then next followed, then next", () => {
    const liveNfl = makeGame({
      id: "live-nfl",
      league: "nfl",
      state: "in",
      startUtc: "2026-12-21T19:00:00Z",
    });
    const liveFollowedNhl = makeGame({
      id: "live-followed-nhl",
      league: "nhl",
      state: "in",
      followed: true,
      startUtc: "2026-12-21T19:30:00Z",
    });
    const nextFollowed = makeGame({
      id: "next-followed",
      league: "nhl",
      state: "pre",
      followed: true,
      startUtc: "2026-12-21T23:00:00Z",
    });
    const nextSoon = makeGame({
      id: "next-soon",
      league: "nfl",
      state: "pre",
      startUtc: "2026-12-21T21:00:00Z",
    });

    expect(selectFeaturedGame([liveNfl, liveFollowedNhl, nextFollowed, nextSoon], NOW)).toEqual({
      game: liveFollowedNhl,
      reason: "live_followed",
    });

    expect(selectFeaturedGame([liveNfl, nextFollowed, nextSoon], NOW)).toEqual({
      game: liveNfl,
      reason: "live",
    });

    expect(selectFeaturedGame([nextFollowed, nextSoon], NOW)).toEqual({
      game: nextFollowed,
      reason: "next_followed",
    });

    expect(selectFeaturedGame([nextSoon], NOW)).toEqual({
      game: nextSoon,
      reason: "next",
    });
  });

  it("ranks live games by league priority, then start time, then id", () => {
    const nhl = makeGame({
      id: "a",
      league: "nhl",
      state: "in",
      startUtc: "2026-12-21T18:00:00Z",
    });
    const nbaLater = makeGame({
      id: "b",
      league: "nba",
      state: "in",
      startUtc: "2026-12-21T19:30:00Z",
    });
    const nbaEarlier = makeGame({
      id: "c",
      league: "nba",
      state: "in",
      startUtc: "2026-12-21T19:00:00Z",
    });
    const nfl = makeGame({
      id: "d",
      league: "nfl",
      state: "in",
      startUtc: "2026-12-21T19:45:00Z",
    });

    expect(selectFeaturedGame([nhl, nbaLater, nbaEarlier, nfl], NOW)?.game.id).toBe("d");
    expect(selectFeaturedGame([nhl, nbaLater, nbaEarlier], NOW)?.game.id).toBe("c");
  });

  it("returns null when only finished, called-off, or expired pre games exist", () => {
    const finalGame = makeGame({ id: "post", state: "post", onNow: true });
    const expiredPre = makeGame({
      id: "expired",
      state: "pre",
      startUtc: "2026-12-21T15:00:00Z",
      endUtc: "2026-12-21T19:00:00Z",
    });
    const canceled = makeGame({ id: "canceled", state: "canceled" });

    expect(selectFeaturedGame([finalGame, expiredPre, canceled], NOW)).toBeNull();
  });

  it("treats untracked unknown games as live when started and on air", () => {
    const untrackedLive = makeGame({
      id: "u1",
      state: "unknown",
      onNow: true,
      startUtc: "2026-12-21T19:30:00Z",
    });
    expect(selectFeaturedGame([untrackedLive], NOW)).toEqual({
      game: untrackedLive,
      reason: "live",
    });
  });
});

describe("buildHubSections", () => {
  it("deduplicates games across featured, upNext, alsoLive, and today while preserving yourTeams", () => {
    const penguinsTeam: SportsTeamDto = {
      id: "16",
      league: "nhl",
      name: "Pittsburgh Penguins",
      shortName: "Penguins",
      abbr: "PIT",
      location: "Pittsburgh",
      followed: true,
      channelCount: 1,
    };
    const chiefsTeam: SportsTeamDto = {
      id: "12",
      league: "nfl",
      name: "Kansas City Chiefs",
      shortName: "Chiefs",
      abbr: "KC",
      location: "Kansas City",
      followed: true,
      channelCount: 2,
    };

    const gLiveFollowed = makeGame({
      id: "g-live-followed",
      league: "nhl",
      state: "in",
      followed: true,
      startUtc: "2026-12-21T19:00:00Z",
      away: { espnId: "16", name: "Pittsburgh Penguins", abbr: "PIT" },
      home: { espnId: "15", name: "Philadelphia Flyers", abbr: "PHI" },
    });
    const gLiveOther = makeGame({
      id: "g-live-other",
      league: "nba",
      state: "in",
      startUtc: "2026-12-21T19:15:00Z",
    });
    const gUpNextFollowed = makeGame({
      id: "g-upnext-followed",
      league: "nfl",
      state: "pre",
      followed: true,
      startUtc: "2026-12-21T23:00:00Z",
      home: { espnId: "12", name: "Kansas City Chiefs", abbr: "KC" },
    });
    const gTodayUpcoming = makeGame({
      id: "g-today-upcoming",
      league: "nba",
      state: "pre",
      startUtc: "2026-12-21T21:30:00Z",
    });
    const gTodayFinal = makeGame({
      id: "g-today-final",
      league: "nhl",
      state: "post",
      startUtc: "2026-12-21T16:00:00Z",
    });
    const gTodayPostponed = makeGame({
      id: "g-today-ppd",
      league: "nhl",
      state: "postponed",
      startUtc: "2026-12-21T21:00:00Z",
    });
    const gTomorrow = makeGame({
      id: "g-tomorrow",
      league: "nba",
      day: "2026-12-22",
      state: "pre",
      startUtc: "2026-12-22T21:00:00Z",
    });

    // Follow Penguins twice (once by ESPN id, once by name) plus Chiefs and an idle team.
    const followedTeams: FollowedTeamDto[] = [
      { league: "nhl", teamKey: "16" },
      { league: "nhl", teamKey: "pittsburgh penguins" },
      { league: "nfl", teamKey: "12" },
      { league: "mlb", teamKey: "23" },
    ];

    const sections = buildHubSections({
      games: [
        gLiveFollowed,
        gLiveOther,
        gUpNextFollowed,
        gTodayUpcoming,
        gTodayFinal,
        gTodayPostponed,
        gTomorrow,
      ],
      followedTeams,
      nowMs: NOW,
      today: TODAY,
      teams: [penguinsTeam, chiefsTeam],
    });

    expect(sections.featured?.game.id).toBe("g-live-followed");
    expect(sections.upNext.map((g) => g.id)).toEqual(["g-upnext-followed"]);
    expect(sections.alsoLive.map((g) => g.id)).toEqual(["g-live-other"]);
    expect(sections.today.map((g) => g.id)).toEqual(["g-today-upcoming", "g-today-final"]);

    // No game id appears twice across featured, upNext, alsoLive, and today.
    const allIds = [
      ...(sections.featured ? [sections.featured.game.id] : []),
      ...sections.upNext.map((g) => g.id),
      ...sections.alsoLive.map((g) => g.id),
      ...sections.today.map((g) => g.id),
    ];
    expect(new Set(allIds).size).toBe(allIds.length);

    // yourTeams deduplicates Penguins, sorts live first, then upcoming, then idle.
    expect(
      sections.yourTeams.map((t) => ({
        id: t.team?.id ?? t.follow.teamKey,
        isLive: t.isLive,
        gameId: t.game?.id ?? null,
      })),
    ).toEqual([
      { id: "16", isLive: true, gameId: "g-live-followed" },
      { id: "12", isLive: false, gameId: "g-upnext-followed" },
      { id: "23", isLive: false, gameId: null },
    ]);
    expect(
      buildFollowedTeamTiles({
        games: [
          gLiveFollowed,
          gLiveOther,
          gUpNextFollowed,
          gTodayUpcoming,
          gTodayFinal,
          gTodayPostponed,
          gTomorrow,
        ],
        followedTeams,
        nowMs: NOW,
        teams: [penguinsTeam, chiefsTeam],
      }),
    ).toEqual(sections.yourTeams);
  });

  it("orders day games live, then upcoming, then finished/ended", () => {
    const live = makeGame({ id: "live", state: "in", startUtc: "2026-12-21T19:00:00Z" });
    const upcoming = makeGame({ id: "pre", state: "pre", startUtc: "2026-12-21T22:00:00Z" });
    const endedPre = makeGame({
      id: "ended",
      state: "pre",
      startUtc: "2026-12-21T15:00:00Z",
      endUtc: "2026-12-21T18:00:00Z",
    });
    const post = makeGame({ id: "post", state: "post", startUtc: "2026-12-21T16:00:00Z" });

    const ordered = [post, upcoming, endedPre, live].sort(sportsDayOrder(NOW));
    expect(ordered.map((g) => g.id)).toEqual(["live", "pre", "ended", "post"]);
    expect(liveAndUpcomingGames([post, upcoming, live], NOW).map((g) => g.id)).toEqual([
      "live",
      "pre",
    ]);
    expect(leaguePriorityRank("nfl")).toBe(0);
    expect(leaguePriorityRank("nhl")).toBeGreaterThan(leaguePriorityRank("nba"));
  });
});
