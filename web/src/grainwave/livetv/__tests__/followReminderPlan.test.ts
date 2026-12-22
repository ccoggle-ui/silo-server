// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type {
  FollowedTeamDto,
  ScheduleGameDto,
  SportsGameChannelDto,
  UserReminderDto,
} from "../api/types";
import {
  buildGameReminder,
  buildMovedReminder,
  decideChannelMove,
  FOLLOW_REMINDER_RETRY_MS,
  followReminderScopeKey,
  gameChannelKey,
  HANDLED_GAME_RETENTION_MS,
  handledGamesStorageKey,
  hasTeamChannelsFeature,
  parseHandledGames,
  planFollowReminderCreates,
  planFollowReminderMoves,
  pruneHandledGames,
  shouldSyncFollowReminders,
} from "../reminders/followReminderPlan";

const NOW = Date.parse("2026-12-22T18:00:00Z");

function makeGame(overrides: Partial<ScheduleGameDto> & { id: string }): ScheduleGameDto {
  return {
    aliases: [],
    sport: "hockey",
    league: "nhl",
    leagueName: "NHL",
    kind: "matchup",
    title: `Game ${overrides.id}`,
    day: "2026-12-22",
    startUtc: "2026-12-22T23:00:00Z",
    state: "pre",
    followed: false,
    channelCount: 2,
    confirmedChannelCount: 0,
    onNow: false,
    availability: "available",
    ...overrides,
  };
}

function makeReminder(overrides: Partial<UserReminderDto> & { refId: string }): UserReminderDto {
  return {
    kind: "game",
    channelId: "10",
    startUtc: "2026-12-22T23:00:00Z",
    title: "Penguins at Flyers",
    ...overrides,
  };
}

function makeChannel(
  overrides: Partial<SportsGameChannelDto> & { idx: number; id: string; source: string },
): SportsGameChannelDto {
  return {
    num: 100 + overrides.idx,
    name: `Channel ${overrides.idx}`,
    title: "Broadcast",
    onNow: false,
    ...overrides,
  };
}

describe("planFollowReminderCreates", () => {
  const emptySet = new Set<string>();
  const emptyMap = new Map<string, number>();

  it("picks upcoming followed games via game.followed or followedTeams and skips unfollowed or started games", () => {
    const byFlag = makeGame({ id: "g-flag", followed: true });
    const byFollow = makeGame({
      id: "g-follow",
      away: { espnId: "16", name: "Pittsburgh Penguins", abbr: "PIT" },
    });
    const unfollowed = makeGame({ id: "g-other" });
    const started = makeGame({
      id: "g-started",
      followed: true,
      startUtc: "2026-12-22T18:00:00Z",
    });
    const past = makeGame({
      id: "g-past",
      followed: true,
      startUtc: "2026-12-22T17:00:00Z",
    });
    const badStart = makeGame({ id: "g-bad", followed: true, startUtc: "invalid" });
    const follows: FollowedTeamDto[] = [{ league: "nhl", teamKey: "16" }];

    const plan = planFollowReminderCreates({
      games: [byFlag, byFollow, unfollowed, started, past, badStart],
      followedTeams: follows,
      reminders: [],
      nowMs: NOW,
      handledGameIds: emptySet,
      createRetryAtMs: emptyMap,
    });

    expect(plan.gamesToCreate.map((g) => g.id)).toEqual(["g-flag", "g-follow"]);
    expect(plan.alreadyReminded).toEqual([]);
  });

  it("skips games that already have a game or programme reminder, including via aliases", () => {
    const withGame = makeGame({ id: "g-game", followed: true });
    const withProgramme = makeGame({ id: "g-prog", followed: true });
    const withGameAlias = makeGame({ id: "g-alias-g", aliases: ["old-g"], followed: true });
    const withProgAlias = makeGame({ id: "g-alias-p", aliases: ["old-p"], followed: true });
    const fresh = makeGame({ id: "g-fresh", followed: true });

    const plan = planFollowReminderCreates({
      games: [withGame, withProgramme, withGameAlias, withProgAlias, fresh],
      followedTeams: [],
      reminders: [
        makeReminder({ kind: "game", refId: "g-game" }),
        makeReminder({ kind: "programme", refId: "g-prog" }),
        makeReminder({ kind: "game", refId: "old-g" }),
        makeReminder({ kind: "programme", refId: "old-p" }),
      ],
      nowMs: NOW,
      handledGameIds: emptySet,
      createRetryAtMs: emptyMap,
    });

    expect(plan.gamesToCreate.map((g) => g.id)).toEqual(["g-fresh"]);
    expect(plan.alreadyReminded.map((entry) => entry.gameId)).toEqual([
      "g-game",
      "g-prog",
      "g-alias-g",
      "g-alias-p",
    ]);
  });

  it("respects handled games (canonical id or alias) and 10-minute retry backoff", () => {
    const handledCanonical = makeGame({ id: "g-handled", followed: true });
    const handledAlias = makeGame({ id: "g-new-id", aliases: ["g-old-id"], followed: true });
    const backingOff = makeGame({ id: "g-wait", followed: true });
    const readyToRetry = makeGame({ id: "g-retry", followed: true });

    const plan = planFollowReminderCreates({
      games: [handledCanonical, handledAlias, backingOff, readyToRetry],
      followedTeams: [],
      reminders: [],
      nowMs: NOW,
      handledGameIds: new Set(["g-handled", "g-old-id"]),
      createRetryAtMs: new Map([
        ["g-wait", NOW + FOLLOW_REMINDER_RETRY_MS],
        ["g-retry", NOW],
      ]),
    });

    expect(plan.gamesToCreate.map((g) => g.id)).toEqual(["g-retry"]);
  });
});

