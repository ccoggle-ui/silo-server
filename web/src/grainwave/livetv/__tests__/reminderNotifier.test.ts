// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { UserReminderDto } from "../api/types";
import {
  classifyReminderTiming,
  findDueReminders,
  reminderKey,
} from "../reminders/reminderNotifier";

const NOW_MS = Date.parse("2026-12-21T20:00:00Z");
const MINUTE_MS = 60_000;

function reminderAt(offsetMs: number, refId = "prog-1", kind = "programme"): UserReminderDto {
  return {
    kind,
    refId,
    channelId: "10",
    startUtc: new Date(NOW_MS + offsetMs).toISOString(),
    title: "Evening News",
  };
}

describe("findDueReminders", () => {
  const none: ReadonlySet<string> = new Set();

  it.each([
    ["just before the lead window", 2 * MINUTE_MS + 1, false],
    ["at the lead boundary", 2 * MINUTE_MS, true],
    ["at the start time", 0, true],
    ["at the grace boundary", -15 * MINUTE_MS, true],
    ["just after the grace window", -15 * MINUTE_MS - 1, false],
  ])("evaluates a reminder %s", (_label, offsetMs, due) => {
    const reminder = reminderAt(offsetMs);
    expect(findDueReminders([reminder], NOW_MS, none)).toEqual(due ? [reminder] : []);
  });

  it("honours custom lead and grace windows", () => {
    const early = reminderAt(5 * MINUTE_MS, "early");
    const late = reminderAt(-5 * MINUTE_MS, "late");
    expect(findDueReminders([early, late], NOW_MS, none, 10 * MINUTE_MS, MINUTE_MS)).toEqual([
      early,
    ]);
  });

  it("skips handled reminders without hiding another kind that shares the refId", () => {
    const programme = reminderAt(0, "shared", "programme");
    const game = reminderAt(0, "shared", "game");
    const handled = new Set([reminderKey(programme)]);
    expect(findDueReminders([programme, game], NOW_MS, handled)).toEqual([game]);
  });

  it("ignores reminders with an invalid start time", () => {
    const invalid = { ...reminderAt(0), startUtc: "not-a-date" };
    expect(findDueReminders([invalid], NOW_MS, none)).toEqual([]);
  });
});

describe("classifyReminderTiming", () => {
  it.each([
    [2 * MINUTE_MS + 1, "upcoming"],
    [2 * MINUTE_MS, "starting_soon"],
    [1, "starting_soon"],
    [0, "live_now"],
    [-15 * MINUTE_MS, "live_now"],
    [-15 * MINUTE_MS - 1, "past"],
  ])("classifies a start %d ms away as %s", (offsetMs, expected) => {
    expect(classifyReminderTiming(new Date(NOW_MS + offsetMs).toISOString(), NOW_MS)).toBe(
      expected,
    );
  });

  it("treats an invalid start time as past", () => {
    expect(classifyReminderTiming("not-a-date", NOW_MS)).toBe("past");
  });
});
