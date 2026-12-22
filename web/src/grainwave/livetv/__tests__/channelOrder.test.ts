// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { ChannelDto, ChannelGroupDto } from "../api/types";
import {
  clearChannelOrder,
  findChannelByNumber,
  fitChannelOrder,
  MAX_CHANNEL_ORDER_IDS,
  mergeGroupOrder,
  orderGroups,
  replaceGroupOrder,
  resolveGroupFilter,
  selectChannels,
  selectZapChannels,
  stepZapChannel,
} from "../prefs/channelOrder";

const channel = (id: number, number: number | null, groupId = 1, name = `C${id}`): ChannelDto => ({
  id,
  number,
  name,
  groupId,
});

const channels = [
  channel(1, 30),
  channel(2, 10),
  channel(3, 20),
  channel(4, 5, 2),
  channel(5, null, 2),
];

const select = (overrides: Partial<Parameters<typeof selectChannels>[0]> = {}) =>
  selectChannels({
    channels,
    filter: "all",
    favoriteIds: [],
    orderIds: [],
    hiddenGroupIds: [],
    ...overrides,
  }).map((item) => item.id);

describe("selectChannels", () => {
  it("lists all channels by number and ignores the custom order, as Android does", () => {
    expect(select({ orderIds: ["1", "5"] })).toEqual([4, 2, 3, 1, 5]);
  });

  it("breaks number ties by name in code unit order", () => {
    const tied = [
      channel(1, 7, 1, "beta"),
      channel(2, 7, 1, "Zeta"),
      channel(3, null, 1, "C 2"),
      channel(4, null, 1, "C 10"),
    ];
    expect(select({ channels: tied })).toEqual([2, 1, 4, 3]);
  });

  it("puts ordered channels first in a group and the rest after them by number", () => {
    expect(select({ filter: 1, orderIds: ["999", "4", "1"] })).toEqual([1, 2, 3]);
  });

  it("accepts ids with a backend prefix", () => {
    expect(select({ filter: 1, orderIds: ["boxd:3"] })).toEqual([3, 2, 1]);
  });

  it("keeps the saved favorites order and skips missing channels", () => {
    expect(select({ filter: "favorites", favoriteIds: ["1", "999", "4", "2"] })).toEqual([1, 4, 2]);
  });

  it("leaves hidden groups out of all channels but not out of favorites", () => {
    expect(select({ hiddenGroupIds: [2] })).toEqual([2, 3, 1]);
    expect(select({ filter: "favorites", favoriteIds: ["4", "1"], hiddenGroupIds: [2] })).toEqual([
      4, 1,
    ]);
  });
});

describe("groups", () => {
  const groups = [
    { id: 1, name: "One", order: 0 },
    { id: 2, name: "Two", order: 1 },
    { id: 3, name: "Empty", order: 2 },
  ];

  it("puts reordered groups first and drops empty ones", () => {
    expect(orderGroups(groups, channels, [2]).map((group) => group.id)).toEqual([2, 1]);
  });

  it("falls back to all channels when the wanted group is not visible", () => {
    expect(resolveGroupFilter(2, groups.slice(0, 1))).toBe("all");
    expect(resolveGroupFilter(1, groups)).toBe(1);
    expect(resolveGroupFilter("favorites", [])).toBe("favorites");
  });
});

describe("editing the saved order", () => {
  it("replaces one group and keeps other groups and missing channels", () => {
    expect(replaceGroupOrder(["5", "999", "1", "4"], channels, 1, ["3", "2", "1"])).toEqual([
      "5",
      "999",
      "4",
      "3",
      "2",
      "1",
    ]);
  });

  it("returns a group to number order", () => {
    const order = replaceGroupOrder(["1", "4", "3"], channels, 1, null);
    expect(order).toEqual(["4"]);
    expect(select({ filter: 1, orderIds: order })).toEqual([2, 3, 1]);
  });

  it("drops missing channels only when the order is over the gateway limit", () => {
    expect(fitChannelOrder(["999", "1"], channels)).toEqual(["999", "1"]);
    const missing = Array.from({ length: MAX_CHANNEL_ORDER_IDS }, (_, index) => `x${index}`);
    expect(fitChannelOrder([...missing, "1"], channels)).toEqual(["1"]);
  });

  it("keeps saved positions of sports-only channels when editing or clearing other groups", () => {
    const allGroups: ChannelGroupDto[] = [
      { id: 1, name: "One", order: 0 },
      { id: 2, name: "Two", order: 1 },
      { id: 99, name: "NFL", order: 2, sportsOnly: true },
    ];
    const withSports = [...channels, channel(50, 500, 99, "NFL 1"), channel(51, 501, 99, "NFL 2")];

    expect(replaceGroupOrder(["51", "1", "50", "2"], withSports, 1, ["3", "2", "1"])).toEqual([
      "51",
      "50",
      "3",
      "2",
      "1",
    ]);

    expect(clearChannelOrder(["51", "1", "50", "4", "999"], withSports, allGroups)).toEqual([
      "51",
      "50",
    ]);
  });
});

