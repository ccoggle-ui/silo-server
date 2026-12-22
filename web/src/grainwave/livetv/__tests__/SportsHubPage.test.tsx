// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  FollowedTeamDto,
  ScheduleGameDto,
  SportsGameChannelDto,
  SportsLiveGameDto,
  SportsTeamDto,
  UserReminderDto,
} from "../api/types";
import { setSportsHideScores } from "../player/recordingPlayback";
import { localDayOf } from "../sports/hubSections";

const EARLIER = "2026-12-21T20:00:00Z";
const LATER = "2026-12-21T20:00:30Z";
const TODAY = localDayOf(Date.parse(LATER), Intl.DateTimeFormat().resolvedOptions().timeZone);

const game: ScheduleGameDto = {
  id: "g1",
  aliases: [],
  sport: "hockey",
  league: "nhl",
  leagueName: "NHL",
  kind: "matchup",
  title: "Penguins at Flyers",
  away: { name: "Penguins", abbr: "PIT", record: "20-10-3", score: 4 },
  home: { name: "Flyers", abbr: "PHI", record: "15-15-2", score: 2 },
  day: TODAY,
  startUtc: "2026-12-21T17:00:00Z",
  state: "in",
  followed: false,
  channelCount: 0,
  onNow: false,
  availability: "none",
};

const otherGame: ScheduleGameDto = {
  ...game,
  id: "g2",
  title: "Kraken at Sharks",
  away: { name: "Kraken", abbr: "SEA", score: 5 },
  home: { name: "Sharks", abbr: "SJ", score: 6 },
  startUtc: "2026-12-21T18:00:00Z",
};

function channel(idx: number, source: string, name: string): SportsGameChannelDto {
  return { idx, id: `main:${100 + idx}`, num: 7000 + idx, name, source, title: "", onNow: true };
}

let schedule = { now: EARLIER, updatedAt: 1, game };
let otherGames: ScheduleGameDto[] = [];
let channels: SportsGameChannelDto[] = [];
let live: { now: string; updatedAt: number; update: Partial<SportsLiveGameDto> };
let features: string[] = [];
let follows: FollowedTeamDto[] = [];
let teams: SportsTeamDto[] = [];
let reminders: UserReminderDto[] = [];
let profileId = "alice";
let baseUrl = "https://tv.example.com";
const toggleReminder = vi.fn();

vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: { id: profileId } }),
}));

vi.mock("../api/gatewayClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/gatewayClient")>()),
  fetchSportsGameDetail: () => Promise.resolve({ game: schedule.game, channels, broadcasts: [] }),
}));

vi.mock("../api/queries", async (importOriginal) => {
  const idleQuery = () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() });
  const idleMutation = () => ({ isPending: false, mutate: vi.fn() });
  return {
    ...(await importOriginal<typeof import("../api/queries")>()),
    useLiveTvAccess: () => ({ baseUrl, me: { features } }),
    useSportsSchedule: () => ({
      ...idleQuery(),
      data: { now: schedule.now, sports: [], games: [schedule.game, ...otherGames] },
      dataUpdatedAt: schedule.updatedAt,
    }),
    useSportsLive: () => ({
      ...idleQuery(),
      data: { now: live.now, games: [{ id: "g1", state: "in", ...live.update }] },
      dataUpdatedAt: live.updatedAt,
    }),
    useSportsCalendar: idleQuery,
    useSportsGameDetail: () => ({
      ...idleQuery(),
      data: { game: schedule.game, channels, broadcasts: [] },
    }),
    useSportsTeams: () => ({
      ...idleQuery(),
      data: { leagues: [{ id: "nhl", name: "NHL", teams }] },
    }),
    useSportsGameEnrichment: idleQuery,
    useLiveTvReminders: () => ({ ...idleQuery(), data: { reminders } }),
    useLiveTvFollows: () => ({ ...idleQuery(), data: { etag: "1", follows } }),
    useToggleLiveTvReminder: () => ({ isPending: false, mutate: toggleReminder }),
    useToggleLiveTvFollow: idleMutation,
  };
});

