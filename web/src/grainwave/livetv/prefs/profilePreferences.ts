// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useSyncExternalStore } from "react";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";

/** Settings kept on this device, separately for each Silo profile. */
export interface ProfilePreferencesStore<T extends object> {
  key: (profileId: string | null | undefined) => string;
  read: (key: string) => T;
  write: (key: string, value: T) => void;
  subscribe: (listener: () => void) => () => void;
}

/** Reads a stored JSON object, or null when there is none or it is not one. */
export function parseStoredObject(raw: string | null): Record<string, unknown> | null {
  if (!raw) {
    return null;
  }
  try {
    const stored: unknown = JSON.parse(raw);
    return typeof stored === "object" && stored !== null
      ? (stored as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** `parse` must accept anything and use the default for each missing or invalid value. */
export function createProfilePreferencesStore<T extends object>(
  storagePrefix: string,
  parse: (raw: string | null) => T,
): ProfilePreferencesStore<T> {
  const listeners = new Set<() => void>();
  /** Values the browser refused to store; they apply until the page reloads. */
  const unsaved = new Map<string, string>();
  /** Keeps snapshots referentially stable while the stored text is unchanged. */
  const parsed = new Map<string, { raw: string | null; value: T }>();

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

  return {
    key: (profileId) => `${storagePrefix}${profileId || "default"}`,
    read: (key) => {
      const raw = readRaw(key);
      const cached = parsed.get(key);
      if (cached && cached.raw === raw) {
        return cached.value;
      }
      const value = parse(raw);
      parsed.set(key, { raw, value });
      return value;
    },
    write: (key, value) => {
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
    },
    subscribe: (listener) => {
      listeners.add(listener);
      // Fires for changes made in other tabs.
      window.addEventListener("storage", listener);
      return () => {
        listeners.delete(listener);
        window.removeEventListener("storage", listener);
      };
    },
  };
}

export function useProfilePreferences<T extends object>(store: ProfilePreferencesStore<T>) {
  const { profile } = useCurrentProfile();
  const key = store.key(profile?.id);
  const preferences = useSyncExternalStore(store.subscribe, () => store.read(key));
  const update = useCallback(
    (changes: Partial<T>) => store.write(key, { ...store.read(key), ...changes }),
    [store, key],
  );
  return { preferences, update };
}
