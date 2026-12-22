// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SportsGameChannelDto, SportsTeamChannelDto } from "../api/types";
import { parseSportsChannelId } from "../player/recordingPlayback";

export type SportsChannelKind = "game" | "network" | "team" | "other";

export const CHANNEL_KIND_ORDER: readonly SportsChannelKind[] = [
  "game",
  "network",
  "team",
  "other",
];

export const CHANNEL_KIND_LABELS: Record<SportsChannelKind, string> = {
  game: "Game channels",
  network: "Networks",
  team: "Team channels",
  other: "Other channels",
};

export interface SportsChannelKindGroup<T extends { source: string } = SportsGameChannelDto> {
  kind: SportsChannelKind;
  label: string;
  channels: T[];
}

export interface SportsTuneTarget {
  channelId: string;
  streamId: number;
  name: string;
  teamarr: boolean;
  source: string;
  confirmed: boolean;
  label?: string;
}

export function channelKind(source: string | null | undefined): SportsChannelKind {
  switch (source?.trim().toLowerCase()) {
    case "teamarr":
    case "event":
      return "game";
    case "linear":
    case "broadcast":
      return "network";
    case "team":
      return "team";
    default:
      return "other";
  }
}

/** Groups channels by kind in display order, preserving each channel's order inside its group. */
export function groupChannelsByKind<T extends { source: string }>(
  channels: readonly T[],
): SportsChannelKindGroup<T>[] {
  if (channels.length === 0) {
    return [];
  }
  const buckets = new Map<SportsChannelKind, T[]>();
  for (const channel of channels) {
    const kind = channelKind(channel.source);
    const list = buckets.get(kind);
    if (list) {
      list.push(channel);
    } else {
      buckets.set(kind, [channel]);
    }
  }
  const groups: SportsChannelKindGroup<T>[] = [];
  for (const kind of CHANNEL_KIND_ORDER) {
    const list = buckets.get(kind);
    if (list && list.length > 0) {
      groups.push({ kind, label: CHANNEL_KIND_LABELS[kind], channels: list });
    }
  }
  return groups;
}

/** One game detail channel as a tune target, or null when its id carries no numeric channel id. */
export function toTuneTarget(channel: SportsGameChannelDto): SportsTuneTarget | null {
  const streamId = parseSportsChannelId(channel.id);
  if (streamId === null) {
    return null;
  }
  const source = channel.source.trim().toLowerCase() || "unknown";
  return {
    channelId: channel.id,
    streamId,
    name: channel.name.trim() ? channel.name : channel.title,
    teamarr: source === "teamarr",
    source,
    confirmed: Boolean(channel.confirmed),
    label: channel.label,
  };
}

/** One team-page channel as a tune target, or null when its id carries no numeric channel id. */
export function teamChannelToTuneTarget(channel: SportsTeamChannelDto): SportsTuneTarget | null {
  const streamId = parseSportsChannelId(channel.id);
  if (streamId === null) {
    return null;
  }
  return {
    channelId: channel.id,
    streamId,
    name: channel.name.trim() ? channel.name : (channel.label ?? ""),
    teamarr: false,
    source: "team",
    confirmed: false,
    label: channel.label,
  };
}

/**
 * Playable channels in tune order: `idx` as sent when `gatewayRanked` (`sports.teamChannels`),
 * otherwise `teamarr` first and then `idx`. Channels without a numeric id are dropped.
 */
export function tuneOrder(
  channels: readonly SportsGameChannelDto[],
  gatewayRanked: boolean,
): SportsTuneTarget[] {
  const entries: { idx: number; target: SportsTuneTarget }[] = [];
  for (const channel of channels) {
    const target = toTuneTarget(channel);
    if (target) {
      entries.push({ idx: channel.idx, target });
    }
  }
  entries.sort((a, b) => {
    const rankA = gatewayRanked || a.target.teamarr ? 0 : 1;
    const rankB = gatewayRanked || b.target.teamarr ? 0 : 1;
    return rankA - rankB || a.idx - b.idx;
  });
  return entries.map((entry) => entry.target);
}

/** Next tune target after `currentChannelId`, or null when spent or not present in `order`. */
export function nextTuneChannel(
  order: readonly SportsTuneTarget[],
  currentChannelId: string,
): SportsTuneTarget | null {
  const index = order.findIndex((target) => target.channelId === currentChannelId);
  if (index < 0) {
    return null;
  }
  return order[index + 1] ?? null;
}

/** Orders detail channels to match `order`, placing unplayable channels last by `idx`. */
export function rankChannelsByTuneOrder(
  channels: readonly SportsGameChannelDto[],
  order: readonly SportsTuneTarget[],
): SportsGameChannelDto[] {
  const rank = new Map<string, number>();
  order.forEach((target, index) => {
    rank.set(target.channelId, index);
  });
  return [...channels].sort(
    (a, b) =>
      (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
      a.idx - b.idx,
  );
}

/** True when a channel is only expected (`!confirmed`); older gateways never send `confirmed`. */
export function isExpectedChannel(
  channel: Pick<SportsGameChannelDto, "confirmed">,
  teamChannels: boolean,
): boolean {
  return teamChannels && !channel.confirmed;
}

/** The channel's station label (`"FOX (KDFW)"`), or null when its name already includes it. */
export function channelStationLabel(
  channel: Pick<SportsGameChannelDto, "name" | "label">,
): string | null {
  const label = channel.label?.trim();
  if (!label) {
    return null;
  }
  return channel.name.toLowerCase().includes(label.toLowerCase()) ? null : label;
}
