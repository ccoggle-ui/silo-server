// @vitest-environment node
// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  discoverGatewayBaseUrl,
  GATEWAY_URL_STORAGE_KEY,
  getSavedGatewayUrl,
  isAllowedGatewayUrlForOrigin,
  normalizeGatewayBaseUrl,
  probeGatewayHealth,
  resolveGatewayMediaUrl,
  setSavedGatewayUrl,
} from "../api/discovery";

const storageMap = new Map<string, string>();
const mockLocalStorage = {
  getItem: (key: string) => storageMap.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storageMap.set(key, value);
  },
  removeItem: (key: string) => {
    storageMap.delete(key);
  },
  clear: () => {
    storageMap.clear();
  },
};

function setWindowLocation(href: string) {
  const url = new URL(href);
  vi.stubGlobal("window", {
    localStorage: mockLocalStorage,
    location: {
      href: url.href,
      origin: url.origin,
      protocol: url.protocol,
      hostname: url.hostname,
      pathname: url.pathname,
    },
  });
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function htmlResponse(html = "<!doctype html><html></html>", status = 200) {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

describe("discovery", () => {
  beforeEach(() => {
    storageMap.clear();
    setWindowLocation("http://silo.lan:8095/");
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("normalizes valid gateway URLs and rejects invalid ones", () => {
    expect(normalizeGatewayBaseUrl("https://tv.example.com/livetv///")).toBe(
      "https://tv.example.com/livetv",
    );
    expect(normalizeGatewayBaseUrl("http://192.168.1.10:8996/")).toBe("http://192.168.1.10:8996");
    expect(normalizeGatewayBaseUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeGatewayBaseUrl("https://user:pass@tv.example.com/livetv")).toBeNull();
    expect(normalizeGatewayBaseUrl("https://tv.example.com/livetv?foo=bar")).toBeNull();
    expect(normalizeGatewayBaseUrl("")).toBeNull();
  });

  it("enforces mixed-content protection for https pages", () => {
    expect(isAllowedGatewayUrlForOrigin("http://silo.lan:8996/livetv", "https:")).toBe(false);
    expect(isAllowedGatewayUrlForOrigin("https://tv.example.com/livetv", "https:")).toBe(true);
    expect(isAllowedGatewayUrlForOrigin("http://silo.lan:8996/livetv", "http:")).toBe(true);
  });

  it("saves and clears device-local gateway override", () => {
    setSavedGatewayUrl("https://tv.example.com/livetv/");
    expect(window.localStorage.getItem(GATEWAY_URL_STORAGE_KEY)).toBe(
      "https://tv.example.com/livetv",
    );
    expect(getSavedGatewayUrl()).toBe("https://tv.example.com/livetv");

    setSavedGatewayUrl(null);
    expect(getSavedGatewayUrl()).toBeNull();
  });

  it("rejects text/html SPA shells during health probe", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(htmlResponse());
    await expect(probeGatewayHealth("http://silo.lan:8095/livetv")).resolves.toBeNull();
  });

  it("accepts ok JSON health responses", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      jsonResponse({ status: "ok", guideParseErrors: 2 }),
    );
    await expect(probeGatewayHealth("http://silo.lan:8996/livetv")).resolves.toEqual({
      status: "ok",
      guideParseErrors: 2,
    });
  });

  it("falls back from HTML same-origin shell to LAN port", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(htmlResponse())
      .mockResolvedValueOnce(jsonResponse({ status: "ok" }));

    const result = await discoverGatewayBaseUrl();
    expect(result).toEqual({
      baseUrl: "http://silo.lan:8996/livetv",
      source: "lan-port",
    });
    expect(fetchSpy.mock.calls.map((c) => c[0])).toEqual([
      "http://silo.lan:8095/livetv/healthz",
      "http://silo.lan:8996/livetv/healthz",
    ]);
  });

  it("falls back to saved URL when same-origin and LAN fail", async () => {
    setSavedGatewayUrl("https://custom.example.com/livetv");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(htmlResponse())
      .mockRejectedValueOnce(new TypeError("Connection refused"))
      .mockResolvedValueOnce(jsonResponse({ status: "ok" }));

    const result = await discoverGatewayBaseUrl();
    expect(result).toEqual({
      baseUrl: "https://custom.example.com/livetv",
      source: "saved",
    });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });

  it("skips LAN port and http saved URL on https pages", async () => {
    setWindowLocation("https://silo.example.com/");
    setSavedGatewayUrl("http://192.168.1.50:8996/livetv");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(htmlResponse());

    const result = await discoverGatewayBaseUrl();
    expect(result).toBeNull();
    expect(fetchSpy.mock.calls.map((c) => c[0])).toEqual([
      "https://silo.example.com/livetv/healthz",
    ]);
  });

  it("resolves logo media URLs without duplicating /livetv", () => {
    expect(
      resolveGatewayMediaUrl("https://silo.example.com/livetv", "/livetv/api/v1/logos/main/42"),
    ).toBe("https://silo.example.com/livetv/api/v1/logos/main/42");
    expect(resolveGatewayMediaUrl("https://silo.example.com/livetv", "/api/v1/logos/main/42")).toBe(
      "https://silo.example.com/livetv/api/v1/logos/main/42",
    );
    expect(resolveGatewayMediaUrl("https://silo.example.com/livetv", "api/v1/logos/main/42")).toBe(
      "https://silo.example.com/livetv/api/v1/logos/main/42",
    );
    expect(
      resolveGatewayMediaUrl("https://silo.example.com/livetv", "https://cdn.example.com/logo.png"),
    ).toBe("https://cdn.example.com/logo.png");
    expect(resolveGatewayMediaUrl("https://silo.example.com/livetv", "javascript:alert(1)")).toBe(
      null,
    );
  });
});
