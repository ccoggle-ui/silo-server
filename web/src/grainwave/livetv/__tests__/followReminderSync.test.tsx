// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createReminder,
  fetchFollows,
  fetchReminders,
  fetchSportsGameDetail,
  fetchSportsSchedule,
  GatewayProblemError,
} from "../api/gatewayClient";
import { liveTvKeys } from "../api/queries";
import type {
  FollowedTeamDto,
  RemindersResponse,
  ScheduleGameDto,
  SportsGameChannelDto,
  SportsGameDetailResponse,
  SportsScheduleResponse,
  UserReminderDto,
} from "../api/types";
import {
  FOLLOW_REMINDER_REFRESH_MS,
  FOLLOW_REMINDER_RETRY_MS,
  HANDLED_GAME_RETENTION_MS,
  handledGamesStorageKey,
  type FollowReminderScope,
} from "../reminders/followReminderPlan";
import {
  FollowReminderSyncController,
  type FollowReminderSyncDeps,
} from "../reminders/followReminderSync";
import { FollowReminderSyncHost } from "../reminders/FollowReminderSyncHost";
import { useFollowReminderSync } from "../reminders/useFollowReminderSync";

vi.mock("../api/gatewayClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/gatewayClient")>()),
  createReminder: vi.fn(),
  fetchFollows: vi.fn(),
  fetchReminders: vi.fn(),
  fetchSportsGameDetail: vi.fn(),
  fetchSportsSchedule: vi.fn(),
}));

const BASE_URL = "https://gw-a.example.com/livetv";
const BASE_URL_B = "https://gw-b.example.com/livetv";
const NOW_MS = Date.parse("2026-12-22T18:00:00Z");
const TZ = "America/New_York";

function makeGame(overrides: Partial<ScheduleGameDto> & { id: string }): ScheduleGameDto {
  return {
    aliases: [],
    sport: "hockey",
    league: "nhl",
    leagueName: "NHL",
    kind: "matchup",
    title: "Penguins at Flyers",
    day: "2026-12-22",
    startUtc: "2026-12-22T23:00:00Z",
    state: "pre",
    followed: true,
    channelCount: 2,
    confirmedChannelCount: 0,
    onNow: false,
    availability: "available",
    ...overrides,
  };
}

function makeChannel(
  overrides: Partial<SportsGameChannelDto> & { idx: number; id: string; source: string },
): SportsGameChannelDto {
  return {
    num: 100 + overrides.idx,
    name: `Channel ${overrides.idx}`,
    title: "Penguins at Flyers",
    onNow: false,
    ...overrides,
  };
}

function makeDetail(
  game: ScheduleGameDto,
  channels: SportsGameChannelDto[],
): SportsGameDetailResponse {
  return { game, channels, broadcasts: [] };
}