import { SportsHubPage } from "../pages/SportsHubPage";
import { buildTeamDirectory } from "../components/SportsTeamBadge";

/** Stands in for the player and shows what it was opened with. */
function WatchProbe() {
  const { pathname, state } = useLocation();
  return <output>{JSON.stringify({ pathname, state })}</output>;
}

function watched() {
  return JSON.parse(screen.getByRole("status").textContent ?? "");
}

function renderPage() {
  const queryClient = new QueryClient();
  const ui = () => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/tv/sports"]}>
        <Routes>
          <Route path="/tv/sports" element={<SportsHubPage />} />
          <Route path="/tv/watch/:channelId" element={<WatchProbe />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const { rerender } = render(ui());
  return () => rerender(ui());
}

describe("SportsHubPage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(LATER) });
    window.localStorage.clear();
    setSportsHideScores(false);
    schedule = { now: EARLIER, updatedAt: 1, game };
    otherGames = [];
    channels = [];
    features = [];
    follows = [];
    teams = [];
    reminders = [];
    profileId = "alice";
    baseUrl = "https://tv.example.com";
    toggleReminder.mockReset();
    live = { now: LATER, updatedAt: 2, update: { awayScore: 7 } };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("applies a live update at least as new as the schedule", () => {
    renderPage();
    expect(screen.getByText("7")).toBeTruthy();
  });

  it("ignores a cached live update older than the schedule", () => {
    schedule.now = LATER;
    live.now = EARLIER;
    renderPage();
    expect(screen.queryByText("7")).toBeNull();
    expect(screen.getByText("4")).toBeTruthy();
  });

  it.each([
    { liveUpdatedAt: 2, shown: "7" },
    { liveUpdatedAt: 0, shown: "4" },
  ])("compares fetch times when a timestamp is invalid ($shown)", ({ liveUpdatedAt, shown }) => {
    live.now = "";
    live.updatedAt = liveUpdatedAt;
    renderPage();
    expect(screen.getByText(shown)).toBeTruthy();
  });

  it("keeps a finished game finished", () => {
    schedule.game = { ...game, state: "post" };
    renderPage();
    const today = screen.getByRole("region", { name: "Today" });
    expect(within(today).getByRole("button", { name: /Penguins 4, Flyers 2, Final/ })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Live now" })).toBeNull();
    expect(screen.queryByText("7")).toBeNull();
  });

  it.each(["canceled", "postponed"])("does not bring a %s game back to life", (state) => {
    schedule.game = { ...game, state };
    renderPage();
    expect(screen.queryByRole("region", { name: "Live now" })).toBeNull();
    expect(screen.queryByText("7")).toBeNull();
  });

  it("hides records of finished games on the card and in the sheet while scores are hidden", () => {
    setSportsHideScores(true);
    schedule.game = { ...game, state: "post" };
    renderPage();
    const card = within(screen.getByRole("region", { name: "Today" })).getByRole("button");
    expect(screen.queryByText("20-10-3")).toBeNull();

    fireEvent.click(card);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByText("20-10-3")).toBeNull();
  });

  it("shows records of upcoming games only while scores are shown", () => {
    schedule.game = { ...game, state: "pre", startUtc: "2026-12-21T21:00:00Z" };
    live.update = { state: "pre" };
    renderPage();
    expect(screen.getByText("20-10-3")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Hide scores" }));
    expect(screen.queryByText("20-10-3")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Penguins at Flyers/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByText("20-10-3")).toBeNull();
  });

  it("reveals the scores of the featured game only", () => {
    setSportsHideScores(true);
    live.update = { awayScore: 7, detail: "4:12 - 3rd" };
    otherGames = [otherGame];
    renderPage();
    expect(document.body.textContent).not.toMatch(/4:12|3rd/);
    expect(screen.queryByRole("button", { name: /Penguins 7/ })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Reveal scores of Penguins at Flyers" }));
    const featured = screen.getByRole("button", { name: /Penguins 7, Flyers 2, Live - 4:12/ });
    expect(within(featured).getByText("7")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /Kraken at Sharks, Live, scores hidden/ }),
    ).toBeTruthy();
    expect(screen.queryByText("6")).toBeNull();

    // Turning the setting off and on again hides the revealed game too.
    fireEvent.click(screen.getByRole("button", { name: "Hide scores" }));
    fireEvent.click(screen.getByRole("button", { name: "Hide scores" }));
    expect(screen.queryByText("7")).toBeNull();
  });

  it("links up to three channels in tune order", () => {
    channels = [
      channel(0, "linear", "ESPN"),
      channel(1, "teamarr", "PIT @ PHI"),
      channel(2, "team", "Flyers TV"),
    ];
    renderPage();
    const links = within(screen.getByRole("list", { name: "Watch on" })).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/tv/watch/101",
      "/tv/watch/100",
      "/tv/watch/102",
    ]);
    expect(screen.queryByRole("button", { name: /^All \d+ channels$/ })).toBeNull();
  });

  it("turns the third button into the channel list when there are more than three", () => {
    // jsdom has no scrolling; the sheet scrolls to its channel list.
    Element.prototype.scrollIntoView = vi.fn();
    channels = [0, 1, 2, 3].map((idx) => channel(idx, "linear", `Channel ${idx}`));
    renderPage();
    const watchOn = within(screen.getByRole("list", { name: "Watch on" }));
    expect(watchOn.getAllByRole("link")).toHaveLength(2);

    fireEvent.click(watchOn.getByRole("button", { name: "All 4 channels" }));
    const sheet = within(screen.getByRole("dialog"));
    expect(document.activeElement).toBe(sheet.getByRole("region", { name: "Watch on" }));
  });

  it("gives the player the game and its channels from a channel link", () => {
    channels = [channel(0, "linear", "ESPN"), channel(1, "teamarr", "PIT @ PHI")];
    renderPage();
    fireEvent.click(screen.getByRole("link", { name: /^Watch ESPN/ }));
    expect(watched()).toMatchObject({
      pathname: "/tv/watch/100",
      state: {
        sportsWatch: {
          gameTitle: "Penguins at Flyers",
          currentChannelId: "main:100",
          targets: [{ channelId: "main:101" }, { channelId: "main:100" }],
        },
      },
    });
  });

  it("plays the first channel in tune order from the Watch button of another live game", async () => {
    otherGames = [{ ...otherGame, channelCount: 2 }];
    channels = [channel(0, "linear", "ESPN"), channel(1, "teamarr", "SEA @ SJ")];
    renderPage();
    const alsoLive = within(screen.getByRole("region", { name: "Also live" }));
    fireEvent.click(alsoLive.getByRole("button", { name: "Watch Kraken at Sharks" }));
    await waitFor(() =>
      expect(watched()).toMatchObject({
        pathname: "/tv/watch/101",
        state: {
          sportsWatch: {
            gameTitle: "Kraken at Sharks",
            currentChannelId: "main:101",
            targets: [{ channelId: "main:101" }, { channelId: "main:100" }],
          },
        },
      }),
    );
  });

  it("links the tile of a followed team to its page", () => {
    features = ["sports.teams"];
    follows = [{ league: "nhl", teamKey: "15" }];
    teams = [
      {
        id: "15",
        league: "nhl",
        name: "Philadelphia Flyers",
        shortName: "Flyers",
        abbr: "PHI",
        location: "Philadelphia",
        followed: true,
        channelCount: 1,
      },
    ];
    renderPage();
    const yourTeams = within(screen.getByRole("region", { name: "Your teams" }));
    expect(yourTeams.getByRole("link", { name: /Flyers/ }).getAttribute("href")).toBe(
      "/tv/sports/teams/nhl/15",
    );
  });

  it("sets a reminder on the first channel in tune order", () => {
    schedule.game = { ...game, state: "pre", startUtc: "2026-12-21T21:00:00Z" };
    live.update = { state: "pre" };
    channels = [channel(0, "linear", "ESPN"), channel(1, "teamarr", "PIT @ PHI")];
    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Remind me" }));
    expect(toggleReminder.mock.calls[0]?.[0]).toEqual({
      kind: "game",
      refId: "g1",
      channelId: "101",
      startUtc: "2026-12-21T21:00:00Z",
      title: "Penguins at Flyers",
    });
  });

  it("deduplicates provisional and ESPN entries for the same team in buildTeamDirectory", () => {
    const provisional: ScheduleGameDto = {
      ...game,
      id: "t:prov1",
      league: "nfl",
      leagueName: "NFL",
      home: { name: "Kansas City Chiefs", abbr: "KANS" },
      away: { name: "New England Patriots", abbr: "NE" },
    };
    const canonical: ScheduleGameDto = {
      ...game,
      id: "espn:401",
      league: "nfl",
      leagueName: "NFL",
      home: {
        espnId: "12",
        name: "Kansas City Chiefs",
        abbr: "KC",
        logo: "https://example.test/kc.png",
      },
      away: {
        espnId: "17",
        name: "New England Patriots",
        abbr: "NE",
        logo: "https://example.test/ne.png",
      },
    };
    const dir = buildTeamDirectory([provisional, canonical]);
    const kc = dir.filter((e) => e.team.name === "Kansas City Chiefs");
    expect(kc).toHaveLength(1);
    expect(kc[0]?.team.espnId).toBe("12");
    expect(kc[0]?.team.logo).toBe("https://example.test/kc.png");
  });

  it("resets revealed scores and closes the detail sheet on profile or gateway switch while keeping hide-scores", () => {
    setSportsHideScores(true);
    const update = renderPage();

    fireEvent.click(screen.getByRole("button", { name: "Reveal scores of Penguins at Flyers" }));
    expect(screen.getByText("7")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Penguins 7, Flyers 2/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    profileId = "bob";
    update();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByText("7")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Reveal scores of Penguins at Flyers" }),
    ).toBeTruthy();

    // Also resets when switching gateways under the same profile.
    fireEvent.click(screen.getByRole("button", { name: "Reveal scores of Penguins at Flyers" }));
    expect(screen.getByText("7")).toBeTruthy();
    baseUrl = "https://tv-2.example.com";
    update();
    expect(screen.queryByText("7")).toBeNull();
  });

  it("recognizes programme and alias reminders and removes all matches without double-toggling", () => {
    schedule.game = {
      ...game,
      state: "pre",
      startUtc: "2026-12-21T21:00:00Z",
      aliases: ["prog:alias-1"],
    };
    live.update = { state: "pre" };
    channels = [channel(0, "linear", "ESPN")];
    const matchA: UserReminderDto = {
      kind: "game",
      refId: "g1",
      channelId: "100",
      startUtc: schedule.game.startUtc,
      title: schedule.game.title,
    };
    const matchB: UserReminderDto = {
      kind: "programme",
      refId: "prog:alias-1",
      channelId: "100",
      startUtc: schedule.game.startUtc,
      title: schedule.game.title,
    };
    reminders = [matchA, matchB, matchA];
    toggleReminder.mockImplementation(
      (
        target: UserReminderDto,
        options?: { onSuccess?: (data: { etag: string; reminders: UserReminderDto[] }) => void },
      ) => {
        reminders = reminders.filter(
          (item) => !(item.kind === target.kind && item.refId === target.refId),
        );
        options?.onSuccess?.({ etag: "r2", reminders });
      },
    );

    renderPage();
    fireEvent.click(screen.getByRole("button", { name: "Remove reminder" }));
    expect(toggleReminder.mock.calls.map((call) => call[0])).toEqual([matchA, matchB]);
  });
});
