// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useSyncExternalStore } from "react";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import type { GroupFilter } from "./channelOrder";

const STORAGE_PREFIX = "grainwave.livetv.guide.";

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

export function guidePreferencesKey(profileId: string | null | undefined): string {
  return `${STORAGE_PREFIX}${profileId || "default"}`;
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
  if (!raw) {
    return DEFAULT_GUIDE_PREFERENCES;
  }
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return DEFAULT_GUIDE_PREFERENCES;
  }
  if (typeof stored !== "object" || stored === null) {
    return DEFAULT_GUIDE_PREFERENCES;
  }
  const values = stored as Partial<Record<keyof GuidePreferences, unknown>>;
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

const listeners = new Set<() => void>();
/** Values the browser refused to store; they apply until the page reloads. */
const unsaved = new Map<string, string>();
/** Keeps snapshots referentially stable while the stored text is unchanged. */
const parsed = new Map<string, { raw: string | null; value: GuidePreferences }>();

function readRaw(key: string): string | null {
  const pending = unsaved.get(key);
  if (pending !== undefined) {
    return pending;
  }
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function readPreferences(key: string): GuidePreferences {
  const raw = readRaw(key);
  const cached = parsed.get(key);
  if (cached && cached.raw === raw) {
    return cached.value;
  }
  const value = parseGuidePreferences(raw);
  parsed.set(key, { raw, value });
  return value;
}

function writePreferences(key: string, value: GuidePreferences): void {
  const raw = JSON.stringify(value);
  try {
    window.localStorage.setItem(key, raw);
    unsaved.delete(key);
  } catch {
    unsaved.set(key, raw);
  }
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Fires for changes made in other tabs.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useGuidePreferences() {
  const { profile } = useCurrentProfile();
  const key = guidePreferencesKey(profile?.id);
  const preferences = useSyncExternalStore(subscribe, () => readPreferences(key));
  const update = useCallback(
    (changes: Partial<GuidePreferences>) =>
      writePreferences(key, { ...readPreferences(key), ...changes }),
    [key],
  );
  return { preferences, update };
}