describe("planFollowReminderMoves", () => {
  it("groups upcoming reminders for games with confirmed channels across kinds, aliases, and hand-set reminders", () => {
    const game = makeGame({
      id: "g1",
      aliases: ["alias-1"],
      followed: false,
      confirmedChannelCount: 1,
    });
    const unconfirmedGame = makeGame({ id: "g2", confirmedChannelCount: 0 });
    const gameRem = makeReminder({ kind: "game", refId: "g1", channelId: "10" });
    const progRem = makeReminder({ kind: "programme", refId: "alias-1", channelId: "main:10" });
    const otherChannel = makeReminder({ kind: "programme", refId: "g1", channelId: "12" });
    const startedRem = makeReminder({
      kind: "game",
      refId: "g1",
      channelId: "10",
      startUtc: "2026-12-22T18:00:00Z",
    });
    const unconfirmedGameRem = makeReminder({ kind: "game", refId: "g2", channelId: "10" });

    const candidates = planFollowReminderMoves({
      games: [game, unconfirmedGame],
      reminders: [gameRem, progRem, otherChannel, startedRem, unconfirmedGameRem],
      nowMs: NOW,
      settledChannels: new Set(),
      moveRetryAtMs: new Map(),
      teamChannelsEnabled: true,
    });

    expect(candidates).toEqual([
      {
        channel: { key: gameChannelKey("g1", 10), gameId: "g1", streamId: 10 },
        reminders: [gameRem, progRem],
      },
      {
        channel: { key: gameChannelKey("g1", 12), gameId: "g1", streamId: 12 },
        reminders: [otherChannel],
      },
    ]);
  });

  it("skips moves when sports.teamChannels is absent, channel is settled, or backoff is active", () => {
    const game = makeGame({ id: "g1", confirmedChannelCount: 2 });
    const r1 = makeReminder({ kind: "game", refId: "g1", channelId: "10" });
    const r2 = makeReminder({ kind: "programme", refId: "g1", channelId: "11" });
    const r3 = makeReminder({ kind: "game", refId: "g1", channelId: "12" });

    expect(
      planFollowReminderMoves({
        games: [game],
        reminders: [r1],
        nowMs: NOW,
        settledChannels: new Set(),
        moveRetryAtMs: new Map(),
        teamChannelsEnabled: false,
      }),
    ).toEqual([]);

    const candidates = planFollowReminderMoves({
      games: [game],
      reminders: [r1, r2, r3],
      nowMs: NOW,
      settledChannels: new Set([gameChannelKey("g1", 10)]),
      moveRetryAtMs: new Map([[gameChannelKey("g1", 11), NOW + 1_000]]),
      teamChannelsEnabled: true,
    });
    expect(candidates.map((c) => c.channel.streamId)).toEqual([12]);
  });
});

