// SPDX-License-Identifier: AGPL-3.0-or-later
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GatewayProblemError } from "../api/gatewayClient";
import type {
  FollowedTeamDto,
  ScheduleGameDto,
  SportsTeamDto,
  SportsTeamPageResponse,
} from "../api/types";
import { setSportsHideScores } from "../player/recordingPlayback";

function team(league: string, id: string, name: string, abbr: string): SportsTeamDto {
  return {
    id,
    league,
    name,
    shortName: name.split(" ").at(-1) ?? name,
    abbr,
    location: name.split(" ").slice(0, -1).join(" "),
    followed: false,
    channelCount: 2,
  };
}

const chiefs = team("nfl", "12", "Kansas City Chiefs", "KC");
const patriots = team("nfl", "17", "New England Patriots", "NE");
const canadiens = team("nhl", "10", "Montréal Canadiens", "MTL");

function game(id: string, startsInHours: number, rest: Partial<ScheduleGameDto> = {}) {
  const start = new Date(Date.now() + startsInHours * 3_600_000).toISOString();
  return {
    id,
    aliases: [],
    sport: "football",
    league: "nfl",
    leagueName: "NFL",
    kind: "matchup",
    title: "Patriots at Chiefs",
    away: { espnId: "17", name: patriots.name, shortName: "Patriots", abbr: "NE", score: 24 },
    home: { espnId: "12", name: chiefs.name, shortName: "Chiefs", abbr: "KC", score: 31 },
    day: start.slice(0, 10),
    startUtc: start,
    state: "pre",
    followed: false,
    channelCount: 0,
    onNow: false,
    availability: "none",
    ...rest,
  } satisfies ScheduleGameDto;
}

let me: { features: string[] } | undefined;
let baseUrl = "https://tv.example.com";
let profileId = "alice";
let follows: FollowedTeamDto[] = [];
let teamPage: SportsTeamPageResponse | undefined;
let teamError: Error | null = null;
const toggleFollow = vi.fn();
const refetchTeam = vi.fn();

vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: { id: profileId } }),
}));

vi.mock("../api/queries", async (importOriginal) => {
  const idleQuery = () => ({
    data: undefined as unknown,
    error: null as Error | null,
    failureReason: null,
    dataUpdatedAt: 0,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  });
  return {
    ...(await importOriginal<typeof import("../api/queries")>()),
    useLiveTvAccess: () => ({ baseUrl, me }),
    useSportsTeams: () => ({
      ...idleQuery(),
      data: {
        leagues: [
          { id: "nfl", name: "NFL", teams: [patriots, chiefs] },
          { id: "nhl", name: "NHL", teams: [canadiens] },
        ],
      },
    }),
    useSportsTeam: () => ({
      ...idleQuery(),
      data: teamPage,
      error: teamError,
      isError: teamError !== null,
      refetch: refetchTeam,
    }),
    useSportsSchedule: idleQuery,
    useSportsLive: idleQuery,
    useSportsGameDetail: idleQuery,
    useSportsGameEnrichment: idleQuery,
    useLiveTvReminders: idleQuery,
    useToggleLiveTvReminder: () => ({ isPending: false, mutate: vi.fn() }),
    useLiveTvFollows: () => ({ ...idleQuery(), data: { etag: "1", follows } }),
    useToggleLiveTvFollow: () => ({ isPending: false, mutate: toggleFollow }),
  };
});

import { SportsTeamPage } from "../pages/SportsTeamPage";
import { SportsTeamsPage } from "../pages/SportsTeamsPage";

function LocationProbe() {
  const { pathname, search, state } = useLocation();
  return <output data-testid="location">{JSON.stringify({ pathname, search, state })}</output>;
}

function location() {
  return JSON.parse(screen.getByTestId("location").textContent ?? "");
}

function renderAt(path: string) {
  const ui = () => (
    <MemoryRouter initialEntries={[path]}>
      <LocationProbe />
      <Routes>
        <Route path="/tv/sports/teams" element={<SportsTeamsPage />} />
        <Route path="/tv/sports/teams/:league/:teamId" element={<SportsTeamPage />} />
        <Route path="*" element={null} />
      </Routes>
    </MemoryRouter>
  );
  const { rerender } = render(ui());
  return () => rerender(ui());
}

