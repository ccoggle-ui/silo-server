// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { Bell, CalendarDays, Clock, Info, Play, RefreshCw, Trash2, Trophy } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  useLiveTvAccess,
  useLiveTvChannels,
  useLiveTvReminders,
  useToggleLiveTvReminder,
} from "../api/queries";
import type { ChannelDto, UserReminderDto } from "../api/types";
import { ChannelLogo } from "../components/ChannelLogo";
import { parseSportsChannelId } from "../player/recordingPlayback";
import {
  classifyReminderTiming,
  reminderKey,
  type ReminderTiming,
} from "../reminders/reminderNotifier";

const CLOCK_TICK_MS = 15_000;

const DATE_TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const SECTIONS: ReadonlyArray<{ title: string; timings: readonly ReminderTiming[] }> = [
  { title: "Starting Soon & Live", timings: ["starting_soon", "live_now"] },
  { title: "Upcoming", timings: ["upcoming"] },
  { title: "Past", timings: ["past"] },
];

function formatSpan(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
  }
  return `${Math.floor(hours / 24)}d`;
}

function formatRelativeStart(startUtc: string, timing: ReminderTiming, nowMs: number): string {
  const untilStartMs = Date.parse(startUtc) - nowMs;
  switch (timing) {
    case "upcoming":
    case "starting_soon":
      return `In ${formatSpan(untilStartMs)}`;
    case "live_now":
      return "Live now";
    case "past":
      return Number.isFinite(untilStartMs) ? `Started ${formatSpan(-untilStartMs)} ago` : "Past";
  }
}

function showSuccessToast(message: string): void {
  toast.success(message);
}

function showErrorToast(message: string): void {
  toast.error(message);
}

interface ReminderRowProps {
  baseUrl: string | null;
  reminder: UserReminderDto;
  channel: ChannelDto | undefined;
  nowMs: number;
  isRemoving: boolean;
  isDisabled: boolean;
  onRemove: () => void;
}

function ReminderRow({
  baseUrl,
  reminder,
  channel,
  nowMs,
  isRemoving,
  isDisabled,
  onRemove,
}: ReminderRowProps) {
  const isGame = reminder.kind === "game";
  const channelId = parseSportsChannelId(reminder.channelId);
  const timing = classifyReminderTiming(reminder.startUtc, nowMs);
  const startMs = Date.parse(reminder.startUtc);

  return (
    <li className="hover:bg-accent/30 flex flex-col gap-3 px-3 py-3.5 transition-colors sm:flex-row sm:items-center sm:gap-4 sm:px-4">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        {channel ? (
          <ChannelLogo baseUrl={baseUrl} channel={channel} />
        ) : (
          <span className="border-border/70 bg-muted/60 text-muted-foreground flex h-10 w-14 shrink-0 items-center justify-center rounded-lg border">
            {isGame ? (
              <Trophy className="size-4" aria-hidden="true" />
            ) : (
              <Bell className="size-4" aria-hidden="true" />
            )}
          </span>
        )}
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="text-foreground min-w-0 text-sm font-semibold wrap-anywhere">
              {reminder.title}
            </h3>
            <Badge variant="secondary">{isGame ? "Game" : "Show"}</Badge>
          </div>
          <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            {channel ? <span className="font-medium">{channel.name}</span> : null}
            {Number.isFinite(startMs) ? (
              <span className="inline-flex items-center gap-1 tabular-nums">
                <Clock className="size-3 shrink-0" aria-hidden="true" />
                <time dateTime={reminder.startUtc}>{DATE_TIME_FORMATTER.format(startMs)}</time>
              </span>
            ) : null}
            <span
              className={cn(
                "font-medium tabular-nums",
                timing === "live_now" && "text-destructive-label",
                timing === "starting_soon" && "text-warning-label",
              )}
            >
              {formatRelativeStart(reminder.startUtc, timing, nowMs)}
            </span>
          </p>
        </div>
      </div>

      <div className="flex shrink-0 items-center justify-end gap-2">
        {channelId !== null ? (
          <Button asChild size="sm" variant="secondary">
            <Link
              to={`/tv/watch/${channelId}`}
              aria-label={`Watch ${channel?.name ?? `channel ${channelId}`} for ${reminder.title}`}
            >
              <Play className="size-3.5 fill-current" aria-hidden="true" />
              Watch
            </Link>
          </Button>
        ) : null}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={isDisabled}
          aria-label={`Remove reminder for ${reminder.title}`}
          onClick={onRemove}
          className="text-muted-foreground hover:text-destructive-label"
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
          {isRemoving ? "Removing..." : "Remove"}
        </Button>
      </div>
    </li>
  );
}

