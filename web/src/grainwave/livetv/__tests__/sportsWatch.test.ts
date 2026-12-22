// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { SportsTuneTarget } from "../sports/tuneOrder";
import { buildErrorState } from "../player/liveSession";
import {
  MAX_SPORTS_WATCH_TARGETS,
  nextSportsWatchTarget,
  offersNextSportsChannel,
  prepareSportsWatch,
  readSportsWatch,
  sportsWatchState,
  sportsWatchStateFromList,
} from "../player/sportsWatch";
import { readWatchGroup, watchGroupState } from "../player/watchGroup";

function makeTarget(index: number, overrides: Partial<SportsTuneTarget> = {}): SportsTuneTarget {
  return {
    channelId: `boxd:${index}`,
    streamId: index,
    name: `Channel ${index}`,
    teamarr: index === 1,
    source: index === 1 ? "teamarr" : "linear",
    confirmed: true,
    ...overrides,
  };
}

describe("sportsWatchState and readSportsWatch", () => {
  it("round-trips game state and coexists with watchGroupState", () => {
    const targets = [makeTarget(10, { label: "ESPN" }), makeTarget(20)];
    const combined = {
      ...watchGroupState(42),
      ...sportsWatchState("  Rangers @ Devils  ", targets, "boxd:10"),
    };

    expect(readWatchGroup(combined)).toBe(42);
    expect(readSportsWatch(combined)).toEqual({
      gameTitle: "Rangers @ Devils",
      currentChannelId: "boxd:10",
      targets,
    });
  });

  it("caps stored targets at 50 and always includes the chosen channel and its fallbacks", () => {
    const many = Array.from({ length: 65 }, (_, idx) => makeTarget(idx + 1));

    const fromStart = readSportsWatch(sportsWatchState("Game", many, "boxd:1"));
    expect(fromStart?.targets).toHaveLength(MAX_SPORTS_WATCH_TARGETS);
    expect(fromStart?.targets[0]?.channelId).toBe("boxd:1");
    expect(nextSportsWatchTarget(fromStart, 1)?.channelId).toBe("boxd:2");

    const fromPastCap = readSportsWatch(sportsWatchState("Game", many, "boxd:55"));
    expect(fromPastCap?.targets).toHaveLength(MAX_SPORTS_WATCH_TARGETS);
    expect(fromPastCap?.targets.some((t) => t.channelId === "boxd:55")).toBe(true);
    expect(nextSportsWatchTarget(fromPastCap, 55)?.channelId).toBe("boxd:56");

    const fromLast = readSportsWatch(sportsWatchState("Game", many, "boxd:65"));
    expect(fromLast?.targets).toHaveLength(MAX_SPORTS_WATCH_TARGETS);
    expect(fromLast?.targets.some((t) => t.channelId === "boxd:65")).toBe(true);
    expect(nextSportsWatchTarget(fromLast, 65)).toBeNull();

    const prepared = prepareSportsWatch("  Game  ", many);
    expect(sportsWatchStateFromList(prepared, "boxd:55")).toEqual(
      sportsWatchState("Game", many, "boxd:55"),
    );
  });

  it("returns null for malformed or empty untrusted location state", () => {
    const invalidStates: unknown[] = [
      null,
      undefined,
      "sports",
      123,
      [],
      watchGroupState("favorites"),
      { sportsWatch: null },
      { sportsWatch: "bad" },
      { sportsWatch: [] },
      { sportsWatch: { gameTitle: 42, targets: [makeTarget(1)] } },
      { sportsWatch: { gameTitle: "Game", targets: "not-an-array" } },
      { sportsWatch: { gameTitle: "Game", targets: [] } },
      { sportsWatch: { gameTitle: "Game", targets: [makeTarget(1)], currentChannelId: 99 } },
      {
        sportsWatch: {
          gameTitle: "Game",
          targets: [
            null,
            "bad",
            { channelId: "", streamId: 1, name: "No ID" },
            { channelId: "boxd:1", streamId: 0, name: "Zero ID" },
            { channelId: "boxd:1", streamId: -5, name: "Negative" },
            { channelId: "boxd:1", streamId: 1.5, name: "Float" },
            { channelId: "boxd:1", streamId: 1, name: "   " },
          ],
        },
      },
    ];

    for (const raw of invalidStates) {
      expect(readSportsWatch(raw)).toBeNull();
    }
  });

  it("drops corrupted target entries, strips extra keys, and caps untrusted arrays at 50", () => {
    const valid = Array.from({ length: 60 }, (_, idx) => ({
      channelId: `boxd:${idx + 1}`,
      streamId: idx + 1,
      name: `Ch ${idx + 1}`,
      teamarr: "not-bool",
      source: "",
      confirmed: 1,
      extra: "ignored",
    }));
    const raw = {
      sportsWatch: {
        gameTitle: "Game",
        currentChannelId: "boxd:58",
        targets: [null, { channelId: "bad", streamId: NaN, name: "Bad" }, ...valid],
      },
    };

    const parsed = readSportsWatch(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.targets).toHaveLength(MAX_SPORTS_WATCH_TARGETS);
    expect(parsed?.targets[0]).toEqual({
      channelId: "boxd:11",
      streamId: 11,
      name: "Ch 11",
      teamarr: false,
      source: "unknown",
      confirmed: false,
    });
    expect(nextSportsWatchTarget(parsed, 58)?.channelId).toBe("boxd:59");
  });
});

