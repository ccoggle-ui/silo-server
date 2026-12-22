// SPDX-License-Identifier: AGPL-3.0-or-later
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ScheduleGameDto, SportsLiveGameDto } from "../api/types";
import { setSportsHideScores } from "../player/recordingPlayback";

const EARLIER = "2026-12-21T20:00:00Z";
const LATER = "2026-12-21T20:00:30Z";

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
  day: "2026-12-21",
  startUtc: "2026-12-21T17:00:00Z",
  state: "in",
  followed: false,
  channelCount: 0,
  onNow: false,
  availability: "none",
};

let schedule = { now: EARLIER, updatedAt: 1, game };
let live: { now: string; updatedAt: number; update: Partial<SportsLiveGameDto> };

vi.mock("../api/queries", () => {
  const idleQuery = () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() });
  const idleMutation = () => ({ isPending: false, mutate: vi.fn() });
  return {
    useLiveTvAccess: () => ({ baseUrl: "https://tv.example.com" }),
    useSportsSchedule: () => ({
      ...idleQuery(),
      data: { now: schedule.now, sports: [], games: [schedule.game] },
      dataUpdatedAt: schedule.updatedAt,
    }),
    useSportsLive: () => ({
      ...idleQuery(),
      data: { now: live.now, games: [{ id: "g1", state: "in", ...live.update }] },
      dataUpdatedAt: live.updatedAt,
    }),
    useSportsCalendar: idleQuery,
    useSportsGameDetail: idleQuery,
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
    <MemoryRouter>
      <SportsHubPage />
    </MemoryRouter>,
  );
}

describe("SportsHubPage", () => {
  beforeEach(() => {
    window.localStorage.clear();
    schedule = { now: EARLIER, updatedAt: 1, game };
    live = { now: LATER, updatedAt: 2, update: { awayScore: 7 } };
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

  it.each(["post", "canceled", "postponed"])("keeps a %s game finished", (state) => {
    schedule.game = { ...game, state };
    renderPage();
    expect(screen.getByRole("region", { name: "Final" })).toBeTruthy();
    expect(screen.queryByText("7")).toBeNull();
  });

  it("hides records of finished games on the tile and in the sheet while scores are hidden", () => {
    setSportsHideScores(true);
    schedule.game = { ...game, state: "post" };
    renderPage();
    const tile = within(screen.getByRole("region", { name: "Final" })).getByRole("button");
    expect(screen.queryByText("20-10-3")).toBeNull();

    fireEvent.click(tile);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByText("20-10-3")).toBeNull();
  });

  it("keeps records of upcoming games while scores are hidden", () => {
    setSportsHideScores(true);
    schedule.game = { ...game, state: "pre" };
    live.update = { state: "pre" };
    renderPage();
    expect(screen.getByText("20-10-3")).toBeTruthy();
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