beforeEach(() => {
  window.localStorage.clear();
  setSportsHideScores(false);
  me = { features: ["sports.teams", "sports.teamChannels"] };
  baseUrl = "https://tv.example.com";
  profileId = "alice";
  follows = [];
  teamPage = undefined;
  teamError = null;
  toggleFollow.mockClear();
  refetchTeam.mockClear();
});

describe.each(["/tv/sports/teams", "/tv/sports/teams/nfl/12"])("access to %s", (path) => {
  it("leads back to Sports without team pages, once access is known", () => {
    me = undefined;
    const update = renderAt(path);
    expect(location().pathname).toBe(path);

    me = { features: [] };
    update();
    expect(location().pathname).toBe("/tv/sports");
  });
});

describe("SportsTeamsPage", () => {
  it("links a team to its page and follows it with a separate button", () => {
    renderAt("/tv/sports/teams");
    const link = screen.getByRole("link", { name: /Kansas City Chiefs/ });
    expect(link.getAttribute("href")).toBe("/tv/sports/teams/nfl/12");
    expect(within(link).queryByRole("button")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Follow Kansas City Chiefs" }));
    expect(toggleFollow.mock.calls[0]?.[0]).toEqual({ league: "nfl", teamKey: "12" });
    expect(location().pathname).toBe("/tv/sports/teams");
  });

  it("opens the league of the address and keeps a new choice there", async () => {
    renderAt("/tv/sports/teams?league=nhl");
    expect(screen.getByRole("link", { name: /Canadiens/ })).toBeTruthy();

    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: "NHL" }));
    await user.keyboard("{ArrowLeft}");
    await waitFor(() => {
      expect(screen.getByRole("tab", { name: "NFL" })).toHaveAttribute("aria-selected", "true");
      expect(location().search).toBe("?league=nfl");
    });
    expect(screen.queryByRole("link", { name: /Canadiens/ })).toBeNull();
  });

  it("filters by name and points to matches in another league", () => {
    renderAt("/tv/sports/teams");
    const filter = screen.getByRole("searchbox", { name: "Filter teams by name" });
    fireEvent.change(filter, { target: { value: "patri" } });
    expect(screen.queryByRole("link", { name: /Chiefs/ })).toBeNull();
    expect(screen.getByRole("link", { name: /Patriots/ })).toBeTruthy();

    fireEvent.change(filter, { target: { value: "montreal" } });
    fireEvent.click(screen.getByRole("button", { name: "NHL (1)" }));
    expect(screen.getByRole("link", { name: /Canadiens/ })).toBeTruthy();
    expect(document.activeElement).toBe(filter);
  });

  it("lists follows outside the catalogue and unfollows them without losing focus", () => {
    const college = { league: "college-football", teamKey: "texas longhorns" };
    follows = [{ league: "nfl", teamKey: "12" }, college];
    const update = renderAt("/tv/sports/teams");
    const others = screen.getByRole("region", { name: "Other teams you follow" });
    expect(within(others).getAllByRole("listitem")).toHaveLength(1);

    const button = within(others).getByRole("button", { name: /^Unfollow texas longhorns$/i });
    button.focus();
    fireEvent.click(button);
    expect(toggleFollow.mock.calls[0]?.[0]).toEqual(college);

    follows = [{ league: "nfl", teamKey: "12" }];
    update();
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute("aria-label")).toMatch(/^Follow texas longhorns$/i);

    // Switching profile clears kept unfollowed teams.
    profileId = "bob";
    update();
    expect(screen.queryByRole("region", { name: "Other teams you follow" })).toBeNull();
  });

  it("opens the teams from upcoming games", () => {
    renderAt("/tv/sports/teams");
    fireEvent.click(screen.getByRole("button", { name: "Teams from upcoming games" }));
    expect(screen.getByRole("dialog", { name: "My teams" })).toBeTruthy();
  });
});

