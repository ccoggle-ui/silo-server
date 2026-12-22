// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { OddsLineDto, ScheduleGameDto, SportsGameChannelDto } from "../api/types";

const NOW = Date.parse("2026-12-21T20:00:00Z");

const game: ScheduleGameDto = {
  id: "g1",
  aliases: [],
  sport: "football",
  league: "nfl",
  leagueName: "NFL",
  kind: "matchup",
  title: "Patriots at Chiefs",
  away: {
    espnId: "17",
    name: "New England Patriots",
    shortName: "Patriots",
    abbr: "NE",
    record: "11-4",
    score: 24,
  },
  home: { name: "Kansas City Chiefs", shortName: "Chiefs", abbr: "KC", record: "9-6", score: 31 },
  day: "2026-12-21",
  startUtc: "2026-12-21T18:00:00Z",
  state: "in",
  detail: "4:12 - 3rd",
  followed: false,
  channelCount: 2,
  onNow: true,
  availability: "now",
};

function channel(
  idx: number,
  source: string,
  name: string,
  rest: Partial<SportsGameChannelDto> = {},
): SportsGameChannelDto {
  return {
    idx,
    id: `main:${100 + idx}`,
    num: 7000 + idx,
    name,
    source,
    title: "",
    onNow: false,
    confirmed: true,
    ...rest,
  };
}

let features: string[] = [];
let channels: SportsGameChannelDto[] = [];
let odds: OddsLineDto | undefined;
const toggleFollow = vi.fn();

vi.mock("../api/queries", async (importOriginal) => {
  const idleQuery = () => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() });
  const team = (id: string, name: string, abbr: string) => ({
    id,
    league: "nfl",
    name,
    shortName: name.split(" ").at(-1),
    abbr,
    location: "",
    followed: false,
    channelCount: 1,
  });
  return {
    ...(await importOriginal<typeof import("../api/queries")>()),
    useLiveTvAccess: () => ({ baseUrl: "https://tv.example.com", me: { features } }),
    useSportsGameDetail: () => ({ ...idleQuery(), data: { game, channels, broadcasts: [] } }),
    useSportsGameEnrichment: () => ({
      ...idleQuery(),
      data: { injuries: { state: "ok", teams: [] }, odds: { state: "ok", line: odds } },
    }),
    useSportsTeams: () => ({
      ...idleQuery(),
      data: {
        leagues: [
          {
            id: "nfl",
            name: "NFL",
            teams: [
              team("17", "New England Patriots", "NE"),
              team("12", "Kansas City Chiefs", "KC"),
            ],
          },
        ],
      },
    }),
    useLiveTvReminders: idleQuery,
    useToggleLiveTvReminder: () => ({ isPending: false, mutate: vi.fn() }),
    useLiveTvFollows: () => ({
      ...idleQuery(),
      data: { etag: "1", follows: [{ league: "nfl", teamKey: "17" }] },
    }),
    useToggleLiveTvFollow: () => ({ isPending: false, mutate: toggleFollow }),
  };
});

import { SportsGameDetailSheet } from "../components/SportsGameDetailSheet";

function Probe() {
  const { pathname, state } = useLocation();
  return <output>{JSON.stringify({ pathname, state })}</output>;
}

function Harness({ hideScores }: { hideScores: boolean }) {
  const [isRevealed, setIsRevealed] = useState(false);
  return (
    <SportsGameDetailSheet
      open
      onOpenChange={vi.fn()}
      baseUrl="https://tv.example.com"
      tz="UTC"
      game={game}
      nowMs={NOW}
      hideScores={hideScores}
      isRevealed={isRevealed}
      onRevealedChange={(_, revealed) => setIsRevealed(revealed)}
    />
  );
}

function renderSheet({ hideScores = false } = {}) {
  render(
    <MemoryRouter initialEntries={["/tv/sports"]}>
      <Routes>
        <Route path="/tv/sports" element={<Harness hideScores={hideScores} />} />
        <Route path="*" element={<Probe />} />
      </Routes>
    </MemoryRouter>,
  );
}

function linkNames(region: string) {
  return within(screen.getByRole("region", { name: region }))
    .getAllByRole("link")
    .map((link) => link.getAttribute("aria-label"));
}

