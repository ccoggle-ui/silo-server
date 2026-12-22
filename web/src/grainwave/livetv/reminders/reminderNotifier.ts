// SPDX-License-Identifier: AGPL-3.0-or-later
import type { UserReminderDto } from "../api/types";

/** Notify up to this long before the start time. */
export const DEFAULT_REMINDER_LEAD_MS = 2 * 60_000;
/** Still notify this long after the start time, for a tab opened late. */
export const DEFAULT_REMINDER_GRACE_MS = 15 * 60_000;

export type ReminderTiming = "upcoming" | "starting_soon" | "live_now" | "past";

export function reminderKey(reminder: Pick<UserReminderDto, "kind" | "refId">): string {
  return `${reminder.kind}:${reminder.refId}`;
}

/**
 * Returns reminders inside `[start - leadMs, start + graceMs]` that have not
 * been handled yet. Reminders with an invalid start time are never due.
 */
export function findDueReminders(
  reminders: UserReminderDto[],
  nowMs: number,
  handledKeys: ReadonlySet<string>,
  leadMs: number = DEFAULT_REMINDER_LEAD_MS,
  graceMs: number = DEFAULT_REMINDER_GRACE_MS,
): UserReminderDto[] {
  return reminders.filter((reminder) => {
    if (handledKeys.has(reminderKey(reminder))) {
      return false;
    }
    const untilStartMs = Date.parse(reminder.startUtc) - nowMs;
    return untilStartMs <= leadMs && untilStartMs >= -graceMs;
  });
}

/** Classifies a start time using the default lead and grace windows. Invalid times are "past". */
export function classifyReminderTiming(
  startUtc: string,
  nowMs: number = Date.now(),
): ReminderTiming {
  const untilStartMs = Date.parse(startUtc) - nowMs;
  if (untilStartMs > DEFAULT_REMINDER_LEAD_MS) {
    return "upcoming";
  }
  if (untilStartMs > 0) {
    return "starting_soon";
  }
  if (untilStartMs >= -DEFAULT_REMINDER_GRACE_MS) {
    return "live_now";
  }
  return "past";
}
