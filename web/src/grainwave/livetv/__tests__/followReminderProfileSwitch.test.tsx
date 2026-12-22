// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Profile, User } from "@/api/types";
import { liveTvKeys } from "../api/queries";
import type {
  FollowedTeamDto,
  FollowsResponse,
  MeResponse,
  RemindersResponse,
  ScheduleGameDto,
  SportsGameChannelDto,
  SportsGameDetailResponse,
  SportsScheduleResponse,
  UserReminderDto,
} from "../api/types";
import {
  FOLLOW_REMINDER_SCHEDULE_DAYS,
  handledGamesStorageKey,
} from "../reminders/followReminderPlan";
import { localDayOf } from "../sports/hubSections";

const gateway = vi.hoisted(() => ({
  discoverGatewayBaseUrl: vi.fn(),
  fetchMe: vi.fn(),
  fetchFollows: vi.fn(),
  fetchReminders: vi.fn(),
  fetchSportsSchedule: vi.fn(),
  fetchSportsGameDetail: vi.fn(),
  createReminder: vi.fn(),
  deleteHlsSession: vi.fn(),
  issueHlsStream: vi.fn(),
  clearGatewayEtagCache: vi.fn(),
}));

let mockAuthState: { user: User | null; isImpersonating: boolean } = {
  user: null,
  isImpersonating: false,
};
let mockProfileState: {
  profile: Profile | null;
  hasSelectedProfile: boolean;
  isLoading: boolean;
} = {
  profile: null,
  hasSelectedProfile: false,
  isLoading: false,
};

vi.mock("../api/discovery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/discovery")>()),
  discoverGatewayBaseUrl: (...args: unknown[]) => gateway.discoverGatewayBaseUrl(...args),
}));

vi.mock("../api/gatewayClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/gatewayClient")>()),
  fetchMe: (...args: unknown[]) => gateway.fetchMe(...args),
  fetchFollows: (...args: unknown[]) => gateway.fetchFollows(...args),
  fetchReminders: (...args: unknown[]) => gateway.fetchReminders(...args),
  fetchSportsSchedule: (...args: unknown[]) => gateway.fetchSportsSchedule(...args),
  fetchSportsGameDetail: (...args: unknown[]) => gateway.fetchSportsGameDetail(...args),
  createReminder: (...args: unknown[]) => gateway.createReminder(...args),
  deleteHlsSession: (...args: unknown[]) => gateway.deleteHlsSession(...args),
  issueHlsStream: (...args: unknown[]) => gateway.issueHlsStream(...args),
  clearGatewayEtagCache: (...args: unknown[]) => gateway.clearGatewayEtagCache(...args),
}));

vi.mock("@/playback/watchPlaybackContext", () => ({
  useWatchPlaybackController: () => ({ state: { request: null }, stopPlayback: vi.fn() }),
}));

vi.mock("@/pages/audiobooks/player/audiobookPlaybackContext", () => ({
  useAudiobookPlaybackController: () => ({ activeRequest: null, stopPlayback: vi.fn() }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useOptionalAuth: () => mockAuthState,
}));

vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => mockProfileState,
}));

import { LiveTvPlaybackProvider } from "../player/LiveTvPlaybackContext";
import { FollowReminderSyncHost } from "../reminders/FollowReminderSyncHost";
import { ReminderToastHost } from "../reminders/ReminderToastHost";

const BASE_URL = "https://gw-a.example.com/livetv";
const BASE_URL_B = "https://gw-b.example.com/livetv";
const VIEWER_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function makeUser(id: number): User {
  return {
    id,
    username: `user-${id}`,
    email: `user-${id}@example.com`,
    role: "user",
    permissions: [],
    download_allowed: false,
  };
}

function makeProfile(id: string): Profile {
  return {
    id,
    name: id,
    avatar: "",
    has_pin: false,
    is_child: false,
    is_primary: id === "profile-a",
    max_content_rating: "",
    max_advisory_age: null,
    require_advisory_age: false,
    quality_preference: "auto",
    language: "en",
    subtitle_language: "en",
    subtitle_mode: "off",
    auto_skip_intro: false,
    auto_skip_credits: false,
    library_restrictions_enabled: false,
    allowed_library_ids: null,
    max_playback_quality: "original",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };
}

