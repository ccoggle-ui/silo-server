// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { ChannelDto } from "../api/types";
import {
  fitChannelOrder,
  MAX_CHANNEL_ORDER_IDS,
  orderGroups,
  replaceGroupOrder,
  resolveGroupFilter,
  selectChannels,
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
});
