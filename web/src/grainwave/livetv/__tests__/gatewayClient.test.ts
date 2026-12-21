// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearGatewayEtagCache,
  deleteHlsSession,
  deleteReminder,
  fetchChannels,
  fetchGuideChunk,
  fetchNow,
  GatewayProblemError,
  issueHlsStream,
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
