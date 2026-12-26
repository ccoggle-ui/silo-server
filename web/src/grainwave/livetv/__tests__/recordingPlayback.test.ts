// SPDX-License-Identifier: AGPL-3.0-or-later
import { afterEach, describe, expect, it, vi } from "vitest";
import { GatewayProblemError, GatewayUnreachableError } from "../api/gatewayClient";
import {
  buildFmp4SeekUrl,
  describeRecordingError,
  describeRecordingNotice,
  getSportsHideScores,
  parseSportsChannelId,
  recordingRefreshDelayMs,
  setSportsHideScores,
} from "../player/recordingPlayback";

describe("recordingRefreshDelayMs", () => {
  const nowMs = Date.parse("2026-12-21T20:00:00Z");
  const expiresIn = (ms: number) => new Date(nowMs + ms).toISOString();

  it("refreshes 60 seconds before expiry", () => {
    expect(recordingRefreshDelayMs(expiresIn(600_000), nowMs)).toBe(540_000);
    expect(recordingRefreshDelayMs(expiresIn(90_000), nowMs)).toBe(30_000);
  });

  it.each([null, undefined, "", "not-a-date"])("falls back to 240 s for expiry %j", (expiresAt) => {
    expect(recordingRefreshDelayMs(expiresAt, nowMs)).toBe(240_000);
  });

  it("falls back to 240 s when less than 30 s would remain", () => {
    expect(recordingRefreshDelayMs(expiresIn(89_999), nowMs)).toBe(240_000);
    expect(recordingRefreshDelayMs(expiresIn(61_000), nowMs)).toBe(240_000);
    expect(recordingRefreshDelayMs(expiresIn(60_001), nowMs)).toBe(240_000);
  });

  it("falls back to 240 s when the device clock is ahead of the server", () => {
    // Fresh 5-minute tokens seen by clocks running 4, 4.5 and 10 minutes ahead.
    expect(recordingRefreshDelayMs(expiresIn(60_000), nowMs)).toBe(240_000);
    expect(recordingRefreshDelayMs(expiresIn(30_000), nowMs)).toBe(240_000);
    expect(recordingRefreshDelayMs(expiresIn(-300_000), nowMs)).toBe(240_000);
  });
});

describe("buildFmp4SeekUrl", () => {
  const url = "http://silo.lan:8996/livetv/rec/token.abc";

  it("adds start rounded to two decimals", () => {
    expect(buildFmp4SeekUrl(url, 90)).toBe(`${url}?start=90`);
    expect(buildFmp4SeekUrl(url, 12.3456)).toBe(`${url}?start=12.35`);
  });

  it("replaces an existing start and keeps other parameters", () => {
    expect(buildFmp4SeekUrl(`${url}?start=5&variant=aac`, 30)).toBe(`${url}?variant=aac&start=30`);
  });

  it.each([0, -4, 0.001, Number.NaN])("omits start for %d", (startSeconds) => {
    expect(buildFmp4SeekUrl(`${url}?start=5`, startSeconds)).toBe(url);
  });
});

describe("parseSportsChannelId", () => {
  it.each([
    ["main:42", 42],
    ["site:main:42", 42],
    ["42", 42],
    ["main:", null],
    ["main:0", null],
    ["main:-5", null],
    ["main:4.2", null],
    ["main:abc", null],
    ["", null],
    ["main:99999999999999999999", null],
  ])("parses %j as %j", (rawId, expected) => {
    expect(parseSportsChannelId(rawId)).toBe(expected);
  });
});

describe("describeRecordingError", () => {
  it.each([
    [{ status: 409, code: "recording_conflict" }, /overlaps/],
    [{ status: 409, code: "recording_limit_reached" }, /50 recordings/],
    [{ status: 409, code: "recording_in_progress" }, /still in progress/],
    [{ status: 409, code: "recording_completed" }, /already finished/],
    [{ status: 409, code: "recording_not_active" }, /no longer running/],
    [{ status: 404, code: "not_found" }, /no longer available/],
    [{ status: 429, reason: "user_limit_reached" }, /Your account/],
    [{ status: 429, reason: "audio_transcode_limit_reached" }, /audio transcodes/],
    [{ status: 429 }, /stream limit/],
    [{ status: 503, code: "backend_unavailable" }, /temporarily unavailable/],
  ])("maps %j to a readable message", (init, expected) => {
    expect(describeRecordingError(new GatewayProblemError(init))).toMatch(expected);
  });

  it("keeps the gateway message for other problems and hides raw unknown errors", () => {
    expect(
      describeRecordingError(new GatewayProblemError({ status: 400, detail: "Bad window." })),
    ).toBe("Bad window.");
    expect(describeRecordingError(new GatewayUnreachableError())).toMatch(/could not be reached/);
    expect(describeRecordingError(new TypeError("x is undefined"))).not.toContain("undefined");
  });
});

describe("describeRecordingNotice", () => {
  it("gives the real start time when a recording starts late", () => {
    const recordStart = "2026-12-26T21:05:00Z";
    const time = new Intl.DateTimeFormat(undefined, {
      hour: "numeric",
      minute: "2-digit",
    }).format(Date.parse(recordStart));
    expect(describeRecordingNotice({ notice: "starts_late", recordStart })).toBe(
      `It starts at ${time}, because another recording is still running.`,
    );
    expect(describeRecordingNotice({ notice: "starts_late" })).toMatch(/^It starts late, because/);
  });

  it("explains shortened padding and never shows an unknown code", () => {
    expect(describeRecordingNotice({ notice: "padding_shortened" })).toBe(
      "The extra time was shortened to fit another recording.",
    );
    expect(describeRecordingNotice({ notice: "something_new" })).toBeNull();
    expect(describeRecordingNotice({ notice: null })).toBeNull();
    expect(describeRecordingNotice({})).toBeNull();
  });
});

describe("sports hide scores preference", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("defaults to hiding scores and persists changes", () => {
    expect(getSportsHideScores()).toBe(true);
    setSportsHideScores(false);
    expect(getSportsHideScores()).toBe(false);
    setSportsHideScores(true);
    expect(getSportsHideScores()).toBe(true);
  });

  it("defaults to hiding scores when storage throws", () => {
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("storage unavailable");
    });
    try {
      expect(getSportsHideScores()).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});