export function RemindersPage() {
  const { baseUrl } = useLiveTvAccess();
  const remindersQuery = useLiveTvReminders(baseUrl);
  const channelsQuery = useLiveTvChannels(baseUrl);
  const toggleReminder = useToggleLiveTvReminder(baseUrl);

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(interval);
  }, []);

  const channelById = useMemo(
    () => new Map((channelsQuery.data?.channels ?? []).map((channel) => [channel.id, channel])),
    [channelsQuery.data],
  );
  const reminders = useMemo(
    () =>
      [...(remindersQuery.data?.reminders ?? [])].sort(
        (a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc),
      ),
    [remindersQuery.data],
  );

  const removingKey =
    toggleReminder.isPending && toggleReminder.variables
      ? reminderKey(toggleReminder.variables)
      : null;

  const handleRemove = (reminder: UserReminderDto) => {
    toggleReminder.mutate(reminder, {
      onSuccess: () => {
        showSuccessToast(`Reminder removed for ${reminder.title}`);
      },
      onError: () => {
        showErrorToast(`Could not remove the reminder for ${reminder.title}. Try again.`);
      },
    });
  };

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <div className="border-info/30 bg-info/10 text-info-label flex items-start gap-2.5 rounded-xl border p-3.5 text-sm">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          Reminders sync across your devices. In a browser, you are alerted while any Grainwave tab
          is open.
        </p>
      </div>

      {remindersQuery.isLoading || (!baseUrl && !remindersQuery.data) ? (
        <div className="space-y-3" role="status" aria-label="Loading reminders">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : !remindersQuery.data ? (
        <div className="border-border bg-card flex flex-col items-center gap-3 rounded-2xl border p-8 text-center">
          <h2 className="text-foreground text-base font-semibold">Unable to load reminders</h2>
          <p className="text-muted-foreground max-w-md text-sm">
            {remindersQuery.error?.message ?? "Something went wrong while loading reminders."}
          </p>
          <Button type="button" variant="outline" onClick={() => void remindersQuery.refetch()}>
            <RefreshCw className="size-4" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : reminders.length === 0 ? (
        <div className="border-border bg-card flex flex-col items-center gap-3 rounded-2xl border p-10 text-center">
          <div className="bg-muted text-muted-foreground flex size-11 items-center justify-center rounded-full">
            <Bell className="size-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-foreground text-base font-semibold">No reminders set</h2>
            <p className="text-muted-foreground max-w-sm text-sm">
              Choose Remind Me on an upcoming show or game to get an alert when it starts.
            </p>
          </div>
          <div className="mt-1 flex flex-wrap justify-center gap-2">
            <Button asChild variant="outline">
              <Link to="/tv/guide">
                <CalendarDays className="size-4" aria-hidden="true" />
                Open TV Guide
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/tv/sports">
                <Trophy className="size-4" aria-hidden="true" />
                Browse Sports
              </Link>
            </Button>
          </div>
        </div>
      ) : (
        SECTIONS.map(({ title, timings }) => {
          const items = reminders.filter((reminder) =>
            timings.includes(classifyReminderTiming(reminder.startUtc, nowMs)),
          );
          if (items.length === 0) {
            return null;
          }
          // Upcoming lists run soonest first; the past list runs most recent first.
          const ordered = title === "Past" ? items.reverse() : items;
          return (
            <section key={title} aria-label={title} className="space-y-2.5">
              <h2 className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                {title} ({items.length})
              </h2>
              <ul className="divide-border/60 border-border/80 bg-card/70 divide-y overflow-hidden rounded-xl border">
                {ordered.map((reminder) => {
                  const key = reminderKey(reminder);
                  const channelId = parseSportsChannelId(reminder.channelId);
                  return (
                    <ReminderRow
                      key={key}
                      baseUrl={baseUrl}
                      reminder={reminder}
                      channel={channelId === null ? undefined : channelById.get(channelId)}
                      nowMs={nowMs}
                      isRemoving={removingKey === key}
                      isDisabled={toggleReminder.isPending}
                      onRemove={() => handleRemove(reminder)}
                    />
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}

export default RemindersPage;
