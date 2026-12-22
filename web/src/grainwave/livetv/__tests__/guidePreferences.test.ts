// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GUIDE_PREFERENCES,
  guidePreferencesKey,
  parseGuidePreferences,
  useGuidePreferences,
} from "../prefs/guidePreferences";

let profileId = "alice";

vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: { id: profileId } }),
}));

describe("parseGuidePreferences", () => {
  it.each([null, "", "{not json", "null", "[]", '"text"'])("uses the defaults for %j", (raw) => {
    expect(parseGuidePreferences(raw)).toEqual(DEFAULT_GUIDE_PREFERENCES);
  });

  it("keeps valid values next to invalid ones", () => {
    const raw = JSON.stringify({
      hiddenGroupIds: [3, "4", 3, null],
      groupOrder: "2,1",
      density: "compact",
      genreColors: "no",
      defaultGroup: { id: 1 },
    });
    expect(parseGuidePreferences(raw)).toEqual({
      ...DEFAULT_GUIDE_PREFERENCES,
      hiddenGroupIds: [3],
      density: "compact",
    });
  });
});

describe("useGuidePreferences", () => {
  beforeEach(() => {
    window.localStorage.clear();
    profileId = "alice";
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps each profile's preferences apart", () => {
    const { result, rerender } = renderHook(() => useGuidePreferences());
    act(() => result.current.update({ hiddenGroupIds: [7], defaultGroup: 2 }));
    expect(result.current.preferences.hiddenGroupIds).toEqual([7]);

    profileId = "bob";
    rerender();
    expect(result.current.preferences).toEqual(DEFAULT_GUIDE_PREFERENCES);
    act(() => result.current.update({ density: "compact" }));

    profileId = "alice";
    rerender();
    expect(result.current.preferences).toEqual({
      ...DEFAULT_GUIDE_PREFERENCES,
      hiddenGroupIds: [7],
      defaultGroup: 2,
    });
  });

  it("updates other mounted readers without a reload", () => {
    const settings = renderHook(() => useGuidePreferences());
    const guide = renderHook(() => useGuidePreferences());
    act(() => settings.result.current.update({ genreColors: false }));
    expect(guide.result.current.preferences.genreColors).toBe(false);
  });

  it("applies changes made in another tab", () => {
    const { result } = renderHook(() => useGuidePreferences());
    act(() => {
      window.localStorage.setItem(guidePreferencesKey("alice"), '{"density":"compact"}');
      window.dispatchEvent(new StorageEvent("storage"));
    });
    expect(result.current.preferences.density).toBe("compact");
  });

  it("still applies changes when storage is blocked", () => {
    profileId = "blocked";
    const denied = () => {
      throw new DOMException("denied", "SecurityError");
    };
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(denied);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(denied);
    const { result } = renderHook(() => useGuidePreferences());
    expect(result.current.preferences).toEqual(DEFAULT_GUIDE_PREFERENCES);
    act(() => result.current.update({ density: "compact" }));
    expect(result.current.preferences.density).toBe("compact");
  });
});
