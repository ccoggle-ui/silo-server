// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addFollow, fetchFollows, GatewayProblemError, removeFollow } from "../api/gatewayClient";
import { liveTvKeys, useToggleLiveTvFollow } from "../api/queries";

vi.mock("../api/gatewayClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/gatewayClient")>()),
  addFollow: vi.fn(),
  fetchFollows: vi.fn(),
  removeFollow: vi.fn(),
}));

const baseUrl = "http://silo.lan:8996/livetv";
const penguins = { teamKey: "pit", league: "nhl" };

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useToggleLiveTvFollow(baseUrl), { wrapper });
  return { queryClient, toggle: () => act(() => result.current.mutateAsync(penguins)) };
}

describe("useToggleLiveTvFollow", () => {
  beforeEach(() => {
    vi.mocked(addFollow).mockReset();
    vi.mocked(fetchFollows).mockReset();
    vi.mocked(removeFollow).mockReset();
  });

  it("stores the new follows and invalidates schedule, teams, and team pages", async () => {
    const { queryClient, toggle } = setup();
    const scheduleKey = liveTvKeys.sportsSchedule(baseUrl, { date: "2026-12-21" });
    const teamsKey = liveTvKeys.sportsTeams(baseUrl);
    const teamPageKey = liveTvKeys.sportsTeam(baseUrl, "nhl", "16", "America/New_York");
    queryClient.setQueryData(liveTvKeys.follows(baseUrl), { etag: '"f1"', follows: [] });
    queryClient.setQueryData(scheduleKey, { games: [] });
    queryClient.setQueryData(teamsKey, { leagues: [] });
    queryClient.setQueryData(teamPageKey, { team: { id: "16" }, channels: [], games: [] });
    const updated = { etag: '"f2"', follows: [penguins] };
    vi.mocked(addFollow).mockResolvedValueOnce(updated);

    await toggle();

    expect(addFollow).toHaveBeenCalledWith(baseUrl, penguins, '"f1"');
    expect(queryClient.getQueryData(liveTvKeys.follows(baseUrl))).toEqual(updated);
    expect(queryClient.getQueryState(scheduleKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(teamsKey)?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(teamPageKey)?.isInvalidated).toBe(true);
  });

  it("uses a fresh etag on the next attempt after a 412", async () => {
    const { queryClient, toggle } = setup();
    queryClient.setQueryData(liveTvKeys.follows(baseUrl), { etag: '"old"', follows: [] });
    vi.mocked(addFollow)
      .mockRejectedValueOnce(new GatewayProblemError({ status: 412 }))
      .mockResolvedValueOnce({ etag: '"f3"', follows: [penguins] });
    vi.mocked(fetchFollows).mockResolvedValueOnce({ etag: '"fresh"', follows: [] });

    await expect(toggle()).rejects.toMatchObject({ status: 412 });
    await toggle();

    expect(addFollow).toHaveBeenLastCalledWith(baseUrl, penguins, '"fresh"');
  });

  it("resyncs instead of failing when the follow was already removed", async () => {
    const { queryClient, toggle } = setup();
    queryClient.setQueryData(liveTvKeys.follows(baseUrl), { etag: '"f1"', follows: [penguins] });
    vi.mocked(removeFollow).mockRejectedValueOnce(new GatewayProblemError({ status: 404 }));
    const synced = { etag: '"f4"', follows: [] };
    vi.mocked(fetchFollows).mockResolvedValueOnce(synced);

    await toggle();

    expect(queryClient.getQueryData(liveTvKeys.follows(baseUrl))).toEqual(synced);
  });
});