describe("buildGameReminder, decideChannelMove, and buildMovedReminder", () => {
  const unplayable = makeChannel({ idx: 0, id: "main:bad", source: "teamarr", confirmed: true });
  const unconfirmedTeam = makeChannel({ idx: 1, id: "main:10", source: "team", confirmed: false });
  const confirmedLinear = makeChannel({ idx: 2, id: "main:20", source: "linear", confirmed: true });
  const confirmedTeamarr = makeChannel({
    idx: 3,
    id: "main:30",
    source: "teamarr",
    confirmed: true,
  });
  const channels: SportsGameChannelDto[] = [
    unplayable,
    unconfirmedTeam,
    confirmedLinear,
    confirmedTeamarr,
  ];

  it("uses gateway idx with sports.teamChannels and teamarr-first without it", () => {
    const game = makeGame({ id: "g1", title: "Penguins at Flyers" });

    expect(buildGameReminder(game, channels, true)).toEqual({
      kind: "game",
      refId: "g1",
      channelId: "10",
      startUtc: game.startUtc,
      title: "Penguins at Flyers",
    });

    expect(buildGameReminder(game, channels, false)).toEqual({
      kind: "game",
      refId: "g1",
      channelId: "30",
      startUtc: game.startUtc,
      title: "Penguins at Flyers",
    });

    expect(buildGameReminder(game, [unplayable], true)).toBeNull();
  });

  it("settles confirmed channels, moves unconfirmed channels to first confirmed, and retries when none confirmed", () => {
    expect(decideChannelMove(20, channels, true)).toEqual({ action: "settle" });
    expect(decideChannelMove(30, channels, true)).toEqual({ action: "settle" });
    expect(decideChannelMove(10, channels, true)).toEqual({ action: "move", toStreamId: 20 });
    expect(decideChannelMove(null, channels, true)).toEqual({ action: "move", toStreamId: 20 });
    expect(decideChannelMove(10, [unconfirmedTeam], true)).toEqual({ action: "retry" });
  });

  it("preserves kind, refId, startUtc, and title when building a moved reminder", () => {
    const original = makeReminder({
      kind: "programme",
      refId: "alias-1",
      channelId: "10",
      startUtc: "2026-12-22T23:30:00Z",
      title: "Original Title",
    });
    expect(buildMovedReminder(original, 20)).toEqual({
      kind: "programme",
      refId: "alias-1",
      channelId: "20",
      startUtc: "2026-12-22T23:30:00Z",
      title: "Original Title",
    });
  });
});

describe("schedule gating, scope keys, and handled game pruning", () => {
  it("gates schedule sync on follows or upcoming reminders", () => {
    const past = makeReminder({ refId: "p", startUtc: "2026-12-22T17:00:00Z" });
    const upcoming = makeReminder({ refId: "u", startUtc: "2026-12-22T19:00:00Z" });

    expect(shouldSyncFollowReminders([], [], NOW)).toBe(false);
    expect(shouldSyncFollowReminders([], [past], NOW)).toBe(false);
    expect(shouldSyncFollowReminders([{ league: "nhl", teamKey: "16" }], [], NOW)).toBe(true);
    expect(shouldSyncFollowReminders([], [upcoming], NOW)).toBe(true);
    expect(hasTeamChannelsFeature(["sports.teamChannels"])).toBe(true);
    expect(hasTeamChannelsFeature(["sports.teams"])).toBe(false);
    expect(hasTeamChannelsFeature(undefined)).toBe(false);
  });

  it("scopes keys by user, profile, and gateway and prunes games started over a day ago", () => {
    const scopeA = { userId: 1, profileId: "adult", baseUrl: "https://a.example.com" };
    const scopeB = { userId: 2, profileId: "adult", baseUrl: "https://a.example.com" };
    expect(followReminderScopeKey(scopeA)).not.toBe(followReminderScopeKey(scopeB));
    expect(handledGamesStorageKey(scopeA)).toContain(followReminderScopeKey(scopeA));

    const kept = NOW - HANDLED_GAME_RETENTION_MS;
    const expired = NOW - HANDLED_GAME_RETENTION_MS - 1;
    expect(pruneHandledGames({ kept: kept, expired, future: NOW + 3_600_000 }, NOW)).toEqual({
      kept,
      future: NOW + 3_600_000,
    });

    const raw = JSON.stringify({ kept, expired, bad: "nope" });
    expect(parseHandledGames(raw, NOW)).toEqual({ kept });
    expect(parseHandledGames("{bad json", NOW)).toEqual({});
    expect(parseHandledGames("[]", NOW)).toEqual({});
  });
});
