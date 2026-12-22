// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_GUIDE_PREFERENCES,
  guidePreferencesKey,
  MAX_GROUP_NAME_LENGTH,
  parseGuidePreferences,
  setGroupName,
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
      groupNames: {
        "10": "  Local News  ",
        "-2": "Merged Sports",
        "11": "   ",
        "12": 42,
        "13": `${"a".repeat(MAX_GROUP_NAME_LENGTH + 15)}`,
        "1.5": "Decimal",
        "01": "Leading zero",
        bad: "Ignored",
      },
      density: "compact",
      genreColors: "no",
      defaultGroup: { id: 1 },
    });
    expect(parseGuidePreferences(raw)).toEqual({
      ...DEFAULT_GUIDE_PREFERENCES,
      hiddenGroupIds: [3],
      groupNames: {
        10: "Local News",
        [-2]: "Merged Sports",
        13: "a".repeat(MAX_GROUP_NAME_LENGTH),
      },
      density: "compact",
    });
  });

  it("ignores non-object groupNames values", () => {
    expect(parseGuidePreferences(JSON.stringify({ groupNames: ["News"] })).groupNames).toEqual({});
    expect(parseGuidePreferences(JSON.stringify({ groupNames: "News" })).groupNames).toEqual({});
  });
});

describe("setGroupName", () => {
  it("stores trimmed names, clamps to 80 characters, and removes overrides on blank or server name", () => {
    const renamed = setGroupName({}, 10, "  My News  ", "News");
    expect(renamed).toEqual({ 10: "My News" });

    const clamped = setGroupName(renamed, -3, `  ${"x".repeat(95)}  `, "Merged");
    expect(clamped).toEqual({ 10: "My News", [-3]: "x".repeat(MAX_GROUP_NAME_LENGTH) });

    // Typing the server name removes the override while keeping other overrides intact.
    const matchedServer = setGroupName(clamped, 10, " News ", "News");
    expect(matchedServer).toEqual({ [-3]: "x".repeat(MAX_GROUP_NAME_LENGTH) });

    // Clearing the name also removes the override.
    const cleared = setGroupName(matchedServer, -3, "   ", "Merged");
    expect(cleared).toEqual({});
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