function makeSchedule(games: ScheduleGameDto[]): SportsScheduleResponse {
  return {
    v: 2,
    token: "tok-1",
    now: new Date(NOW_MS).toISOString(),
    tz: TZ,
    enrichment: "on",
    sports: [],
    games,
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createHarness(initialReminders: RemindersResponse, nowRef = { current: NOW_MS }) {
  let currentReminders: RemindersResponse | undefined = initialReminders;
  const fetchGameDetailMock = vi.fn<FollowReminderSyncDeps["fetchGameDetail"]>();
  const createReminderMock = vi.fn<FollowReminderSyncDeps["createReminder"]>();
  const refetchRemindersMock = vi.fn<FollowReminderSyncDeps["refetchReminders"]>();
  const onRemindersUpdated = vi.fn((_baseUrl: string, response: RemindersResponse) => {
    currentReminders = response;
  });

  const controller = new FollowReminderSyncController({
    fetchGameDetail: fetchGameDetailMock,
    createReminder: createReminderMock,
    refetchReminders: refetchRemindersMock,
    getLatestReminders: () => currentReminders,
    onRemindersUpdated,
    clockMs: () => nowRef.current,
  });

  const scope: FollowReminderScope = { userId: 1, profileId: "adult", baseUrl: BASE_URL };
  controller.setScope(scope);

  return {
    controller,
    scope,
    fetchGameDetailMock,
    createReminderMock,
    refetchRemindersMock,
    onRemindersUpdated,
    getReminders: () => currentReminders,
    setReminders: (next: RemindersResponse | undefined) => {
      currentReminders = next;
    },
  };
}

describe("FollowReminderSyncController", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates reminders sequentially, fetches details only for needed games, and sends latest etags", async () => {
    const g1 = makeGame({ id: "g1", title: "Game 1" });
    const g2 = makeGame({ id: "g2", title: "Game 2" });
    const unfollowed = makeGame({ id: "g3", followed: false });

    const harness = createHarness({ etag: '"e1"', reminders: [] });
    harness.fetchGameDetailMock
      .mockResolvedValueOnce(
        makeDetail(g1, [makeChannel({ idx: 0, id: "main:10", source: "team", confirmed: false })]),
      )
      .mockResolvedValueOnce(
        makeDetail(g2, [makeChannel({ idx: 0, id: "main:20", source: "linear", confirmed: true })]),
      );

    let inFlightWrites = 0;
    let maxConcurrentWrites = 0;
    harness.createReminderMock.mockImplementation(async (_url, reminder) => {
      inFlightWrites += 1;
      maxConcurrentWrites = Math.max(maxConcurrentWrites, inFlightWrites);
      await Promise.resolve();
      inFlightWrites -= 1;
      const existing = harness.getReminders()?.reminders ?? [];
      const nextEtag = `"e${existing.length + 2}"`;
      return { etag: nextEtag, reminders: [...existing, reminder] };
    });

    await harness.controller.sync({
      games: [g1, g2, unfollowed],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });

    expect(maxConcurrentWrites).toBe(1);
    expect(harness.fetchGameDetailMock.mock.calls.map((call) => call[1])).toEqual(["g1", "g2"]);
    expect(harness.createReminderMock).toHaveBeenNthCalledWith(
      1,
      BASE_URL,
      {
        kind: "game",
        refId: "g1",
        channelId: "10",
        startUtc: g1.startUtc,
        title: "Game 1",
      },
      '"e1"',
    );
    expect(harness.createReminderMock).toHaveBeenNthCalledWith(
      2,
      BASE_URL,
      {
        kind: "game",
        refId: "g2",
        channelId: "20",
        startUtc: g2.startUtc,
        title: "Game 2",
      },
      '"e2"',
    );
  });

  it("does not create duplicates for existing game, programme, or alias reminders", async () => {
    const gGame = makeGame({ id: "g-game" });
    const gProg = makeGame({ id: "g-prog" });
    const gAlias = makeGame({ id: "g-canon", aliases: ["alias-99"] });

    const harness = createHarness({
      etag: '"e1"',
      reminders: [
        {
          kind: "game",
          refId: "g-game",
          channelId: "10",
          startUtc: gGame.startUtc,
          title: gGame.title,
        },
        {
          kind: "programme",
          refId: "g-prog",
          channelId: "11",
          startUtc: gProg.startUtc,
          title: gProg.title,
        },
        {
          kind: "programme",
          refId: "alias-99",
          channelId: "12",
          startUtc: gAlias.startUtc,
          title: gAlias.title,
        },
      ],
    });

    await harness.controller.sync({
      games: [gGame, gProg, gAlias],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });

    expect(harness.fetchGameDetailMock).not.toHaveBeenCalled();
    expect(harness.createReminderMock).not.toHaveBeenCalled();
  });

  it("does not recreate a deleted reminder even after a remount, isolates scopes, and survives storage errors", async () => {
    const g1 = makeGame({ id: "g1" });
    const harness = createHarness({ etag: '"e1"', reminders: [] });
    harness.fetchGameDetailMock.mockResolvedValue(
      makeDetail(g1, [makeChannel({ idx: 0, id: "main:10", source: "team", confirmed: false })]),
    );
    harness.createReminderMock.mockResolvedValue({
      etag: '"e2"',
      reminders: [
        { kind: "game", refId: "g1", channelId: "10", startUtc: g1.startUtc, title: g1.title },
      ],
    });

    await harness.controller.sync({
      games: [g1],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });
    expect(harness.createReminderMock).toHaveBeenCalledTimes(1);

    // User deletes the reminder, then syncs again in the same mount.
    harness.setReminders({ etag: '"e3"', reminders: [] });
    await harness.controller.sync({
      games: [g1],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });
    expect(harness.createReminderMock).toHaveBeenCalledTimes(1);

    // Simulate a page reload / remount for the same user, profile, and gateway.
    const remounted = createHarness({ etag: '"e3"', reminders: [] });
    await remounted.controller.sync({
      games: [g1],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });
    expect(remounted.fetchGameDetailMock).not.toHaveBeenCalled();
    expect(remounted.createReminderMock).not.toHaveBeenCalled();

    // A different profile gets its own storage scope and still creates the reminder.
    remounted.controller.setScope({ userId: 1, profileId: "teen", baseUrl: BASE_URL });
    remounted.fetchGameDetailMock.mockResolvedValueOnce(
      makeDetail(g1, [makeChannel({ idx: 0, id: "main:10", source: "team", confirmed: false })]),
    );
    remounted.createReminderMock.mockResolvedValueOnce({
      etag: '"e4"',
      reminders: [
        { kind: "game", refId: "g1", channelId: "10", startUtc: g1.startUtc, title: g1.title },
      ],
    });
    await remounted.controller.sync({
      games: [g1],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });
    expect(remounted.createReminderMock).toHaveBeenCalledTimes(1);

    // Expired localStorage entries (started > 1 day ago) are dropped on read.
    const oldStart = NOW_MS - HANDLED_GAME_RETENTION_MS - 60_000;
    const key = handledGamesStorageKey({ userId: 1, profileId: "adult", baseUrl: BASE_URL });
    window.localStorage.setItem(
      key,
      JSON.stringify({ stale: oldStart, g1: Date.parse(g1.startUtc) }),
    );
    const pruned = createHarness({ etag: '"e5"', reminders: [] });
    expect(JSON.parse(window.localStorage.getItem(key) ?? "{}")).toEqual({
      g1: Date.parse(g1.startUtc),
    });
    pruned.controller.dispose();

    // Storage failures must not break sync.
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("quota", "QuotaExceededError");
    });
    const noStorage = createHarness({ etag: '"e6"', reminders: [] });
    noStorage.fetchGameDetailMock.mockResolvedValueOnce(
      makeDetail(g1, [makeChannel({ idx: 0, id: "main:10", source: "team", confirmed: false })]),
    );
    noStorage.createReminderMock.mockResolvedValueOnce({
      etag: '"e7"',
      reminders: [
        { kind: "game", refId: "g1", channelId: "10", startUtc: g1.startUtc, title: g1.title },
      ],
    });
    await expect(
      noStorage.controller.sync({
        games: [g1],
        followedTeams: [],
        teamChannelsEnabled: true,
        tz: TZ,
      }),
    ).resolves.toBeUndefined();
    expect(noStorage.createReminderMock).toHaveBeenCalledTimes(1);
  });

  it("moves both game and programme reminders to first-ranked confirmed channel and settles the pair", async () => {
    const game = makeGame({
      id: "g1",
      aliases: ["prog-alias"],
      followed: false,
      confirmedChannelCount: 2,
    });
    const gameReminder: UserReminderDto = {
      kind: "game",
      refId: "g1",
      channelId: "10",
      startUtc: "2026-12-22T23:00:00Z",
      title: "Penguins at Flyers",
    };
    const programmeReminder: UserReminderDto = {
      kind: "programme",
      refId: "prog-alias",
      channelId: "10",
      startUtc: "2026-12-22T23:05:00Z",
      title: "Hand-set NHL Broadcast",
    };

    const harness = createHarness({
      etag: '"e1"',
      reminders: [gameReminder, programmeReminder],
    });
    harness.fetchGameDetailMock.mockResolvedValue(
      makeDetail(game, [
        makeChannel({ idx: 0, id: "main:10", source: "team", confirmed: false }),
        makeChannel({ idx: 1, id: "main:25", source: "linear", confirmed: true }),
        makeChannel({ idx: 2, id: "main:30", source: "teamarr", confirmed: true }),
      ]),
    );
    let writeCount = 0;
    harness.createReminderMock.mockImplementation(async (_url, next) => {
      writeCount += 1;
      const list = (harness.getReminders()?.reminders ?? []).map((item) =>
        item.kind === next.kind && item.refId === next.refId ? next : item,
      );
      return { etag: `"e${writeCount + 1}"`, reminders: list };
    });

    await harness.controller.sync({
      games: [game],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });

    expect(harness.fetchGameDetailMock).toHaveBeenCalledTimes(1);
    expect(harness.createReminderMock).toHaveBeenNthCalledWith(
      1,
      BASE_URL,
      { ...gameReminder, channelId: "25" },
      '"e1"',
    );
    expect(harness.createReminderMock).toHaveBeenNthCalledWith(
      2,
      BASE_URL,
      { ...programmeReminder, channelId: "25" },
      '"e2"',
    );

    // If the viewer switches a reminder back to channel 10, that (game, channel) pair is settled.
    harness.setReminders({
      etag: '"e4"',
      reminders: [{ ...gameReminder, channelId: "10" }],
    });
    await harness.controller.sync({
      games: [game],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });
    expect(harness.fetchGameDetailMock).toHaveBeenCalledTimes(1);
    expect(harness.createReminderMock).toHaveBeenCalledTimes(2);
  });

  it("does not move a reminder that is already on a confirmed channel", async () => {
    const game = makeGame({ id: "g1", followed: false, confirmedChannelCount: 2 });
    const onSecondConfirmed: UserReminderDto = {
      kind: "game",
      refId: "g1",
      channelId: "30",
      startUtc: game.startUtc,
      title: game.title,
    };

    const harness = createHarness({ etag: '"e1"', reminders: [onSecondConfirmed] });
    harness.fetchGameDetailMock.mockResolvedValue(
      makeDetail(game, [
        makeChannel({ idx: 0, id: "main:20", source: "linear", confirmed: true }),
        makeChannel({ idx: 1, id: "main:30", source: "teamarr", confirmed: true }),
      ]),
    );

    await harness.controller.sync({
      games: [game],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });
    await harness.controller.sync({
      games: [game],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });

    expect(harness.fetchGameDetailMock).toHaveBeenCalledTimes(1);
    expect(harness.createReminderMock).not.toHaveBeenCalled();
  });

  it("skips moves when sports.teamChannels is absent while still creating reminders", async () => {
    const toCreate = makeGame({ id: "g-create", followed: true, confirmedChannelCount: 0 });
    const toMove = makeGame({ id: "g-move", followed: false, confirmedChannelCount: 1 });
    const existingReminder: UserReminderDto = {
      kind: "programme",
      refId: "g-move",
      channelId: "10",
      startUtc: toMove.startUtc,
      title: toMove.title,
    };

    const harness = createHarness({ etag: '"e1"', reminders: [existingReminder] });
    harness.fetchGameDetailMock.mockResolvedValueOnce(
      makeDetail(toCreate, [
        makeChannel({ idx: 0, id: "main:10", source: "team", confirmed: false }),
        makeChannel({ idx: 1, id: "main:40", source: "teamarr", confirmed: true }),
      ]),
    );
    harness.createReminderMock.mockResolvedValueOnce({
      etag: '"e2"',
      reminders: [
        existingReminder,
        {
          kind: "game",
          refId: "g-create",
          channelId: "40",
          startUtc: toCreate.startUtc,
          title: toCreate.title,
        },
      ],
    });

    await harness.controller.sync({
      games: [toCreate, toMove],
      followedTeams: [],
      teamChannelsEnabled: false,
      tz: TZ,
    });

    expect(harness.fetchGameDetailMock.mock.calls.map((call) => call[1])).toEqual(["g-create"]);
    expect(harness.createReminderMock).toHaveBeenCalledTimes(1);
    expect(harness.createReminderMock).toHaveBeenCalledWith(
      BASE_URL,
      expect.objectContaining({ refId: "g-create", channelId: "40" }),
      '"e1"',
    );
  });

  it("does not write a move when the reminder was deleted while channels were loading", async () => {
    const game = makeGame({ id: "g1", followed: false, confirmedChannelCount: 1 });
    const reminder: UserReminderDto = {
      kind: "programme",
      refId: "g1",
      channelId: "10",
      startUtc: game.startUtc,
      title: game.title,
    };

    const harness = createHarness({ etag: '"e1"', reminders: [reminder] });
    const detailGate = deferred<SportsGameDetailResponse>();
    harness.fetchGameDetailMock.mockReturnValueOnce(detailGate.promise);

    const syncPromise = harness.controller.sync({
      games: [game],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });

    // User deletes the reminder while game detail is still in flight.
    harness.setReminders({ etag: '"e2"', reminders: [] });
    detailGate.resolve(
      makeDetail(game, [makeChannel({ idx: 0, id: "main:25", source: "linear", confirmed: true })]),
    );
    await syncPromise;

    expect(harness.createReminderMock).not.toHaveBeenCalled();
  });

  it("refetches on 412 and retries on the next pass with the fresh etag, while non-412 failures wait 10 minutes", async () => {
    const nowRef = { current: NOW_MS };
    const game = makeGame({ id: "g1" });
    const harness = createHarness({ etag: '"stale"', reminders: [] }, nowRef);

    harness.fetchGameDetailMock.mockResolvedValue(
      makeDetail(game, [makeChannel({ idx: 0, id: "main:15", source: "linear", confirmed: true })]),
    );
    harness.createReminderMock
      .mockRejectedValueOnce(new GatewayProblemError({ status: 412 }))
      .mockRejectedValueOnce(new GatewayProblemError({ status: 500 }))
      .mockResolvedValueOnce({
        etag: '"e3"',
        reminders: [
          {
            kind: "game",
            refId: "g1",
            channelId: "15",
            startUtc: game.startUtc,
            title: game.title,
          },
        ],
      });
    harness.refetchRemindersMock.mockResolvedValueOnce({ etag: '"fresh"', reminders: [] });

    // Pass 1: 412 triggers refetch and immediately retries once with the fresh etag; 500 then backs off 10 min.
    await harness.controller.sync({
      games: [game],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });
    expect(harness.refetchRemindersMock).toHaveBeenCalledTimes(1);
    expect(harness.getReminders()?.etag).toBe('"fresh"');
    expect(harness.createReminderMock).toHaveBeenCalledTimes(2);
    expect(harness.createReminderMock).toHaveBeenLastCalledWith(
      BASE_URL,
      expect.objectContaining({ refId: "g1", channelId: "15" }),
      '"fresh"',
    );

    // Pass 2 (5 minutes later): still backed off, no detail fetch or write.
    nowRef.current = NOW_MS + FOLLOW_REMINDER_REFRESH_MS;
    await harness.controller.sync({
      games: [game],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });
    expect(harness.createReminderMock).toHaveBeenCalledTimes(2);

    // Pass 3 (10 minutes after failure): retries and succeeds.
    nowRef.current = NOW_MS + FOLLOW_REMINDER_RETRY_MS;
    await harness.controller.sync({
      games: [game],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });
    expect(harness.createReminderMock).toHaveBeenCalledTimes(3);
  });

  it("refetches on 412 during a move and retries immediately once in the same pass with the fresh etag", async () => {
    const game = makeGame({ id: "g-move-412", followed: false, confirmedChannelCount: 1 });
    const reminder: UserReminderDto = {
      kind: "programme",
      refId: "g-move-412",
      channelId: "10",
      startUtc: game.startUtc,
      title: game.title,
    };
    const harness = createHarness({ etag: '"m1"', reminders: [reminder] });
    harness.fetchGameDetailMock.mockResolvedValue(
      makeDetail(game, [
        makeChannel({ idx: 0, id: "main:10", source: "team", confirmed: false }),
        makeChannel({ idx: 1, id: "main:25", source: "linear", confirmed: true }),
      ]),
    );
    harness.createReminderMock
      .mockRejectedValueOnce(new GatewayProblemError({ status: 412 }))
      .mockResolvedValueOnce({
        etag: '"m3"',
        reminders: [{ ...reminder, channelId: "25" }],
      });
    harness.refetchRemindersMock.mockResolvedValueOnce({ etag: '"m2"', reminders: [reminder] });

    await harness.controller.sync({
      games: [game],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });
    expect(harness.refetchRemindersMock).toHaveBeenCalledTimes(1);
    expect(harness.createReminderMock).toHaveBeenCalledTimes(2);
    expect(harness.createReminderMock).toHaveBeenLastCalledWith(
      BASE_URL,
      { ...reminder, channelId: "25" },
      '"m2"',
    );
    expect(harness.getReminders()?.etag).toBe('"m3"');
  });

  it("retries at most once per pass on repeated 412s and does not recreate reminders deleted elsewhere", async () => {
    const gDeletedFollowed = makeGame({
      id: "g-del-followed",
      followed: true,
      confirmedChannelCount: 1,
    });
    const gCreate = makeGame({ id: "g-create-after-412", followed: true });
    const gDeletedMove = makeGame({
      id: "g-del-move",
      followed: false,
      confirmedChannelCount: 1,
    });
    const gKeepMove = makeGame({ id: "g-keep-move", followed: false, confirmedChannelCount: 1 });

    const deletedFollowedRem: UserReminderDto = {
      kind: "game",
      refId: gDeletedFollowed.id,
      channelId: "10",
      startUtc: gDeletedFollowed.startUtc,
      title: gDeletedFollowed.title,
    };
    const deletedMoveRem: UserReminderDto = {
      kind: "programme",
      refId: gDeletedMove.id,
      channelId: "10",
      startUtc: gDeletedMove.startUtc,
      title: gDeletedMove.title,
    };
    const keepMoveRem: UserReminderDto = {
      kind: "programme",
      refId: gKeepMove.id,
      channelId: "10",
      startUtc: gKeepMove.startUtc,
      title: gKeepMove.title,
    };

    const harness = createHarness({
      etag: '"e1"',
      reminders: [deletedFollowedRem, deletedMoveRem, keepMoveRem],
    });
    harness.fetchGameDetailMock.mockImplementation(async (_url, gameId) => {
      const game = [gDeletedFollowed, gCreate, gDeletedMove, gKeepMove].find(
        (item) => item.id === gameId,
      )!;
      return makeDetail(game, [
        makeChannel({ idx: 0, id: "main:10", source: "team", confirmed: false }),
        makeChannel({ idx: 1, id: "main:25", source: "linear", confirmed: true }),
      ]);
    });

    // Creating gCreate hits 412 because deletedFollowedRem and deletedMoveRem were deleted elsewhere.
    harness.createReminderMock
      .mockRejectedValueOnce(new GatewayProblemError({ status: 412 }))
      .mockImplementation(async (_url, next) => {
        const existing = (harness.getReminders()?.reminders ?? []).filter(
          (item) => !(item.kind === next.kind && item.refId === next.refId),
        );
        return { etag: `"e-${existing.length + 3}"`, reminders: [...existing, next] };
      });
    harness.refetchRemindersMock.mockResolvedValueOnce({
      etag: '"e2"',
      reminders: [keepMoveRem],
    });

    await harness.controller.sync({
      games: [gDeletedFollowed, gCreate, gDeletedMove, gKeepMove],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });

    // Single pass retried once: created gCreate and moved keepMoveRem, without bringing back either deleted reminder.
    expect(harness.refetchRemindersMock).toHaveBeenCalledTimes(1);
    const writtenRefIds = harness.createReminderMock.mock.calls.map((call) => call[1].refId);
    expect(writtenRefIds).toEqual([gCreate.id, gCreate.id, gKeepMove.id]);
    expect(harness.getReminders()?.reminders.map((r) => `${r.refId}:${r.channelId}`)).toEqual([
      `${gCreate.id}:10`,
      `${gKeepMove.id}:25`,
    ]);

    // Repeated 412s must stop after a single retry per pass (no loop).
    const loopGame = makeGame({ id: "g-loop", followed: true });
    const loopHarness = createHarness({ etag: '"l1"', reminders: [] });
    loopHarness.fetchGameDetailMock.mockResolvedValue(
      makeDetail(loopGame, [
        makeChannel({ idx: 0, id: "main:15", source: "linear", confirmed: true }),
      ]),
    );
    loopHarness.createReminderMock.mockRejectedValue(new GatewayProblemError({ status: 412 }));
    loopHarness.refetchRemindersMock
      .mockResolvedValueOnce({ etag: '"l2"', reminders: [] })
      .mockResolvedValueOnce({ etag: '"l3"', reminders: [] });

    await loopHarness.controller.sync({
      games: [loopGame],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });

    expect(loopHarness.createReminderMock).toHaveBeenCalledTimes(2);
    expect(loopHarness.refetchRemindersMock).toHaveBeenCalledTimes(2);
    expect(loopHarness.getReminders()?.etag).toBe('"l3"');
  });

  it("resets state and drops in-flight results when scope changes mid-request", async () => {
    const game = makeGame({ id: "g1" });
    const harness = createHarness({ etag: '"e1"', reminders: [] });
    const detailGate = deferred<SportsGameDetailResponse>();
    let capturedSignal: AbortSignal | undefined;
    harness.fetchGameDetailMock.mockImplementationOnce((_url, _id, _tz, signal) => {
      capturedSignal = signal;
      return detailGate.promise;
    });

    const syncPromise = harness.controller.sync({
      games: [game],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });

    // Switch user mid-request.
    harness.controller.setScope({ userId: 2, profileId: "adult", baseUrl: BASE_URL });
    expect(capturedSignal?.aborted).toBe(true);

    // Late resolution from the old scope must be dropped completely.
    detailGate.resolve(
      makeDetail(game, [makeChannel({ idx: 0, id: "main:10", source: "linear", confirmed: true })]),
    );
    await syncPromise;

    expect(harness.createReminderMock).not.toHaveBeenCalled();
    expect(harness.onRemindersUpdated).not.toHaveBeenCalled();
    expect(
      window.localStorage.getItem(
        handledGamesStorageKey({ userId: 1, profileId: "adult", baseUrl: BASE_URL }),
      ),
    ).toBeNull();
    expect(
      window.localStorage.getItem(
        handledGamesStorageKey({ userId: 2, profileId: "adult", baseUrl: BASE_URL }),
      ),
    ).toBeNull();

    // Also test a late createReminder resolution after a gateway switch.
    const writeGate = deferred<RemindersResponse>();
    harness.fetchGameDetailMock.mockResolvedValueOnce(
      makeDetail(game, [makeChannel({ idx: 0, id: "main:10", source: "linear", confirmed: true })]),
    );
    harness.createReminderMock.mockReturnValueOnce(writeGate.promise);

    const writeSync = harness.controller.sync({
      games: [game],
      followedTeams: [],
      teamChannelsEnabled: true,
      tz: TZ,
    });
    await waitFor(() => expect(harness.createReminderMock).toHaveBeenCalledTimes(1));

    harness.controller.setScope({ userId: 2, profileId: "adult", baseUrl: BASE_URL_B });
    writeGate.resolve({
      etag: '"e2"',
      reminders: [
        { kind: "game", refId: "g1", channelId: "10", startUtc: game.startUtc, title: game.title },
      ],
    });
    await writeSync;

    expect(harness.onRemindersUpdated).not.toHaveBeenCalled();
    expect(
      window.localStorage.getItem(
        handledGamesStorageKey({ userId: 2, profileId: "adult", baseUrl: BASE_URL_B }),
      ),
    ).toBeNull();
  });
});