function makeGame(
  id: string,
  startUtc: string,
  overrides: Partial<ScheduleGameDto> = {},
): ScheduleGameDto {
  return {
    id,
    aliases: [],
    sport: "hockey",
    league: "nhl",
    leagueName: "NHL",
    kind: "matchup",
    title: `Game ${id}`,
    day: localDayOf(Date.parse(startUtc), VIEWER_TZ),
    startUtc,
    state: "pre",
    followed: true,
    channelCount: 1,
    confirmedChannelCount: 0,
    onNow: false,
    availability: "available",
    ...overrides,
  };
}

function makeChannel(streamId: number): SportsGameChannelDto {
  return {
    idx: 0,
    id: `main:${streamId}`,
    source: "linear",
    confirmed: true,
    num: 100 + streamId,
    name: `Channel ${streamId}`,
    title: "Broadcast",
    onNow: false,
  };
}

function makeDetail(game: ScheduleGameDto, streamId: number): SportsGameDetailResponse {
  return { game, channels: [makeChannel(streamId)], broadcasts: [] };
}

function makeSchedule(games: ScheduleGameDto[]): SportsScheduleResponse {
  return {
    v: 2,
    token: "tok",
    now: new Date().toISOString(),
    tz: VIEWER_TZ,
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

interface AccountData {
  follows: FollowedTeamDto[];
  reminders: UserReminderDto[];
  games: ScheduleGameDto[];
}

describe("FollowReminderSync profile switch race (real component tree)", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    window.localStorage.clear();
    vi.resetAllMocks();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    mockAuthState = { user: makeUser(1), isImpersonating: false };
    mockProfileState = {
      profile: makeProfile("profile-a"),
      hasSelectedProfile: true,
      isLoading: false,
    };
    gateway.discoverGatewayBaseUrl.mockResolvedValue({
      baseUrl: BASE_URL,
      source: "same-origin",
    });
    gateway.fetchMe.mockResolvedValue({
      enabled: true,
      streamLimit: 2,
      features: ["sports.teamChannels"],
    } satisfies Partial<MeResponse>);
    gateway.deleteHlsSession.mockResolvedValue(true);
  });

  afterEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
  });

  function renderTree() {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <LiveTvPlaybackProvider>
            <ReminderToastHost />
          </LiveTvPlaybackProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );
  }

  it("never writes profile A games into profile B handled storage or account on profile switch", async () => {
    const startUtc = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const gameADeleted = makeGame("g-a-deleted", startUtc, { title: "A Deleted Game" });
    const gameAExisting = makeGame("g-a-existing", startUtc, { title: "A Existing Game" });
    const gameB = makeGame("g-b-only", startUtc, { title: "B Game" });

    // Profile A previously handled `g-a-deleted` (deleted by user A) and currently holds `g-a-existing`.
    const scopeA = { userId: 1, profileId: "profile-a", baseUrl: BASE_URL };
    const scopeB = { userId: 1, profileId: "profile-b", baseUrl: BASE_URL };
    window.localStorage.setItem(
      handledGamesStorageKey(scopeA),
      JSON.stringify({ [gameADeleted.id]: Date.parse(startUtc) }),
    );

    const accounts: Record<string, AccountData> = {
      "profile-a": {
        follows: [{ league: "nhl", teamKey: "16" }],
        reminders: [
          {
            kind: "game",
            refId: gameAExisting.id,
            channelId: "10",
            startUtc,
            title: gameAExisting.title,
          },
        ],
        games: [gameADeleted, gameAExisting],
      },
      "profile-b": {
        follows: [{ league: "nhl", teamKey: "6" }],
        reminders: [],
        games: [gameB],
      },
    };

    const activeAccount = () => accounts[mockProfileState.profile?.id ?? "profile-a"]!;
    const writesByProfile: Array<{ profileId: string | null; refId: string }> = [];

    gateway.fetchFollows.mockImplementation(async (): Promise<FollowsResponse> => {
      const data = activeAccount();
      return { etag: `"f-${mockProfileState.profile?.id}"`, follows: data.follows };
    });
    gateway.fetchReminders.mockImplementation(async (): Promise<RemindersResponse> => {
      const data = activeAccount();
      return { etag: `"r-${mockProfileState.profile?.id}"`, reminders: [...data.reminders] };
    });
    gateway.fetchSportsSchedule.mockImplementation(async (): Promise<SportsScheduleResponse> => {
      return makeSchedule(activeAccount().games);
    });
    gateway.fetchSportsGameDetail.mockImplementation(async (_url: string, gameId: string) => {
      const game = [gameADeleted, gameAExisting, gameB].find((item) => item.id === gameId) ?? gameB;
      return makeDetail(game, 25);
    });
    gateway.createReminder.mockImplementation(
      async (_url: string, reminder: UserReminderDto): Promise<RemindersResponse> => {
        const profileId = mockProfileState.profile?.id ?? null;
        writesByProfile.push({ profileId, refId: reminder.refId });
        const data = activeAccount();
        data.reminders = [...data.reminders, reminder];
        return {
          etag: `"r-${profileId}-${data.reminders.length}"`,
          reminders: [...data.reminders],
        };
      },
    );

    const { rerender } = render(renderTree());

    // Wait for profile A to sync and record `g-a-existing` in A's handled games.
    await waitFor(() => {
      const rawA = window.localStorage.getItem(handledGamesStorageKey(scopeA));
      expect(rawA).not.toBeNull();
      expect(JSON.parse(rawA!)).toHaveProperty(gameAExisting.id);
    });
    expect(writesByProfile).toEqual([]);

    // Switch from profile A to profile B in the same mounted provider/host tree.
    mockProfileState = {
      profile: makeProfile("profile-b"),
      hasSelectedProfile: true,
      isLoading: false,
    };
    rerender(renderTree());

    // Wait for profile B to sync its own game.
    await waitFor(() => {
      expect(writesByProfile).toContainEqual({ profileId: "profile-b", refId: gameB.id });
    });

    // No write for A's games may ever happen under profile B.
    expect(writesByProfile).toEqual([{ profileId: "profile-b", refId: gameB.id }]);

    // Profile B's handled-games storage must stay completely free of profile A's games.
    const rawB = window.localStorage.getItem(handledGamesStorageKey(scopeB));
    expect(rawB).not.toBeNull();
    const handledB = JSON.parse(rawB!) as Record<string, number>;
    expect(handledB).toHaveProperty(gameB.id);
    expect(handledB).not.toHaveProperty(gameADeleted.id);
    expect(handledB).not.toHaveProperty(gameAExisting.id);
  });

  it("handles a rapid A -> B -> A switch without cross-profile writes or handled-game pollution", async () => {
    const startUtc = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const gameA = makeGame("g-a-rapid", startUtc, { title: "A Rapid Game" });
    const gameB = makeGame("g-b-rapid", startUtc, { title: "B Rapid Game" });
    const scopeA = { userId: 1, profileId: "profile-a", baseUrl: BASE_URL };
    const scopeB = { userId: 1, profileId: "profile-b", baseUrl: BASE_URL };

    const bFollowsDeferred = deferred<FollowsResponse>();
    const bRemindersDeferred = deferred<RemindersResponse>();
    const bScheduleDeferred = deferred<SportsScheduleResponse>();
    let aReminders: UserReminderDto[] = [];
    const writesByProfile: Array<{ profileId: string | null; refId: string }> = [];

    gateway.fetchFollows.mockImplementation(async (): Promise<FollowsResponse> => {
      if (mockProfileState.profile?.id === "profile-b") {
        return bFollowsDeferred.promise;
      }
      return { etag: '"f-a"', follows: [{ league: "nhl", teamKey: "16" }] };
    });
    gateway.fetchReminders.mockImplementation(async (): Promise<RemindersResponse> => {
      if (mockProfileState.profile?.id === "profile-b") {
        return bRemindersDeferred.promise;
      }
      return { etag: '"r-a"', reminders: [...aReminders] };
    });
    gateway.fetchSportsSchedule.mockImplementation(async (): Promise<SportsScheduleResponse> => {
      if (mockProfileState.profile?.id === "profile-b") {
        return bScheduleDeferred.promise;
      }
      return makeSchedule([gameA]);
    });
    gateway.fetchSportsGameDetail.mockImplementation(async (_url: string, gameId: string) =>
      makeDetail(gameId === gameB.id ? gameB : gameA, 25),
    );
    gateway.createReminder.mockImplementation(
      async (_url: string, reminder: UserReminderDto): Promise<RemindersResponse> => {
        const profileId = mockProfileState.profile?.id ?? null;
        writesByProfile.push({ profileId, refId: reminder.refId });
        if (profileId === "profile-a") {
          aReminders = [...aReminders, reminder];
        }
        return { etag: `"r-${writesByProfile.length}"`, reminders: [reminder] };
      },
    );

    const { rerender } = render(renderTree());
    await waitFor(() => {
      expect(writesByProfile).toEqual([{ profileId: "profile-a", refId: gameA.id }]);
    });

    // Switch A -> B, then quickly back B -> A before B's queries settle.
    mockProfileState = {
      profile: makeProfile("profile-b"),
      hasSelectedProfile: true,
      isLoading: false,
    };
    rerender(renderTree());

    mockProfileState = {
      profile: makeProfile("profile-a"),
      hasSelectedProfile: true,
      isLoading: false,
    };
    rerender(renderTree());

    // Even if B's in-flight requests resolve late (ignoring AbortSignal), they must not leak into A.
    await act(async () => {
      bFollowsDeferred.resolve({ etag: '"f-b"', follows: [{ league: "nhl", teamKey: "6" }] });
      bRemindersDeferred.resolve({ etag: '"r-b"', reminders: [] });
      bScheduleDeferred.resolve(makeSchedule([gameB]));
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(gateway.fetchFollows.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    // Settle microtasks.
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(writesByProfile).toEqual([{ profileId: "profile-a", refId: gameA.id }]);
    expect(window.localStorage.getItem(handledGamesStorageKey(scopeB))).toBeNull();
    const handledA = JSON.parse(
      window.localStorage.getItem(handledGamesStorageKey(scopeA)) ?? "{}",
    ) as Record<string, number>;
    expect(handledA).toHaveProperty(gameA.id);
    expect(handledA).not.toHaveProperty(gameB.id);
  });

  it("still syncs on first load when the query cache is already warm for the current profile", async () => {
    const nowMs = Date.now();
    const startUtc = new Date(nowMs + 3 * 3_600_000).toISOString();
    const gameA = makeGame("g-warm", startUtc, { title: "Warm Cache Game" });
    const scheduleParams = {
      from: localDayOf(nowMs, VIEWER_TZ),
      days: FOLLOW_REMINDER_SCHEDULE_DAYS,
      tz: VIEWER_TZ,
    };

    // Pre-populate the cache as if another page already loaded Live TV before ReminderToastHost mounted.
    queryClient.setQueryData(liveTvKeys.discovery(), {
      baseUrl: BASE_URL,
      source: "same-origin",
    });
    queryClient.setQueryData(liveTvKeys.me(BASE_URL), {
      enabled: true,
      streamLimit: 2,
      features: ["sports.teamChannels"],
    });
    queryClient.setQueryData(liveTvKeys.follows(BASE_URL), {
      etag: '"f-warm"',
      follows: [{ league: "nhl", teamKey: "16" }],
    });
    queryClient.setQueryData(liveTvKeys.reminders(BASE_URL), {
      etag: '"r-warm"',
      reminders: [],
    });
    queryClient.setQueryData(
      liveTvKeys.sportsSchedule(BASE_URL, scheduleParams),
      makeSchedule([gameA]),
    );

    gateway.fetchSportsGameDetail.mockResolvedValue(makeDetail(gameA, 25));
    gateway.createReminder.mockResolvedValue({
      etag: '"r-warm-2"',
      reminders: [{ kind: "game", refId: gameA.id, channelId: "25", startUtc, title: gameA.title }],
    });

    render(renderTree());

    await waitFor(() => {
      expect(gateway.createReminder).toHaveBeenCalledTimes(1);
    });
    expect(gateway.createReminder).toHaveBeenCalledWith(
      BASE_URL,
      expect.objectContaining({ refId: gameA.id, channelId: "25" }),
      '"r-warm"',
    );
    // Warm cache queries should not have had to refetch to trigger the initial sync.
    expect(gateway.fetchFollows).not.toHaveBeenCalled();
    expect(gateway.fetchReminders).not.toHaveBeenCalled();
    expect(gateway.fetchSportsSchedule).not.toHaveBeenCalled();
  });

  it("isolates user switches and gateway switches in the real component tree", async () => {
    const startUtc = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const gameUser1 = makeGame("g-u1", startUtc, { title: "User 1 Game" });
    const gameUser2 = makeGame("g-u2", startUtc, { title: "User 2 Game" });
    const scopeUser1 = { userId: 1, profileId: "profile-a", baseUrl: BASE_URL };
    const scopeUser2 = { userId: 2, profileId: "profile-a", baseUrl: BASE_URL_B };

    const writes: Array<{ userId: number | null; baseUrl: string; refId: string }> = [];

    gateway.discoverGatewayBaseUrl.mockImplementation(async () => ({
      baseUrl: mockAuthState.user?.id === 2 ? BASE_URL_B : BASE_URL,
      source: "same-origin",
    }));
    gateway.fetchFollows.mockImplementation(
      async (): Promise<FollowsResponse> => ({
        etag: `"f-${mockAuthState.user?.id}"`,
        follows: [{ league: "nhl", teamKey: mockAuthState.user?.id === 2 ? "6" : "16" }],
      }),
    );
    gateway.fetchReminders.mockImplementation(
      async (): Promise<RemindersResponse> => ({
        etag: `"r-${mockAuthState.user?.id}"`,
        reminders:
          mockAuthState.user?.id === 1
            ? [
                {
                  kind: "game",
                  refId: gameUser1.id,
                  channelId: "10",
                  startUtc,
                  title: gameUser1.title,
                },
              ]
            : [],
      }),
    );
    gateway.fetchSportsSchedule.mockImplementation(
      async (): Promise<SportsScheduleResponse> =>
        makeSchedule([mockAuthState.user?.id === 2 ? gameUser2 : gameUser1]),
    );
    gateway.fetchSportsGameDetail.mockImplementation(async (_url: string, gameId: string) =>
      makeDetail(gameId === gameUser2.id ? gameUser2 : gameUser1, 25),
    );
    gateway.createReminder.mockImplementation(
      async (url: string, reminder: UserReminderDto): Promise<RemindersResponse> => {
        writes.push({
          userId: mockAuthState.user?.id ?? null,
          baseUrl: url,
          refId: reminder.refId,
        });
        return { etag: '"r-next"', reminders: [reminder] };
      },
    );

    const { rerender } = render(renderTree());

    await waitFor(() => {
      const raw1 = window.localStorage.getItem(handledGamesStorageKey(scopeUser1));
      expect(raw1).not.toBeNull();
      expect(JSON.parse(raw1!)).toHaveProperty(gameUser1.id);
    });

    // Switch to user 2 on gateway B.
    mockAuthState = { user: makeUser(2), isImpersonating: false };
    rerender(renderTree());

    await waitFor(() => {
      expect(writes).toContainEqual({ userId: 2, baseUrl: BASE_URL_B, refId: gameUser2.id });
    });

    expect(writes).toEqual([{ userId: 2, baseUrl: BASE_URL_B, refId: gameUser2.id }]);
    const handled2 = JSON.parse(
      window.localStorage.getItem(handledGamesStorageKey(scopeUser2)) ?? "{}",
    ) as Record<string, number>;
    expect(handled2).toHaveProperty(gameUser2.id);
    expect(handled2).not.toHaveProperty(gameUser1.id);
  });

  it("blocks stale cached data inside useFollowReminderSync even when FollowReminderSyncHost stays mounted without an ancestor cache clear", async () => {
    const startUtc = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const gameA = makeGame("g-a-standalone", startUtc, { title: "A Standalone Game" });
    const scopeA = { userId: 1, profileId: "profile-a", baseUrl: BASE_URL };
    const scopeB = { userId: 1, profileId: "profile-b", baseUrl: BASE_URL };

    gateway.fetchFollows.mockResolvedValue({
      etag: '"f-a"',
      follows: [{ league: "nhl", teamKey: "16" }],
    });
    gateway.fetchReminders.mockResolvedValue({
      etag: '"r-a"',
      reminders: [{ kind: "game", refId: gameA.id, channelId: "10", startUtc, title: gameA.title }],
    });
    gateway.fetchSportsSchedule.mockResolvedValue(makeSchedule([gameA]));
    gateway.fetchSportsGameDetail.mockResolvedValue(makeDetail(gameA, 25));

    const { rerender } = render(
      <QueryClientProvider client={queryClient}>
        <FollowReminderSyncHost
          allowed={true}
          baseUrl={BASE_URL}
          userId={1}
          profileId="profile-a"
          features={["sports.teamChannels"]}
        />
      </QueryClientProvider>,
    );

    await waitFor(() => {
      const rawA = window.localStorage.getItem(handledGamesStorageKey(scopeA));
      expect(rawA).not.toBeNull();
      expect(JSON.parse(rawA!)).toHaveProperty(gameA.id);
    });

    // Switch to profile B WITHOUT LiveTvPlaybackProvider clearing the cache.
    rerender(
      <QueryClientProvider client={queryClient}>
        <FollowReminderSyncHost
          allowed={true}
          baseUrl={BASE_URL}
          userId={1}
          profileId="profile-b"
          features={["sports.teamChannels"]}
        />
      </QueryClientProvider>,
    );

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    // B must never accept A's stale cached queries or write A's game to B's storage/account.
    expect(gateway.createReminder).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(handledGamesStorageKey(scopeB))).toBeNull();
  });
});
