// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ScheduleGameDto, SportsGameChannelDto, SportsLiveGameDto } from "../api/types";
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

vi.mock("../api/queries", async (importOriginal) => {
  const idleQuery = () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() });
  const idleMutation = () => ({ isPending: false, mutate: vi.fn() });
  return {
    ...(await importOriginal<typeof import("../api/queries")>()),
    useLiveTvAccess: () => ({ baseUrl: "https://tv.example.com", me: { features: [] } }),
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
    useSportsTeams: idleQuery,
    useSportsGameEnrichment: idleQuery,
    useLiveTvReminders: idleQuery,
    useLiveTvFollows: idleQuery,
    useToggleLiveTvReminder: idleMutation,
    useToggleLiveTvFollow: idleMutation,
  };
});

import { SportsHubPage } from "../pages/SportsHubPage";
import { buildTeamDirectory } from "../components/SportsTeamBadge";

function renderPage() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SportsHubPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("SportsHubPage", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(LATER) });
    window.localStorage.clear();
    setSportsHideScores(false);
    schedule = { now: EARLIER, updatedAt: 1, game };
    otherGames = [];
    channels = [];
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
    expect(document.activeElement).toBe(sheet.getByRole("heading", { name: "Watch on" }));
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
});