describe("SportsTeamPage", () => {
  const channels = [
    { id: "main:501", num: 501, name: "NFL: Kansas City Chiefs" },
    { id: "main:502", num: 502, name: "KC Local", label: "FOX (WDAF)" },
  ];

  it("plays a team channel with the other ones as alternatives", () => {
    teamPage = { team: chiefs, channels, games: [] };
    renderAt("/tv/sports/teams/nfl/12");
    expect(document.title).toContain("Kansas City Chiefs");
    fireEvent.click(screen.getByRole("link", { name: /^Watch KC Local/ }));
    expect(location()).toMatchObject({
      pathname: "/tv/watch/502",
      state: {
        sportsWatch: {
          gameTitle: "Kansas City Chiefs",
          currentChannelId: "main:502",
          targets: [{ channelId: "main:501" }, { channelId: "main:502" }],
        },
      },
    });
  });

  it("puts the live game first and hides its score until revealed", () => {
    setSportsHideScores(true);
    teamPage = {
      team: chiefs,
      channels,
      games: [game("next", 48), game("live", -1, { state: "in", detail: "4:12 - 3rd" })],
    };
    renderAt("/tv/sports/teams/nfl/12");
    const regions = screen.getAllByRole("region").map((region) => {
      const heading = within(region).queryAllByRole("heading")[0];
      return heading?.textContent;
    });
    expect(regions).toEqual(["Live now", "Channels", "Upcoming games"]);
    expect(document.body.textContent).not.toMatch(/4:12|3rd|31/);

    fireEvent.click(screen.getByRole("button", { name: /^Reveal scores of/ }));
    expect(document.body.textContent).toMatch(/4:12/);
    expect(document.body.textContent).toMatch(/31/);
  });

  it("still shows the games of a team without channels, and opens their details", () => {
    teamPage = { team: chiefs, channels: [], games: [game("next", 48)] };
    renderAt("/tv/sports/teams/nfl/12");
    expect(screen.getByText("No team channel on this server")).toBeTruthy();
    const upcoming = within(screen.getByRole("region", { name: "Upcoming games" }));
    fireEvent.click(upcoming.getByRole("button", { name: /Patriots at Kansas City Chiefs/ }));
    expect(screen.getByRole("dialog", { name: "Patriots at Chiefs" })).toBeTruthy();
  });

  it("says when the team is unknown and leads back to its league", () => {
    teamError = new GatewayProblemError({ status: 404 });
    renderAt("/tv/sports/teams/nfl/999");
    expect(screen.getByText("Team not found")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to Teams" }).getAttribute("href")).toBe(
      "/tv/sports/teams?league=nfl",
    );
  });

  it("offers a retry when the team could not be loaded", () => {
    teamError = new Error("Gateway unreachable");
    renderAt("/tv/sports/teams/nfl/12");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetchTeam).toHaveBeenCalledOnce();
  });

  it("drops duplicate channel ids on the team page, keeping the first", () => {
    teamPage = {
      team: chiefs,
      channels: [
        { id: "main:501", num: 501, name: "First Feed" },
        { id: "main:501", num: 999, name: "Duplicate Feed" },
        { id: "main:502", num: 502, name: "Second Feed" },
      ],
      games: [],
    };
    renderAt("/tv/sports/teams/nfl/12");
    const links = within(screen.getByRole("region", { name: "Channels" })).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("aria-label"))).toEqual([
      expect.stringMatching(/^Watch First Feed,/),
      expect.stringMatching(/^Watch Second Feed,/),
    ]);
  });

  it("resets revealed scores and closes the detail sheet on profile or gateway switch", () => {
    setSportsHideScores(true);
    teamPage = {
      team: chiefs,
      channels,
      games: [game("live", -1, { state: "in", detail: "4:12 - 3rd" })],
    };
    const update = renderAt("/tv/sports/teams/nfl/12");
    fireEvent.click(screen.getByRole("button", { name: /^Reveal scores of/ }));
    expect(document.body.textContent).toMatch(/31/);
    fireEvent.click(screen.getByRole("button", { name: /Patriots 24, Kansas City Chiefs 31/ }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    profileId = "bob";
    update();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.body.textContent).not.toMatch(/4:12|3rd|31/);

    fireEvent.click(screen.getByRole("button", { name: /^Reveal scores of/ }));
    expect(document.body.textContent).toMatch(/31/);
    baseUrl = "https://tv-2.example.com";
    update();
    expect(document.body.textContent).not.toMatch(/31/);
  });
});
