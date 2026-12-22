// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { SportsGameChannelDto } from "../api/types";
import {
  channelKind,
  channelStationLabel,
  groupChannelsByKind,
  isExpectedChannel,
  nextTuneChannel,
  rankChannelsByTuneOrder,
  tuneOrder,
} from "../sports/tuneOrder";

function makeChannel(
  overrides: Partial<SportsGameChannelDto> & { idx: number; id: string; source: string },
): SportsGameChannelDto {
  return {
    num: overrides.idx + 100,
    name: `Channel ${overrides.idx}`,
    title: `Game ${overrides.idx}`,
    onNow: true,
    ...overrides,
  };
}

describe("channelKind and groupChannelsByKind", () => {
  it.each([
    ["teamarr", "game"],
    ["event", "game"],
    ["EVENT", "game"],
    ["linear", "network"],
    ["broadcast", "network"],
    ["team", "team"],
    ["guide", "other"],
    ["", "other"],
    [undefined, "other"],
  ])("maps source %j to %j", (source, expected) => {
    expect(channelKind(source)).toBe(expected);
  });

  it("groups channels in canonical order and preserves order within each kind", () => {
    const chTeam = makeChannel({ idx: 0, id: "main:10", source: "team" });
    const chOther = makeChannel({ idx: 1, id: "main:11", source: "custom" });
    const chLinear = makeChannel({ idx: 2, id: "main:12", source: "linear" });
    const chEvent = makeChannel({ idx: 3, id: "main:13", source: "event" });
    const chBroadcast = makeChannel({ idx: 4, id: "main:14", source: "broadcast" });
    const chTeamarr = makeChannel({ idx: 5, id: "main:15", source: "teamarr" });

    const groups = groupChannelsByKind([
      chTeam,
      chOther,
      chLinear,
      chEvent,
      chBroadcast,
      chTeamarr,
    ]);

    expect(
      groups.map((g) => ({ kind: g.kind, label: g.label, ids: g.channels.map((c) => c.id) })),
    ).toEqual([
      { kind: "game", label: "Game channels", ids: ["main:13", "main:15"] },
      { kind: "network", label: "Networks", ids: ["main:12", "main:14"] },
      { kind: "team", label: "Team channels", ids: ["main:10"] },
      { kind: "other", label: "Other channels", ids: ["main:11"] },
    ]);
    expect(groupChannelsByKind([])).toEqual([]);
  });
});

describe("tuneOrder and nextTuneChannel", () => {
  const channels: SportsGameChannelDto[] = [
    makeChannel({ idx: 2, id: "main:20", source: "linear", name: "ESPN", confirmed: true }),
    makeChannel({ idx: 0, id: "main:10", source: "team", name: "SN PIT", confirmed: false }),
    makeChannel({ idx: 3, id: "main:30", source: "teamarr", name: "NHL 01", confirmed: true }),
    makeChannel({ idx: 1, id: "main:bad", source: "teamarr", name: "Unplayable" }),
  ];

  it("keeps gateway idx order when sports.teamChannels is enabled and drops non-numeric ids", () => {
    const order = tuneOrder(channels, true);
    expect(order.map((t) => ({ id: t.channelId, streamId: t.streamId }))).toEqual([
      { id: "main:10", streamId: 10 },
      { id: "main:20", streamId: 20 },
      { id: "main:30", streamId: 30 },
    ]);
  });

  it("puts teamarr first then idx when sports.teamChannels is disabled", () => {
    const order = tuneOrder(channels, false);
    expect(order.map((t) => ({ id: t.channelId, teamarr: t.teamarr }))).toEqual([
      { id: "main:30", teamarr: true },
      { id: "main:10", teamarr: false },
      { id: "main:20", teamarr: false },
    ]);
  });

  it("advances through tune order and returns null when spent or unknown", () => {
    const order = tuneOrder(channels, true);
    expect(nextTuneChannel(order, "main:10")?.channelId).toBe("main:20");
    expect(nextTuneChannel(order, "main:20")?.channelId).toBe("main:30");
    expect(nextTuneChannel(order, "main:30")).toBeNull();
    expect(nextTuneChannel(order, "main:999")).toBeNull();
  });

  it("ranks detail channels by tune order and evaluates expected/station labels", () => {
    const order = tuneOrder(channels, false);
    expect(rankChannelsByTuneOrder(channels, order).map((c) => c.id)).toEqual([
      "main:30",
      "main:10",
      "main:20",
      "main:bad",
    ]);
    expect(isExpectedChannel({ confirmed: false }, true)).toBe(true);
    expect(isExpectedChannel({ confirmed: true }, true)).toBe(false);
    expect(isExpectedChannel({ confirmed: false }, false)).toBe(false);
    expect(channelStationLabel({ name: "KDFW", label: "FOX (KDFW)" })).toBe("FOX (KDFW)");
    expect(channelStationLabel({ name: "FOX (KDFW) HD", label: "FOX (KDFW)" })).toBeNull();
  });
});