describe("SportsGameDetailSheet", () => {
  beforeEach(() => {
    features = ["sports.teams", "sports.teamChannels"];
    channels = [];
    odds = undefined;
    toggleFollow.mockClear();
  });

  it("lists the channels by kind, each in tune order", () => {
    channels = [
      channel(4, "team", "Chiefs TV"),
      channel(3, "linear", "NBC"),
      channel(1, "linear", "FOX 4"),
      channel(2, "teamarr", "NE @ KC"),
      channel(5, "epg", "Sports Bar"),
    ];
    renderSheet();
    const headings = within(screen.getByRole("region", { name: "Watch on" })).getAllByRole(
      "heading",
    );
    expect(headings.map((heading) => heading.textContent)).toEqual([
      "Game channels",
      "Networks",
      "Team channels",
      "Other channels",
    ]);
    expect(linkNames("Networks")).toEqual([
      expect.stringMatching(/^Watch FOX 4,/),
      expect.stringMatching(/^Watch NBC,/),
    ]);
  });

  it("lists all channels of one kind on request and moves focus to the first new one", () => {
    channels = [
      ...Array.from({ length: 9 }, (_, idx) => channel(idx, "team", `Team ${idx}`)),
      ...Array.from({ length: 7 }, (_, idx) => channel(20 + idx, "linear", `Network ${idx}`)),
    ];
    renderSheet();
    expect(linkNames("Team channels")).toHaveLength(6);

    fireEvent.click(screen.getByRole("button", { name: "All 9 channels, Team channels" }));
    expect(linkNames("Team channels")).toHaveLength(9);
    expect(linkNames("Networks")).toHaveLength(6);
    expect(document.activeElement?.getAttribute("aria-label")).toMatch(/^Watch Team 6,/);

    fireEvent.click(screen.getByRole("button", { name: "Show fewer, Team channels" }));
    expect(linkNames("Team channels")).toHaveLength(6);
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "All 9 channels, Team channels" }),
    );
  });

  it("marks only unconfirmed channels as expected", () => {
    channels = [
      channel(0, "linear", "FOX 4"),
      channel(1, "linear", "NBC", { confirmed: false, onNow: true }),
    ];
    renderSheet();
    const [fox, nbc] = linkNames("Networks");
    expect(fox).not.toMatch(/Expected/);
    expect(nbc).toMatch(/Expected/);
    expect(nbc).not.toMatch(/On now/);
  });

  it("gives the player the game, its channels and the chosen one", () => {
    channels = [channel(0, "teamarr", "NE @ KC"), channel(1, "linear", "FOX 4")];
    renderSheet();
    fireEvent.click(screen.getByRole("link", { name: /^Watch FOX 4/ }));
    expect(JSON.parse(screen.getByRole("status").textContent ?? "")).toMatchObject({
      pathname: "/tv/watch/101",
      state: {
        sportsWatch: {
          gameTitle: "Patriots at Chiefs",
          currentChannelId: "main:101",
          targets: [{ channelId: "main:100" }, { channelId: "main:101" }],
        },
      },
    });
  });

  it("does not link a channel the web player cannot open", () => {
    channels = [channel(0, "linear", "FOX 4", { id: "main:abc" })];
    renderSheet();
    const button = screen.getByRole("button", { name: /^Watch FOX 4/ });
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(screen.queryByRole("link", { name: /FOX 4/ })).toBeNull();
  });

  it("shows nothing of a hidden score until it is revealed", () => {
    odds = { provider: "ESPN BET", details: "KC -9.5", asOfUtc: "2026-12-21T19:45:00Z" };
    renderSheet({ hideScores: true });
    expect(document.body.textContent).not.toMatch(/24|31|4:12|3rd|11-4|9-6|-9\.5/);

    fireEvent.click(screen.getByRole("button", { name: /^Reveal scores of/ }));
    const text = document.body.textContent;
    for (const revealed of ["24", "31", "4:12", "3rd", "11-4", "KC -9.5"]) {
      expect(text).toContain(revealed);
    }
  });

  it("keeps the odds from before the game while scores are hidden", () => {
    odds = { provider: "ESPN BET", details: "KC -3", asOfUtc: "2026-12-21T17:00:00Z" };
    renderSheet({ hideScores: true });
    expect(screen.getByText("KC -3")).toBeTruthy();
  });

  it("links teams to their pages, by id or by name", () => {
    renderSheet();
    expect(screen.getByRole("link", { name: "Patriots" }).getAttribute("href")).toBe(
      "/tv/sports/teams/nfl/17",
    );
    expect(screen.getByRole("link", { name: "Chiefs" }).getAttribute("href")).toBe(
      "/tv/sports/teams/nfl/12",
    );
  });

  it("does not link teams when the gateway has no team pages", () => {
    features = [];
    renderSheet();
    expect(screen.queryByRole("link", { name: "Patriots" })).toBeNull();
  });

  it("follows a team of the game", () => {
    renderSheet();
    expect(
      screen.getByRole("button", { name: "Following Patriots" }).getAttribute("aria-pressed"),
    ).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Follow Chiefs" }));
    expect(toggleFollow.mock.calls[0]?.[0]).toEqual({
      league: "nfl",
      teamKey: "kansas city chiefs",
    });
  });
});
