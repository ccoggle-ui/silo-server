// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  createProfilePreferencesStore,
  parseStoredObject,
  useProfilePreferences,
} from "./profilePreferences";

/** The gateway accepts 0 to 60 minutes on each side. */
export const RECORDING_PADDING_CHOICES: readonly number[] = [0, 1, 2, 5, 10, 15, 30, 60];

/** Extra time recorded around a program, kept on this device for each Silo profile. */
export interface RecordingPreferences {
  padStartMinutes: number;
  padEndMinutes: number;
}

export const DEFAULT_RECORDING_PREFERENCES: RecordingPreferences = {
  padStartMinutes: 1,
  padEndMinutes: 5,
};

function parseMinutes(value: unknown, fallback: number): number {
  return typeof value === "number" && RECORDING_PADDING_CHOICES.includes(value) ? value : fallback;
}

/** Reads stored preferences, using the default for each value that is missing or invalid. */
export function parseRecordingPreferences(raw: string | null): RecordingPreferences {
  const values = parseStoredObject(raw);
  return {
    padStartMinutes: parseMinutes(
      values?.padStartMinutes,
      DEFAULT_RECORDING_PREFERENCES.padStartMinutes,
    ),
    padEndMinutes: parseMinutes(values?.padEndMinutes, DEFAULT_RECORDING_PREFERENCES.padEndMinutes),
  };
}

const store = createProfilePreferencesStore(
  "grainwave.livetv.recording.",
  parseRecordingPreferences,
);

export const recordingPreferencesKey = store.key;

export function useRecordingPreferences() {
  return useProfilePreferences(store);
}
