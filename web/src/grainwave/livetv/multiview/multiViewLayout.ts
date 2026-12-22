// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ChannelDto } from "../api/types";
import { MAX_MULTI_VIEW_TILES } from "./multiViewAccess";

const STORAGE_PREFIX = "grainwave.livetv.multiview.";

/** The channels in the grid, kept for this browser session separately for each Silo profile. */
export function readMultiViewChannelIds(profileId: string): number[] {
  try {
    const stored: unknown = JSON.parse(
      window.sessionStorage.getItem(STORAGE_PREFIX + profileId) ?? "[]",
    );
    return Array.isArray(stored)
      ? stored.filter((id): id is number => Number.isSafeInteger(id))
      : [];
  } catch {
    return [];
  }
}

export function writeMultiViewChannelIds(profileId: string, channelIds: readonly number[]): void {
  try {
    window.sessionStorage.setItem(STORAGE_PREFIX + profileId, JSON.stringify(channelIds));
  } catch {
    // Without storage the grid starts empty next time.
  }
}

/** The channel that was playing first, then the remembered ones, skipping any not in `lineup`. */
export function getInitialChannels(
  lineup: readonly ChannelDto[],
  playingChannelId: number | null,
  rememberedIds: readonly number[],
): ChannelDto[] {
  const byId = new Map(lineup.map((channel) => [channel.id, channel]));
  const ids = new Set(
    playingChannelId === null ? rememberedIds : [playingChannelId, ...rememberedIds],
  );
  return [...ids].flatMap((id) => byId.get(id) ?? []).slice(0, MAX_MULTI_VIEW_TILES);
}
