// SPDX-License-Identifier: AGPL-3.0-or-later
import type { GroupFilter } from "./channelOrder";
import {
  createProfilePreferencesStore,
  parseStoredObject,
  useProfilePreferences,
} from "./profilePreferences";

export const MAX_GROUP_NAME_LENGTH = 80;

export type GuideDensity = "comfortable" | "compact";

/** Guide customisation kept on this device, separately for each Silo profile. */
export interface GuidePreferences {
  hiddenGroupIds: number[];
  /** Can be partial; groups not listed follow in the gateway's order. */
  groupOrder: number[];
  /** Per-device display names keyed by group id. */
  groupNames: Record<number, string>;
  density: GuideDensity;
  genreColors: boolean;
  defaultGroup: GroupFilter;
}

export const DEFAULT_GUIDE_PREFERENCES: GuidePreferences = {
  hiddenGroupIds: [],
  groupOrder: [],
  groupNames: {},
  density: "comfortable",
  genreColors: true,
  defaultGroup: "all",
};

export function normalizeGroupName(value: string): string | null {
  const trimmed = value.trim().slice(0, MAX_GROUP_NAME_LENGTH).trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Updates `groupNames` for `groupId`. Clearing the name, or matching `serverName`, removes the
 * override so later server renames still show.
 */
export function setGroupName(
  groupNames: Readonly<Record<number, string>>,
  groupId: number,
  value: string,
  serverName: string,
): Record<number, string> {
  const normalized = normalizeGroupName(value);
  const next: Record<number, string> = { ...groupNames };
  if (normalized === null || normalized === serverName.trim()) {
    delete next[groupId];
  } else {
    next[groupId] = normalized;
  }
  return next;
}

function parseIds(value: unknown): number[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return [...new Set(value.filter((id): id is number => Number.isSafeInteger(id)))];
}

function parseGroupNames(value: unknown): Record<number, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  const result: Record<number, string> = {};
  for (const [rawKey, rawName] of Object.entries(value)) {
    const id = Number(rawKey);
    if (!Number.isSafeInteger(id) || String(id) !== rawKey || typeof rawName !== "string") {
      continue;
    }
    const name = normalizeGroupName(rawName);
    if (name !== null) {
      result[id] = name;
    }
  }
  return result;
}

/** Reads stored preferences, using the default for each value that is missing or invalid. */
export function parseGuidePreferences(raw: string | null): GuidePreferences {
  const values = parseStoredObject(raw);
  if (!values) {
    return DEFAULT_GUIDE_PREFERENCES;
  }
  const { defaultGroup } = values;
  return {
    hiddenGroupIds: parseIds(values.hiddenGroupIds),
    groupOrder: parseIds(values.groupOrder),
    groupNames: parseGroupNames(values.groupNames),
    density: values.density === "compact" ? "compact" : "comfortable",
    genreColors: values.genreColors !== false,
    defaultGroup:
      defaultGroup === "favorites" ||
      (typeof defaultGroup === "number" && Number.isSafeInteger(defaultGroup))
        ? defaultGroup
        : "all",
  };
}

const store = createProfilePreferencesStore("grainwave.livetv.guide.", parseGuidePreferences);

export const guidePreferencesKey = store.key;

export function useGuidePreferences() {
  return useProfilePreferences(store);
}
