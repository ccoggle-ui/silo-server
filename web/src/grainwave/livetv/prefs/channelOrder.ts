// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ChannelDto, ChannelGroupDto } from "../api/types";
import { normalizeGroupName } from "./guidePreferences";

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

export function sportsOnlyGroupIds(groups: readonly ChannelGroupDto[]): Set<number> {
  const ids = new Set<number>();
  for (const group of groups) {
    if (group.sportsOnly === true) {
      ids.add(group.id);
    }
  }
  return ids;
}

export function resolveGroupName(
  group: Pick<ChannelGroupDto, "id" | "name">,
  groupNames?: Readonly<Record<number, string>>,
): string {
  const override = groupNames?.[group.id];
  if (typeof override !== "string") {
    return group.name;
  }
  return normalizeGroupName(override) ?? group.name;
}

export interface ChannelSelection {
  channels: readonly ChannelDto[];
  groups?: readonly ChannelGroupDto[];
  filter: GroupFilter;
  favoriteIds: readonly string[];
  orderIds: readonly string[];
  hiddenGroupIds: readonly number[];
}

/** The channels a page lists for `filter`, in display order. */
export function selectChannels({
  channels,
  groups,
  filter,
  favoriteIds,
  orderIds,
  hiddenGroupIds,
}: ChannelSelection): ChannelDto[] {
  const sportsOnly = sportsOnlyGroupIds(groups ?? []);
  if (filter === "all") {
    const excluded = new Set(hiddenGroupIds);
    for (const id of sportsOnly) {
      excluded.add(id);
    }
    return channels
      .filter((channel) => !excluded.has(channel.groupId))
      .sort(compareChannelsByNumber);
  }
  if (filter === "favorites") {
    const byId = new Map(channels.map((channel) => [String(channel.id), channel]));
    return normalizeChannelIds(favoriteIds).flatMap((id) => byId.get(id) ?? []);
  }
  if (sportsOnly.has(filter)) {
    return [];
  }
  return sortByCustomOrder(
    channels.filter((channel) => channel.groupId === filter),
    orderIds,
  );
}

/**
 * Groups that have channels and are not sports-only: the user's order first, then the gateway's
 * for the rest, with any per-device display names applied.
 */
export function orderGroups(
  groups: readonly ChannelGroupDto[],
  channels: readonly ChannelDto[],
  groupOrder: readonly number[],
  groupNames?: Readonly<Record<number, string>>,
): ChannelGroupDto[] {
  const populated = new Set(channels.map((channel) => channel.groupId));
  const positions = new Map(groupOrder.map((id, index) => [id, index]));
  const positionOf = (group: ChannelGroupDto) => positions.get(group.id) ?? positions.size;
  return groups
    .filter((group) => group.sportsOnly !== true && populated.has(group.id))
    .sort(
      (a, b) => positionOf(a) - positionOf(b) || a.order - b.order || a.name.localeCompare(b.name),
    )
    .map((group) => {
      const name = resolveGroupName(group, groupNames);
      return name === group.name ? group : { ...group, name };
    });
}

/**
 * Updates `currentOrder` with the new order of `orderedShownIds`, keeping any omitted group
 * (sports-only, empty, or missing) at its saved index so it returns where it was.
 */
