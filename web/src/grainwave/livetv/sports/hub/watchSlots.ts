// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SportsGameChannelDto } from "../../api/types";
import { tuneOrder, type SportsTuneTarget } from "../tuneOrder";

/** One of the channel buttons under the featured game. */
export type WatchSlot =
  | { kind: "channel"; target: SportsTuneTarget; channel: SportsGameChannelDto }
  /** Leads to the full list of `count` channels. */
  | { kind: "all"; count: number }
  /** Holds a button's place while the channels load. */
  | { kind: "pending" };

const MAX_SLOTS = 3;

export interface WatchSlotsInput {
  /** The game's channels; undefined while they load and when they could not be read. */
  channels: readonly SportsGameChannelDto[] | undefined;
  isLoading: boolean;
  /** The schedule's own count, used until the channels are known. */
  channelCount: number;
  /** True when the gateway already sends channels in tune order (`sports.teamChannels`). */
  gatewayRanked: boolean;
}

/** Up to three channels in tune order, or the first two and "all" when there are more. */
export function watchSlots({
  channels,
  isLoading,
  channelCount,
  gatewayRanked,
}: WatchSlotsInput): WatchSlot[] {
  if (!channels) {
    if (isLoading) {
      return Array.from({ length: Math.min(channelCount, MAX_SLOTS) }, () => ({ kind: "pending" }));
    }
    return channelCount > 0 ? [{ kind: "all", count: channelCount }] : [];
  }
  const channelById = new Map<string, SportsGameChannelDto>();
  for (const entry of channels) {
    if (!channelById.has(entry.id)) {
      channelById.set(entry.id, entry);
    }
  }
  const slots = tuneOrder(channels, gatewayRanked).flatMap((target): WatchSlot[] => {
    const channel = channelById.get(target.channelId);
    return channel ? [{ kind: "channel", target, channel }] : [];
  });
  return slots.length <= MAX_SLOTS
    ? slots
    : [...slots.slice(0, MAX_SLOTS - 1), { kind: "all", count: slots.length }];
}