describe("group renaming and sports-only groups", () => {
  const allGroups: ChannelGroupDto[] = [
    { id: 1, name: "News", order: 0 },
    { id: -2, name: "Merged", order: 1 },
    { id: 99, name: "NFL Games", order: 2, sportsOnly: true },
    { id: 100, name: "Single Sports", order: 3, sportsOnly: true },
    { id: 3, name: "Empty", order: 4 },
  ];
  const allChannels: ChannelDto[] = [
    channel(1, 10, 1, "News 10"),
    channel(2, 20, 1, "News 20"),
    channel(3, 30, -2, "Merged 30"),
    channel(50, 500, 99, "Game A"),
    channel(51, 501, 99, "Game B"),
    channel(52, 502, 99, "Game C"),
    channel(60, 600, 100, "Solo Game"),
  ];

  it("excludes sports-only and empty groups and applies custom names without changing ids", () => {
    const ordered = orderGroups(allGroups, allChannels, [-2], {
      1: "Local News",
      [-2]: "  Custom Merged  ",
      99: "Should Not Show",
    });
    expect(ordered).toEqual([
      { id: -2, name: "Custom Merged", order: 1 },
      { id: 1, name: "Local News", order: 0 },
    ]);
  });

  it("keeps omitted sports-only or missing groups at their saved positions when reordering", () => {
    expect(mergeGroupOrder([1, 99, -2], [-2, 1])).toEqual([-2, 99, 1]);
    expect(mergeGroupOrder([1, 99, -2], [-2, 4, 1])).toEqual([-2, 99, 4, 1]);
  });

  it("leaves sports-only channels out of All and direct group selection, but keeps Favorites", () => {
    expect(
      selectChannels({
        channels: allChannels,
        groups: allGroups,
        filter: "all",
        favoriteIds: [],
        orderIds: [],
        hiddenGroupIds: [],
      }).map((c) => c.id),
    ).toEqual([1, 2, 3]);

    expect(
      selectChannels({
        channels: allChannels,
        groups: allGroups,
        filter: 99,
        favoriteIds: [],
        orderIds: [],
        hiddenGroupIds: [],
      }),
    ).toEqual([]);

    expect(
      selectChannels({
        channels: allChannels,
        groups: allGroups,
        filter: "favorites",
        favoriteIds: ["50", "1"],
        orderIds: [],
        hiddenGroupIds: [],
      }).map((c) => c.id),
    ).toEqual([50, 1]);

    const visibleGroups = orderGroups(allGroups, allChannels, []);
    expect(resolveGroupFilter(99, visibleGroups)).toBe("all");
  });

  it("zaps within a sports-only group in its own order and skips sports-only channels otherwise", () => {
    const normalList = selectChannels({
      channels: allChannels,
      groups: allGroups,
      filter: "all",
      favoriteIds: [],
      orderIds: [],
      hiddenGroupIds: [],
    });

    // Outside a sports-only channel: skips sports-only channels.
    const normalZap = selectZapChannels({
      currentChannel: allChannels[0]!,
      groupChannels: normalList,
      channels: allChannels,
      groups: allGroups,
      orderIds: ["52", "50"],
    });
    expect(normalZap.map((c) => c.id)).toEqual([1, 2, 3]);
    expect(stepZapChannel(normalZap, 3, 1)?.id).toBe(1);
    expect(stepZapChannel(normalZap, 1, -1)?.id).toBe(3);

    // Inside a sports-only group: moves in that group's custom order (52, 50, then 51).
    const sportsZap = selectZapChannels({
      currentChannel: allChannels[3]!, // id 50
      groupChannels: normalList,
      channels: allChannels,
      groups: allGroups,
      orderIds: ["52", "50"],
    });
    expect(sportsZap.map((c) => c.id)).toEqual([52, 50, 51]);
    expect(stepZapChannel(sportsZap, 50, 1)?.id).toBe(51);
    expect(stepZapChannel(sportsZap, 50, -1)?.id).toBe(52);
    expect(stepZapChannel(sportsZap, 51, 1)?.id).toBe(52);

    // Single-channel sports-only group returns null instead of retuning itself.
    const soloZap = selectZapChannels({
      currentChannel: allChannels[6]!, // id 60
      groupChannels: normalList,
      channels: allChannels,
      groups: allGroups,
      orderIds: [],
    });
    expect(stepZapChannel(soloZap, 60, 1)).toBeNull();
    expect(stepZapChannel(soloZap, 60, -1)).toBeNull();

    // Sports-only channel watched from Favorites moves through Favorites.
    const favList = [allChannels[0]!, allChannels[3]!, allChannels[1]!];
    const favZap = selectZapChannels({
      currentChannel: allChannels[3]!,
      groupChannels: favList,
      channels: allChannels,
      groups: allGroups,
      orderIds: ["52", "50"],
    });
    expect(favZap.map((c) => c.id)).toEqual([1, 50, 2]);

    // Channel that left the watched list enters at start going down and end going up.
    const removedChannel = channel(999, 999, 1, "Gone");
    const removedZap = selectZapChannels({
      currentChannel: removedChannel,
      groupChannels: normalList,
      channels: allChannels,
      groups: allGroups,
      orderIds: [],
    });
    expect(stepZapChannel(removedZap, 999, 1)?.id).toBe(1);
    expect(stepZapChannel(removedZap, 999, -1)?.id).toBe(3);
  });

  it("matches typed numbers against the normal lineup first and sports-only channels by exact number only", () => {
    const collidingChannels: ChannelDto[] = [
      channel(50, 10, 99, "A Sports Collision"),
      channel(1, 10, 1, "Z Normal Collision"),
      channel(51, 501, 99, "Sports Only 501"),
    ];
    // Normal lineup wins over sports-only even when sports-only appears first.
    expect(findChannelByNumber(collidingChannels, allGroups, 10)?.id).toBe(1);
    // Sports-only answers to its exact number.
    expect(findChannelByNumber(collidingChannels, allGroups, 501)?.id).toBe(51);
    // Neither sports-only nor normal channels round to another number.
    expect(findChannelByNumber(collidingChannels, allGroups, 500)).toBeNull();
    expect(findChannelByNumber(collidingChannels, allGroups, 9)).toBeNull();
  });
});