export function mergeGroupOrder(
  currentOrder: readonly number[],
  orderedShownIds: readonly number[],
): number[] {
  const shownSet = new Set(orderedShownIds);
  const result: number[] = [];
  let cursor = 0;
  for (const id of currentOrder) {
    if (shownSet.has(id)) {
      if (cursor < orderedShownIds.length) {
        result.push(orderedShownIds[cursor]!);
        cursor += 1;
      }
    } else {
      result.push(id);
    }
  }
  while (cursor < orderedShownIds.length) {
    result.push(orderedShownIds[cursor]!);
    cursor += 1;
  }
  return result;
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
 * Every other id keeps its place, including sports-only channels and channels that are missing.
 */
export function replaceGroupOrder(
  orderIds: readonly string[],
  channels: readonly ChannelDto[],
  groupId: number,
  groupIds: readonly string[] | null,
): string[] {
  const normalizedOrder = normalizeChannelIds(orderIds);
  const normalizedGroupIds = groupIds === null ? null : normalizeChannelIds(groupIds);
  const replaced = new Set(normalizedGroupIds);
  for (const channel of channels) {
    if (channel.groupId === groupId) {
      replaced.add(String(channel.id));
    }
  }
  return [...normalizedOrder.filter((id) => !replaced.has(id)), ...(normalizedGroupIds ?? [])];
}

/**
 * Clears the saved order of every guide group while keeping saved positions of channels in
 * sports-only groups.
 */
export function clearChannelOrder(
  orderIds: readonly string[],
  channels: readonly ChannelDto[],
  groups: readonly ChannelGroupDto[] = [],
): string[] {
  const sportsOnly = sportsOnlyGroupIds(groups);
  if (sportsOnly.size === 0) {
    return [];
  }
  const sportsChannelIds = new Set(
    channels
      .filter((channel) => sportsOnly.has(channel.groupId))
      .map((channel) => String(channel.id)),
  );
  return normalizeChannelIds(orderIds).filter((id) => sportsChannelIds.has(id));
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

export interface ZapChannelsInput {
  currentChannel: ChannelDto;
  groupChannels: readonly ChannelDto[];
  channels: readonly ChannelDto[];
  groups: readonly ChannelGroupDto[];
  orderIds: readonly string[];
}

/**
 * The channels that channel up/down moves through from `currentChannel`:
 * `groupChannels` when it holds `currentChannel`, or `currentChannel`'s own group in its own order
 * when `currentChannel` belongs to a sports-only group, otherwise `groupChannels`.
 */
export function selectZapChannels({
  currentChannel,
  groupChannels,
  channels,
  groups,
  orderIds,
}: ZapChannelsInput): readonly ChannelDto[] {
  if (groupChannels.some((item) => item.id === currentChannel.id)) {
    return groupChannels;
  }
  const sportsOnly = sportsOnlyGroupIds(groups);
  if (sportsOnly.has(currentChannel.groupId)) {
    const sameGroup = channels.filter((item) => item.groupId === currentChannel.groupId);
    if (sameGroup.some((item) => item.id === currentChannel.id)) {
      return sortByCustomOrder(sameGroup, orderIds);
    }
  }
  return groupChannels;
}

/**
 * The channel one step away from `currentChannelId` in `zapChannels`, wrapping at both ends.
 * A channel outside the list enters at the start going down (`delta > 0`) and at the end going up.
 * Returns null when stepping would not change the channel.
 */
export function stepZapChannel(
  zapChannels: readonly ChannelDto[],
  currentChannelId: number,
  delta: 1 | -1,
): ChannelDto | null {
  if (zapChannels.length === 0) {
    return null;
  }
  const index = zapChannels.findIndex((item) => item.id === currentChannelId);
  const target =
    index < 0
      ? zapChannels.at(delta > 0 ? 0 : -1)
      : zapChannels[(index + delta + zapChannels.length) % zapChannels.length];
  return target && target.id !== currentChannelId ? target : null;
}

/**
 * Finds the channel for a typed number: an exact match in the normal lineup wins over a
 * sports-only channel with the same number, and a sports-only channel answers only to its exact
 * number.
 */
export function findChannelByNumber(
  channels: readonly ChannelDto[],
  groups: readonly ChannelGroupDto[],
  number: number,
): ChannelDto | null {
  if (!Number.isFinite(number)) {
    return null;
  }
  const sportsOnly = sportsOnlyGroupIds(groups);
  let sportsMatch: ChannelDto | null = null;
  for (const channel of channels) {
    if (channel.number !== number) {
      continue;
    }
    if (!sportsOnly.has(channel.groupId)) {
      return channel;
    }
    if (sportsMatch === null) {
      sportsMatch = channel;
    }
  }
  return sportsMatch;
}
