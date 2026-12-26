// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_RECORDING_PREFERENCES,
  parseRecordingPreferences,
  recordingPreferencesKey,
  useRecordingPreferences,
} from "../prefs/recordingPreferences";

let profileId = "alice";

vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: { id: profileId } }),
}));

describe("parseRecordingPreferences", () => {
  it.each([
    null,
    "{not json",
    "null",
    "[]",
    '{"padStartMinutes":"5","padEndMinutes":null}',
    '{"padStartMinutes":-1,"padEndMinutes":61}',
    '{"padStartMinutes":3,"padEndMinutes":2.5}',
  ])("uses 1 and 5 minutes for %j", (raw) => {
    expect(parseRecordingPreferences(raw)).toEqual({ padStartMinutes: 1, padEndMinutes: 5 });
  });

  it("keeps a valid value, including none, next to an invalid one", () => {
    expect(parseRecordingPreferences('{"padStartMinutes":0,"padEndMinutes":"x"}')).toEqual({
      padStartMinutes: 0,
      padEndMinutes: 5,
    });
  });
});

describe("useRecordingPreferences", () => {
  beforeEach(() => {
    window.localStorage.clear();
    profileId = "alice";
  });

  it("stores the choice for the current profile only", () => {
    const { result, rerender } = renderHook(() => useRecordingPreferences());
    act(() => result.current.update({ padEndMinutes: 30 }));
    expect(
      parseRecordingPreferences(window.localStorage.getItem(recordingPreferencesKey("alice"))),
    ).toEqual({ padStartMinutes: 1, padEndMinutes: 30 });

    profileId = "bob";
    rerender();
    expect(result.current.preferences).toEqual(DEFAULT_RECORDING_PREFERENCES);
  });
});