describe("nextSportsWatchTarget", () => {
  const targets = [makeTarget(10), makeTarget(20), makeTarget(30)];

  it("advances using currentChannelId and returns null when streamId disagrees or list is spent", () => {
    const state = readSportsWatch(sportsWatchState("Game", targets, "boxd:10"));
    expect(nextSportsWatchTarget(state, 10)?.channelId).toBe("boxd:20");
    // A mismatched streamId (e.g. stale state for a different channel) offers nothing.
    expect(nextSportsWatchTarget(state, 20)).toBeNull();
    expect(nextSportsWatchTarget(state, 999)).toBeNull();

    const last = readSportsWatch(sportsWatchState("Game", targets, "boxd:30"));
    expect(nextSportsWatchTarget(last, 30)).toBeNull();

    const unknownCurrent = readSportsWatch(sportsWatchState("Game", targets, "boxd:999"));
    expect(nextSportsWatchTarget(unknownCurrent, 10)).toBeNull();
  });

  it("falls back to matching by streamId when currentChannelId was omitted", () => {
    const state = readSportsWatch(sportsWatchState("Game", targets));
    expect(nextSportsWatchTarget(state, 10)?.channelId).toBe("boxd:20");
    expect(nextSportsWatchTarget(state, 20)?.channelId).toBe("boxd:30");
    expect(nextSportsWatchTarget(state, 30)).toBeNull();
    expect(nextSportsWatchTarget(null, 10)).toBeNull();
  });
});

describe("offersNextSportsChannel", () => {
  it.each([
    ["backend unavailable (503)", buildErrorState("upstream_unavailable", "backend_unavailable")],
    ["upstream IO / timeout", buildErrorState("upstream_unavailable", "upstream_unavailable")],
    ["stream limit (user)", buildErrorState("stream_limit", "user_limit_reached")],
    ["stream limit (group)", buildErrorState("stream_limit", "group_limit_reached")],
    ["stream limit (global)", buildErrorState("stream_limit", "global_limit_reached")],
    ["stream limit (video transcode)", buildErrorState("stream_limit", "transcode_limit_reached")],
    [
      "stream limit (audio transcode)",
      buildErrorState("stream_limit", "audio_transcode_limit_reached"),
    ],
    ["stream limit (http 429)", buildErrorState("stream_limit", "http_429")],
    ["explicit timeout reason", buildErrorState("unexpected", "stall_timeout")],
  ])("offers next channel for %s", (_label, error) => {
    expect(offersNextSportsChannel(error)).toBe(true);
  });

  it.each([
    ["null error", null],
    ["not enabled (403)", buildErrorState("not_enabled", "livetv_not_enabled")],
    ["unauthorized (401)", buildErrorState("unauthorized", "unauthorized")],
    ["forbidden (403)", buildErrorState("unauthorized", "forbidden")],
    ["not found (404)", buildErrorState("unexpected", "not_found")],
    ["audio codec unsupported", buildErrorState("unexpected", "audio_codec_unsupported")],
    ["unknown failure", buildErrorState("unexpected", "unknown")],
  ])("does not offer next channel for %s", (_label, error) => {
    expect(offersNextSportsChannel(error)).toBe(false);
  });
});