describe("useFollowReminderSync and FollowReminderSyncHost", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.mocked(createReminder).mockReset();
    vi.mocked(fetchFollows).mockReset();
    vi.mocked(fetchReminders).mockReset();
    vi.mocked(fetchSportsGameDetail).mockReset();
    vi.mocked(fetchSportsSchedule).mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("fetches a 2-day schedule only when following or holding an upcoming reminder and refreshes every 5 minutes", async () => {
    vi.useFakeTimers({ now: NOW_MS, shouldAdvanceTime: false });
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const follows: FollowedTeamDto[] = [];
    const reminders: UserReminderDto[] = [];

    vi.mocked(fetchFollows).mockImplementation(async () => ({ etag: '"f1"', follows }));
    vi.mocked(fetchReminders).mockImplementation(async () => ({ etag: '"r1"', reminders }));
    vi.mocked(fetchSportsSchedule).mockResolvedValue(makeSchedule([]));

    function Harness({ allowed }: { allowed: boolean }) {
      useFollowReminderSync({
        allowed,
        baseUrl: BASE_URL,
        userId: 1,
        profileId: "adult",
        features: ["sports.teamChannels"],
        queryClient,
        timeZone: TZ,
      });
      return null;
    }

    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { rerender } = render(<Harness allowed={true} />, { wrapper });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // No follows and no upcoming reminders -> schedule is not fetched.
    expect(fetchFollows).toHaveBeenCalledTimes(1);
    expect(fetchReminders).toHaveBeenCalledTimes(1);
    expect(fetchSportsSchedule).not.toHaveBeenCalled();

    // User follows a team -> 2-day schedule window in viewer's timezone starts fetching.
    act(() => {
      queryClient.setQueryData(liveTvKeys.follows(BASE_URL), {
        etag: '"f2"',
        follows: [{ league: "nhl", teamKey: "16" }],
      });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(fetchSportsSchedule).toHaveBeenCalledTimes(1);
    expect(fetchSportsSchedule).toHaveBeenCalledWith(
      BASE_URL,
      { from: "2026-12-22", days: 2, tz: TZ },
      expect.any(AbortSignal),
    );

    // Dropping follows while holding an upcoming reminder still keeps schedule sync enabled.
    act(() => {
      queryClient.setQueryData(liveTvKeys.follows(BASE_URL), { etag: '"f3"', follows: [] });
      queryClient.setQueryData(liveTvKeys.reminders(BASE_URL), {
        etag: '"r2"',
        reminders: [
          {
            kind: "programme",
            refId: "g-upcoming",
            channelId: "10",
            startUtc: "2026-12-22T23:00:00Z",
            title: "Upcoming Game",
          },
        ],
      });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    // 5 minutes later -> refreshes the schedule.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(FOLLOW_REMINDER_REFRESH_MS);
    });
    expect(fetchSportsSchedule).toHaveBeenCalledTimes(2);

    // Disabling Live TV stops further refreshes.
    rerender(<Harness allowed={false} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(FOLLOW_REMINDER_REFRESH_MS);
    });
    expect(fetchSportsSchedule).toHaveBeenCalledTimes(2);
  });

  it("remounting FollowReminderSyncHost does not recreate a reminder deleted by the user", async () => {
    const startUtc = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const game = makeGame({ id: "g-remount", startUtc });
    const created: UserReminderDto = {
      kind: "game",
      refId: "g-remount",
      channelId: "15",
      startUtc: game.startUtc,
      title: game.title,
    };

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.mocked(fetchFollows).mockResolvedValue({
      etag: '"f1"',
      follows: [{ league: "nhl", teamKey: "16" }],
    });
    vi.mocked(fetchReminders).mockResolvedValue({ etag: '"r1"', reminders: [] });
    vi.mocked(fetchSportsSchedule).mockResolvedValue(makeSchedule([game]));
    vi.mocked(fetchSportsGameDetail).mockResolvedValue(
      makeDetail(game, [makeChannel({ idx: 0, id: "main:15", source: "linear", confirmed: true })]),
    );
    vi.mocked(createReminder).mockResolvedValue({ etag: '"r2"', reminders: [created] });

    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <FollowReminderSyncHost
          allowed={true}
          baseUrl={BASE_URL}
          userId={1}
          profileId="adult"
          features={["sports.teamChannels"]}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(createReminder).toHaveBeenCalledTimes(1));
    unmount();

    // Simulate page reload after user deleted the reminder.
    const nextClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    vi.mocked(fetchReminders).mockResolvedValue({ etag: '"r3"', reminders: [] });

    render(
      <QueryClientProvider client={nextClient}>
        <FollowReminderSyncHost
          allowed={true}
          baseUrl={BASE_URL}
          userId={1}
          profileId="adult"
          features={["sports.teamChannels"]}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(fetchSportsSchedule).toHaveBeenCalledTimes(2));
    // Allow microtasks to settle; must not fetch detail or recreate the deleted reminder.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(createReminder).toHaveBeenCalledTimes(1);
    expect(fetchSportsGameDetail).toHaveBeenCalledTimes(1);
  });

  it("immediately finishes remaining creates and moves in the hook after a 412 refetch without looping on repeated 412s", async () => {
    const startUtc = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const g1 = makeGame({ id: "g-412-1", title: "Game 1", startUtc });
    const g2 = makeGame({ id: "g-412-2", title: "Game 2", startUtc });
    const gMove = makeGame({
      id: "g-412-move",
      title: "Move Game",
      startUtc,
      followed: false,
      confirmedChannelCount: 1,
    });
    const moveRem: UserReminderDto = {
      kind: "programme",
      refId: gMove.id,
      channelId: "10",
      startUtc,
      title: gMove.title,
    };

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let serverReminders: UserReminderDto[] = [moveRem];
    let serverVersion = 1;

    vi.mocked(fetchFollows).mockResolvedValue({
      etag: '"f1"',
      follows: [{ league: "nhl", teamKey: "16" }],
    });
    vi.mocked(fetchReminders).mockImplementation(async () => ({
      etag: `"r${serverVersion}"`,
      reminders: [...serverReminders],
    }));
    vi.mocked(fetchSportsSchedule).mockResolvedValue(makeSchedule([g1, g2, gMove]));
    vi.mocked(fetchSportsGameDetail).mockImplementation(async (_url, gameId) => {
      const game = [g1, g2, gMove].find((item) => item.id === gameId)!;
      return makeDetail(game, [
        makeChannel({ idx: 0, id: "main:10", source: "team", confirmed: false }),
        makeChannel({ idx: 1, id: "main:25", source: "linear", confirmed: true }),
      ]);
    });

    let firstWrite = true;
    vi.mocked(createReminder).mockImplementation(async (_url, reminder) => {
      if (firstWrite) {
        firstWrite = false;
        serverVersion = 2;
        throw new GatewayProblemError({ status: 412 });
      }
      serverVersion += 1;
      serverReminders = [
        ...serverReminders.filter(
          (item) => !(item.kind === reminder.kind && item.refId === reminder.refId),
        ),
        reminder,
      ];
      return { etag: `"r${serverVersion}"`, reminders: [...serverReminders] };
    });

    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <FollowReminderSyncHost
          allowed={true}
          baseUrl={BASE_URL}
          userId={1}
          profileId="adult"
          features={["sports.teamChannels"]}
        />
      </QueryClientProvider>,
    );

    // Without advancing any 5-minute timer, the 412 retry finishes g1, g2, and the move right away.
    await waitFor(() => {
      expect(createReminder).toHaveBeenCalledTimes(4);
    });
    expect(vi.mocked(createReminder).mock.calls.map((call) => [call[1].refId, call[2]])).toEqual([
      [g1.id, '"r1"'],
      [g1.id, '"r2"'],
      [g2.id, '"r3"'],
      [gMove.id, '"r4"'],
    ]);
    expect(serverReminders).toContainEqual({ ...moveRem, channelId: "25" });
    unmount();

    // Repeated 412s in the hook must stop after a single retry and never loop.
    vi.mocked(createReminder).mockReset();
    vi.mocked(fetchReminders).mockReset();
    const loopClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const gLoop = makeGame({ id: "g-412-loop", title: "Loop Game", startUtc });
    let loopVersion = 1;
    vi.mocked(fetchReminders).mockImplementation(async () => ({
      etag: `"loop-${loopVersion++}"`,
      reminders: [],
    }));
    vi.mocked(fetchSportsSchedule).mockResolvedValue(makeSchedule([gLoop]));
    vi.mocked(fetchSportsGameDetail).mockResolvedValue(
      makeDetail(gLoop, [
        makeChannel({ idx: 0, id: "main:25", source: "linear", confirmed: true }),
      ]),
    );
    vi.mocked(createReminder).mockRejectedValue(new GatewayProblemError({ status: 412 }));

    render(
      <QueryClientProvider client={loopClient}>
        <FollowReminderSyncHost
          allowed={true}
          baseUrl={BASE_URL}
          userId={1}
          profileId="adult"
          features={["sports.teamChannels"]}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(createReminder).toHaveBeenCalledTimes(2);
    });
    // Allow any follow-up React renders / microtasks to flush; must stay at 2 writes (no loop).
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(createReminder).toHaveBeenCalledTimes(2);
    expect(fetchReminders).toHaveBeenCalledTimes(3);
  });
});
