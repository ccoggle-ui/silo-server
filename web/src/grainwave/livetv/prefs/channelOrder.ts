// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ChannelDto, ChannelGroupDto } from "../api/types";

/*
 * Channel ordering, kept identical to the Grainwave Android app (`ChannelRepository.buildState`)
 * so both clients show the same lists:
 * - All channels: by number, channels without a number last, ties by name in code unit order.
 * - A group: channels in the custom order first, the rest after them in number order.
 * - Favorites: the order of the saved favorites list.
 * Saved ids without a matching channel are skipped when displayed.
 */

/** The gateway limit for `PUT /me/channel-order`. */
export const MAX_CHANNEL_ORDER_IDS = 10_000;

/** The gateway limit for `PUT /me/favorites`. */
export const MAX_FAVORITE_IDS = 500;

export type GroupFilter = "all" | "favorites" | number;

/** Reduces an id the gateway may render as `42` or `backend:42` to the bare channel id. */
function normalizeChannelId(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.slice(trimmed.lastIndexOf(":") + 1) || trimmed;
}

export function normalizeChannelIds(ids: readonly string[]): string[] {
  return [...new Set(ids.map(normalizeChannelId))];
}

export function compareChannelsByNumber(a: ChannelDto, b: ChannelDto): number {
  const byNumber = (a.number ?? Infinity) - (b.number ?? Infinity);
  // Two channels without a number give NaN, which falls through to the name.
  if (byNumber) {
    return byNumber;
  }
  return a.name === b.name ? 0 : a.name < b.name ? -1 : 1;
}

export function sortByCustomOrder(
  channels: readonly ChannelDto[],
  orderIds: readonly string[],
): ChannelDto[] {
  const positions = new Map(normalizeChannelIds(orderIds).map((id, index) => [id, index]));
  const positionOf = (channel: ChannelDto) => positions.get(String(channel.id)) ?? positions.size;
  return [...channels].sort(
    (a, b) => positionOf(a) - positionOf(b) || compareChannelsByNumber(a, b),
  );
}

export interface ChannelSelection {
  channels: readonly ChannelDto[];
  filter: GroupFilter;
  favoriteIds: readonly string[];
  orderIds: readonly string[];
  hiddenGroupIds: readonly number[];
}

/** The channels a page lists for `filter`, in display order. */
export function selectChannels({
  channels,
  filter,
  favoriteIds,
  orderIds,
  hiddenGroupIds,
}: ChannelSelection): ChannelDto[] {
  if (filter === "all") {
    const hidden = new Set(hiddenGroupIds);
    return channels.filter((channel) => !hidden.has(channel.groupId)).sort(compareChannelsByNumber);
  }
  if (filter === "favorites") {
    const byId = new Map(channels.map((channel) => [String(channel.id), channel]));
    return normalizeChannelIds(favoriteIds).flatMap((id) => byId.get(id) ?? []);
  }
  return sortByCustomOrder(
    channels.filter((channel) => channel.groupId === filter),
    orderIds,
  );
}

/** Groups that have channels: the user's order first, then the gateway's for the rest. */
export function orderGroups(
  groups: readonly ChannelGroupDto[],
  channels: readonly ChannelDto[],
  groupOrder: readonly number[],
): ChannelGroupDto[] {
  const populated = new Set(channels.map((channel) => channel.groupId));
  const positions = new Map(groupOrder.map((id, index) => [id, index]));
  const positionOf = (group: ChannelGroupDto) => positions.get(group.id) ?? positions.size;
  return groups
    .filter((group) => populated.has(group.id))
    .sort(
      (a, b) => positionOf(a) - positionOf(b) || a.order - b.order || a.name.localeCompare(b.name),
    );
}

/** Falls back to all channels when the wanted group is hidden or gone. */
export function resolveGroupFilter(
  wanted: GroupFilter,
  visibleGroups: readonly ChannelGroupDto[],
): GroupFilter {
  if (typeof wanted !== "number" || visibleGroups.some((group) => group.id === wanted)) {
    return wanted;
  }
  return "all";
}

/**
 * Returns the saved order with one group's part replaced by `groupIds`, or removed when null.
 * Every other id keeps its place, including channels that are currently missing.
 */
export function replaceGroupOrder(
  orderIds: readonly string[],
  channels: readonly ChannelDto[],
  groupId: number,
  groupIds: readonly string[] | null,
): string[] {
  const replaced = new Set(groupIds);
  for (const channel of channels) {
    if (channel.groupId === groupId) {
      replaced.add(String(channel.id));
    }
  }
  return [...orderIds.filter((id) => !replaced.has(id)), ...(groupIds ?? [])];
}

/** Drops ids of missing channels, but only when the order would exceed the gateway limit. */
export function fitChannelOrder(
  orderIds: readonly string[],
  channels: readonly ChannelDto[],
): string[] {
  if (orderIds.length <= MAX_CHANNEL_ORDER_IDS) {
    return [...orderIds];
  }
  const known = new Set(channels.map((channel) => String(channel.id)));
  return orderIds.filter((id) => known.has(id));
}
