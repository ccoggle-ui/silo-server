// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  addFollow,
  clearGatewayEtagCache,
  deleteHlsSession,
  deleteRecording,
  deleteReminder,
  fetchChannels,
  fetchFollows,
  fetchGuideChunk,
  fetchNow,
  fetchSportsGameDetail,
  fetchSportsSchedule,
  fetchSportsTeam,
  fetchSportsTeams,
  GatewayProblemError,
  issueHlsStream,
  playRecording,
  removeFollow,
  stopRecording,
} from "../api/gatewayClient";

const mocks = vi.hoisted(() => ({
  token: "token-1" as string | null,
  authContextVersion: 1,
  sessionCurrent: true,
  bootstrapAccessToken: vi.fn<() => Promise<boolean>>(),
  refreshAuthentication: vi.fn<() => Promise<boolean>>(),
}));

vi.mock("@/api/client", () => ({
  getAccessToken: () => mocks.token,
  bootstrapAccessToken: () => mocks.bootstrapAccessToken(),
  refreshAuthentication: () => mocks.refreshAuthentication(),
  captureSessionIdentity: () => ({
    authContextVersion: mocks.authContextVersion,
    serverOrigin: "http://silo.lan",
  }),
  isSessionIdentityCurrent: () => mocks.sessionCurrent,
}));

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("gatewayClient", () => {
  const baseUrl = "http://silo.lan:8996/livetv";

  beforeEach(() => {
    clearGatewayEtagCache();
    mocks.token = "token-1";
    mocks.authContextVersion = 1;
    mocks.sessionCurrent = true;
    mocks.bootstrapAccessToken.mockReset();
    mocks.refreshAuthentication.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("refreshes authentication once on 401 and retries with the new token", async () => {
    mocks.refreshAuthentication.mockImplementationOnce(async () => {
      mocks.token = "token-2";
      return true;
    });

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ code: "invalid_credential" }, 401))
      .mockResolvedValueOnce(jsonResponse({ etag: '"c1"', groups: [], channels: [] }, 200));

    const result = await fetchChannels(baseUrl);
    expect(result.etag).toBe('"c1"');
    expect(mocks.refreshAuthentication).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer token-1",
    );
    expect(new Headers(fetchSpy.mock.calls[1]?.[1]?.headers).get("Authorization")).toBe(
      "Bearer token-2",
    );
  });

  it("does not retry a second time after a refreshed 401", async () => {
    mocks.refreshAuthentication.mockImplementationOnce(async () => {
      mocks.token = "token-2";
      return true;
    });

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ code: "invalid_credential" }, 401))
      .mockResolvedValueOnce(jsonResponse({ code: "invalid_credential" }, 401));

    await expect(fetchChannels(baseUrl)).rejects.toMatchObject({
      name: "GatewayProblemError",
      status: 401,
      code: "invalid_credential",
    });
    expect(mocks.refreshAuthentication).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it("caches ETags for /api/v1/channels and returns cached body on 304", async () => {
    const payload = {
      etag: '"ch-v1"',
      groups: [{ id: 1, name: "News", order: 0 }],
      channels: [{ id: 10, number: 2, name: "Channel Two", groupId: 1 }],
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(payload, 200, { ETag: '"ch-v1"' }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));

    const first = await fetchChannels(baseUrl);
    const second = await fetchChannels(baseUrl);

    expect(first).toEqual(payload);
    expect(second).toEqual(payload);
    expect(new Headers(fetchSpy.mock.calls[1]?.[1]?.headers).get("If-None-Match")).toBe('"ch-v1"');
  });

  it("caches ETags for /api/v1/guide and enforces 400 channel limit", async () => {
    const guidePayload = {
      programmes: { "1": [] },
      stale: false,
    };

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(guidePayload, 200, { ETag: '"g-v1"' }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));

    const params = {
      start: "2026-12-21T20:00:00Z",
      end: "2026-12-21T22:00:00Z",
      channelIds: [1, 2],
    };

    expect(await fetchGuideChunk(baseUrl, params)).toEqual(guidePayload);
    expect(await fetchGuideChunk(baseUrl, params)).toEqual(guidePayload);
    expect(new Headers(fetchSpy.mock.calls[1]?.[1]?.headers).get("If-None-Match")).toBe('"g-v1"');

    const tooMany = Array.from({ length: 401 }, (_, i) => i + 1);
    await expect(fetchGuideChunk(baseUrl, { ...params, channelIds: tooMany })).rejects.toThrow(
      /400/,
    );
  });

  it("does not cache ETags for /api/v1/now", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonResponse({ asOf: "2026-12-21T20:00:00Z", channels: {} }, 200, { ETag: '"now-1"' }),
      )
      .mockResolvedValueOnce(jsonResponse({ asOf: "2026-12-21T20:01:00Z", channels: {} }, 200));

    await fetchNow(baseUrl, [1, 2]);
    await fetchNow(baseUrl, [1, 2]);
    expect(new Headers(fetchSpy.mock.calls[1]?.[1]?.headers).get("If-None-Match")).toBeNull();
  });

  it("parses 429 stream limit reasons and Retry-After headers", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ reason: "group_limit_reached" }, 429, { "Retry-After": "4" }),
    );

    let caught: unknown;
    try {
      await issueHlsStream(baseUrl, 42, "aac");
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(GatewayProblemError);
    expect(caught).toMatchObject({
      status: 429,
      reason: "group_limit_reached",
      retryAfterMs: 4_000,
    });
  });

  it("uses query parameters for DELETE /api/v1/me/reminders", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse({ etag: '"r1"', reminders: [] }, 200));

    await deleteReminder(baseUrl, "programme", "prog-123");

    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe(`${baseUrl}/api/v1/me/reminders?kind=programme&refId=prog-123`);
    expect(init?.method).toBe("DELETE");
  });

  it("omits Authorization header and swallows errors in deleteHlsSession", async () => {
    const hlsUrl = `${baseUrl}/hls/abc123/index.m3u8`;
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockRejectedValueOnce(new TypeError("offline"));

    await expect(deleteHlsSession(hlsUrl, { keepalive: true })).resolves.toBe(true);
    expect(fetchSpy.mock.calls[0]?.[0]).toBe(hlsUrl);
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe("DELETE");
    expect(fetchSpy.mock.calls[0]?.[1]?.keepalive).toBe(true);
    expect(new Headers(fetchSpy.mock.calls[0]?.[1]?.headers).get("Authorization")).toBeNull();

    await expect(deleteHlsSession(hlsUrl, { keepalive: true })).resolves.toBe(false);
  });

  it("resolves deleteRecording on an empty 204 response", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    await expect(deleteRecording(baseUrl, "main:7/a")).resolves.toBeUndefined();

    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe(`${baseUrl}/api/v1/recordings/main%3A7%2Fa`);
    expect(init?.method).toBe("DELETE");
  });

  it("posts to the stop route and reports a recording that is not running", async () => {
    const stopped = { id: "main:7/a", status: "stopped" };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(stopped))
      .mockResolvedValueOnce(jsonResponse({ code: "recording_not_active" }, 409));

    await expect(stopRecording(baseUrl, "main:7/a")).resolves.toEqual(stopped);
    const [url, init] = fetchSpy.mock.calls[0] ?? [];
    expect(url).toBe(`${baseUrl}/api/v1/recordings/main%3A7%2Fa/stop`);
    expect(init?.method).toBe("POST");

    await expect(stopRecording(baseUrl, "main:7/a")).rejects.toMatchObject({
      status: 409,
      code: "recording_not_active",
    });
  });

  it("requests a playback variant only when one is given", async () => {
    const payload = {
      url: `${baseUrl}/rec/tok`,
      token: "tok",
      kind: "fmp4",
      expiresAt: "2026-12-21T20:05:00Z",
      variant: "aac",
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse(payload));

    await expect(playRecording(baseUrl, "7", "aac")).resolves.toEqual(payload);
    await playRecording(baseUrl, "7");

    expect(fetchSpy.mock.calls[0]?.[0]).toBe(`${baseUrl}/api/v1/recordings/7/play?variant=aac`);
    expect(fetchSpy.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(fetchSpy.mock.calls[1]?.[0]).toBe(`${baseUrl}/api/v1/recordings/7/play`);
  });

  it("sends If-Match when changing follows and does not cache their ETag", async () => {
    const follow = { teamKey: "pittsburgh penguins", league: "nhl" };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () =>
        jsonResponse({ etag: '"f1"', follows: [follow] }, 200, { ETag: '"f1"' }),
      );

    await fetchFollows(baseUrl);
    await fetchFollows(baseUrl);
    await addFollow(baseUrl, follow, '"f1"');
    await removeFollow(baseUrl, follow, '"f2"');

    const headersOf = (index: number) => new Headers(fetchSpy.mock.calls[index]?.[1]?.headers);
    expect(headersOf(1).get("If-None-Match")).toBeNull();

    expect(fetchSpy.mock.calls[2]?.[0]).toBe(`${baseUrl}/api/v1/me/follows`);
    expect(fetchSpy.mock.calls[2]?.[1]?.method).toBe("POST");
    expect(fetchSpy.mock.calls[2]?.[1]?.body).toBe(JSON.stringify(follow));
    expect(headersOf(2).get("If-Match")).toBe('"f1"');

    expect(fetchSpy.mock.calls[3]?.[0]).toBe(
      `${baseUrl}/api/v1/me/follows?teamKey=pittsburgh+penguins&league=nhl`,
    );
    expect(fetchSpy.mock.calls[3]?.[1]?.method).toBe("DELETE");
    expect(headersOf(3).get("If-Match")).toBe('"f2"');
  });

  it("surfaces a 412 follow conflict as a GatewayProblemError", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ code: "precondition_failed" }, 412),
    );

    await expect(
      addFollow(baseUrl, { teamKey: "pit", league: "nhl" }, '"stale"'),
    ).rejects.toMatchObject({
      name: "GatewayProblemError",
      status: 412,
      code: "precondition_failed",
    });
  });

  it("builds sports schedule and game detail URLs, omitting unset parameters", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => jsonResponse({}, 200, { ETag: '"s1"' }));

    await fetchSportsSchedule(baseUrl, { from: "2026-12-21", days: 8, tz: "America/New_York" });
    await fetchSportsSchedule(baseUrl, {});
    await fetchSportsGameDetail(baseUrl, "espn:401", "UTC");

    expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
      `${baseUrl}/api/v1/sports/schedule?from=2026-12-21&days=8&tz=America%2FNew_York`,
      `${baseUrl}/api/v1/sports/schedule`,
      `${baseUrl}/api/v1/sports/games/espn%3A401?tz=UTC`,
    ]);
  });

  it("fetches sports teams and encodes team page path parameters", async () => {
    const teamsPayload = {
      leagues: [
        {
          id: "nhl",
          name: "NHL",
          teams: [
            {
              id: "16",
              league: "nhl",
              name: "Pittsburgh Penguins",
              shortName: "Penguins",
              abbr: "PIT",
              location: "Pittsburgh",
              followed: true,
              channelCount: 2,
            },
          ],
        },
      ],
    };
    const teamPagePayload = {
      team: teamsPayload.leagues[0]!.teams[0]!,
      channels: [{ id: "main:42", num: 42, name: "SN PIT" }],
      games: [],
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(teamsPayload))
      .mockResolvedValueOnce(jsonResponse(teamPagePayload))
      .mockResolvedValueOnce(jsonResponse(teamPagePayload))
      .mockResolvedValueOnce(jsonResponse({ code: "not_found" }, 404));

    await expect(fetchSportsTeams(baseUrl)).resolves.toEqual(teamsPayload);
    await expect(
      fetchSportsTeam(baseUrl, "college football/fbs", "team:16", "America/New_York"),
    ).resolves.toEqual(teamPagePayload);
    await expect(fetchSportsTeam(baseUrl, "nhl", "16")).resolves.toEqual(teamPagePayload);
    await expect(fetchSportsTeam(baseUrl, "nhl", "999")).rejects.toMatchObject({
      name: "GatewayProblemError",
      status: 404,
      code: "not_found",
    });

    expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual([
      `${baseUrl}/api/v1/sports/teams`,
      `${baseUrl}/api/v1/sports/teams/college%20football%2Ffbs/team%3A16?tz=America%2FNew_York`,
      `${baseUrl}/api/v1/sports/teams/nhl/16`,
      `${baseUrl}/api/v1/sports/teams/nhl/999`,
    ]);
  });

  it("scopes ETag cache entries by session authContextVersion", async () => {
    const payload = {
      etag: '"ch-v1"',
      groups: [],
      channels: [],
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(payload, 200, { ETag: '"ch-v1"' }))
      .mockResolvedValueOnce(jsonResponse(payload, 200, { ETag: '"ch-v2"' }));

    await fetchChannels(baseUrl);
    mocks.authContextVersion = 2;
    await fetchChannels(baseUrl);

    expect(new Headers(fetchSpy.mock.calls[1]?.[1]?.headers).get("If-None-Match")).toBeNull();
  });

  it("caps the ETag cache at 32 entries and evicts the oldest entry", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
      jsonResponse({ programmes: {}, stale: false }, 200, {
        ETag: '"g"',
      }),
    );

    const makeParams = (idx: number) => ({
      start: "2026-12-21T20:00:00Z",
      end: "2026-12-21T22:00:00Z",
      channelIds: [idx],
    });

    for (let i = 1; i <= 33; i += 1) {
      await fetchGuideChunk(baseUrl, makeParams(i));
    }

    // Entry 1 should have been evicted when entry 33 was inserted.
    await fetchGuideChunk(baseUrl, makeParams(1));
    expect(new Headers(fetchSpy.mock.calls[33]?.[1]?.headers).get("If-None-Match")).toBeNull();

    // Entry 2 should still be cached (evicting entry 1 earlier left 2..33, then re-adding 1 evicted 2).
    // Verify entry 3 is still cached instead.
    await fetchGuideChunk(baseUrl, makeParams(3));
    expect(new Headers(fetchSpy.mock.calls[34]?.[1]?.headers).get("If-None-Match")).toBe('"g"');
  });
});
