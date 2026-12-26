// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useId, useState } from "react";
import { AlertCircle, Bell, BellRing, Check, CircleDot, Clock, Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import {
  useLiveTvAccess,
  useLiveTvRecordings,
  useScheduleLiveTvRecording,
  useToggleLiveTvReminder,
} from "../api/queries";
import type { ChannelDto, GuideProgrammeDto, RecordingDto, UserReminderDto } from "../api/types";
import { describeRecordingError, describeRecordingNotice } from "../player/recordingPlayback";
import { useRecordingPreferences, type RecordingPreferences } from "../prefs/recordingPreferences";
import { ChannelLogo } from "./ChannelLogo";
import { RecordingPaddingSelect } from "./RecordingPaddingSelect";
import { useReturnFocus } from "./useReturnFocus";

export interface ProgrammeSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  baseUrl: string | null;
  channel: ChannelDto | null;
  programme: GuideProgrammeDto | null;
  reminders: UserReminderDto[];
  onWatchChannel: (channelId: number) => void;
}

const TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

const DAY_FORMATTER = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

function formatDuration(minutes: number): string {
  const safeMinutes = Math.max(1, Math.round(minutes));
  const hours = Math.floor(safeMinutes / 60);
  const rem = safeMinutes % 60;
  if (hours === 0) {
    return `${rem} min`;
  }
  if (rem === 0) {
    return `${hours}h`;
  }
  return `${hours}h ${rem}m`;
}

function formatDayPrefix(date: Date, now: Date): string {
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (sameDay) {
    return "Today";
  }

  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  if (
    date.getFullYear() === tomorrow.getFullYear() &&
    date.getMonth() === tomorrow.getMonth() &&
    date.getDate() === tomorrow.getDate()
  ) {
    return "Tomorrow";
  }

  return DAY_FORMATTER.format(date);
}

/** Allows for a recording end time that was rounded or stored without seconds. */
const END_TOLERANCE_MS = 60_000;

/**
 * Finds the scheduled or active recording of a programme. The gateway does not return the
 * programme id, so this compares times. A recording that starts mid-programme still ends with
 * it; one that only runs a little into the next programme does not count for that one.
 */
function findProgrammeRecording(
  recordings: RecordingDto[],
  channelId: number,
  startMs: number,
  endMs: number,
): RecordingDto | null {
  const match = recordings.find((recording) => {
    if (
      recording.channelId !== channelId ||
      (recording.status !== "scheduled" && recording.status !== "in_progress")
    ) {
      return false;
    }
    const recordingEndMs = Date.parse(recording.end);
    const overlapMs =
      Math.min(endMs, recordingEndMs) - Math.max(startMs, Date.parse(recording.start));
    return (
      overlapMs > 0 &&
      (Math.abs(recordingEndMs - endMs) <= END_TOLERANCE_MS || overlapMs >= (endMs - startMs) / 2)
    );
  });
  return match ?? null;
}

function showSuccessToast(message: string, description?: string | null): void {
  toast.success(message, { description });
}

function showErrorToast(message: string): void {
  toast.error(message);
}

export function ProgrammeSheet({
  open,
  onOpenChange,
  baseUrl,
  channel,
  programme,
  reminders,
  onWatchChannel,
}: ProgrammeSheetProps) {
  const returnFocus = useReturnFocus();
  const scheduleRecording = useScheduleLiveTvRecording(baseUrl);
  const toggleReminder = useToggleLiveTvReminder(baseUrl);
  const recordingsQuery = useLiveTvRecordings(baseUrl, open);
  const { me } = useLiveTvAccess();
  const hasPadding = Boolean(me?.features?.includes("dvr.padding"));
  const { preferences: savedPadding } = useRecordingPreferences();
  const paddingId = useId();

  /** Choices made here apply to this one recording; the saved settings stay as they are. */
  const [paddingChoice, setPaddingChoice] = useState<{
    programmeId: string;
    changes: Partial<RecordingPreferences>;
  } | null>(null);

  /** Covers the moment between a successful request and the refetched recordings list. */
  const [justRecorded, setJustRecorded] = useState<{
    programmeId: string;
    status: string;
    at: number;
  } | null>(null);
  const [recordingErrorState, setRecordingErrorState] = useState<{
    programmeId: string;
    message: string;
  } | null>(null);

  const nowDate = new Date();
  const nowMs = nowDate.getTime();
  const startMs = programme ? Date.parse(programme.start) : Number.NaN;
  const endMs = programme ? Date.parse(programme.end) : Number.NaN;
  const hasValidWindow = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs;

  const isPast = hasValidWindow && endMs <= nowMs;
  const isLive = hasValidWindow && startMs <= nowMs && nowMs < endMs;
  const isFuture = hasValidWindow && startMs > nowMs;

  const progressPct = isLive
    ? Math.min(100, Math.max(0, ((nowMs - startMs) / (endMs - startMs)) * 100))
    : 0;
  const remainingMinutes = isLive ? Math.max(1, Math.ceil((endMs - nowMs) / 60_000)) : 0;
  const durationMinutes = hasValidWindow ? (endMs - startMs) / 60_000 : 0;
  const airDateLabel = hasValidWindow ? formatDayPrefix(new Date(startMs), nowDate) : null;
  const timeRangeLabel = hasValidWindow
    ? `${TIME_FORMATTER.format(new Date(startMs))} – ${TIME_FORMATTER.format(new Date(endMs))}`
    : null;
  const statusLabel = isLive ? "Airing Now" : isFuture ? "Upcoming" : isPast ? "Ended" : null;

  const hasReminder = Boolean(
    programme && reminders.some((item) => item.kind === "programme" && item.refId === programme.id),
  );
  const existingRecording =
    channel && hasValidWindow
      ? findProgrammeRecording(recordingsQuery.data?.recordings ?? [], channel.id, startMs, endMs)
      : null;
  const pendingStatus =
    justRecorded &&
    justRecorded.programmeId === programme?.id &&
    recordingsQuery.dataUpdatedAt <= justRecorded.at
      ? justRecorded.status
      : null;
  const recordingStatus = existingRecording?.status ?? pendingStatus;
  const isRecorded = recordingStatus !== null;
  const isRecordingNow = recordingStatus === "in_progress";
  const paddingChanges =
    paddingChoice && paddingChoice.programmeId === programme?.id ? paddingChoice.changes : null;
  const padding: RecordingPreferences = { ...savedPadding, ...paddingChanges };
  const showPadding = hasPadding && hasValidWindow && !isPast && !isRecorded;
  const activeRecordingError =
    programme && recordingErrorState?.programmeId === programme.id
      ? recordingErrorState.message
      : null;

  const categories = programme
    ? Array.from(new Set((programme.category ?? []).map((item) => item.trim()).filter(Boolean)))
    : [];

  const handleWatch = () => {
    if (!channel) {
      return;
    }
    onOpenChange(false);
    onWatchChannel(channel.id);
  };

  const choosePadding = (changes: Partial<RecordingPreferences>) => {
    if (programme) {
      setPaddingChoice({ programmeId: programme.id, changes: { ...paddingChanges, ...changes } });
    }
  };

  const handleRecord = async () => {
    if (!channel || !programme || isPast || isRecorded) {
      return;
    }
    setRecordingErrorState(null);
    try {
      const recording = await scheduleRecording.mutateAsync({
        channelId: channel.id,
        programmeId: programme.id,
        start: programme.start,
        end: programme.end,
        title: programme.title,
        ...(hasPadding && {
          padStartMinutes: isLive ? 0 : padding.padStartMinutes,
          padEndMinutes: padding.padEndMinutes,
        }),
      });
      setJustRecorded({ programmeId: programme.id, status: recording.status, at: Date.now() });
      showSuccessToast(
        recording.status === "in_progress"
          ? `Recording ${programme.title}`
          : `Recording scheduled for ${programme.title}`,
        describeRecordingNotice(recording),
      );
    } catch (error: unknown) {
      const message = describeRecordingError(error);
      setRecordingErrorState({ programmeId: programme.id, message });
      showErrorToast(message);
    }
  };

  const handleToggleReminder = async () => {
    if (!channel || !programme || isPast || isLive) {
      return;
    }
    const wasSet = hasReminder;
    try {
      await toggleReminder.mutateAsync({
        kind: "programme",
        refId: programme.id,
        channelId: String(channel.id),
        startUtc: programme.start,
        title: programme.title,
      });
      showSuccessToast(
        wasSet ? `Reminder removed for ${programme.title}` : `Reminder set for ${programme.title}`,
      );
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Failed to update program reminder.";
      showErrorToast(message);
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent {...returnFocus} side="right" className="w-full gap-0 p-0 sm:max-w-md">
        {channel && programme ? (
          <div className="flex h-full min-h-0 flex-col">
            <SheetHeader className="border-border/70 border-b px-5 pt-5 pb-4">
              <div className="mb-3 flex items-center gap-3 pe-7">
                <ChannelLogo baseUrl={baseUrl} channel={channel} size="md" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    {channel.number != null ? (
                      <span className="text-muted-foreground font-mono text-xs font-semibold tabular-nums">
                        {channel.number}
                      </span>
                    ) : null}
                    <span className="text-foreground truncate text-sm font-medium">
                      {channel.name}
                    </span>
                  </div>
                  {hasValidWindow ? (
                    <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                      <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {formatDayPrefix(new Date(startMs), nowDate)} ·{" "}
                        {TIME_FORMATTER.format(new Date(startMs))} –{" "}
                        {TIME_FORMATTER.format(new Date(endMs))}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDuration(durationMinutes)}</span>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {isLive ? (
                  <Badge variant="destructive" className="gap-1 px-2 py-0.5 text-[0.6875rem]">
                    <CircleDot className="size-3" aria-hidden="true" />
                    LIVE
                  </Badge>
                ) : isPast ? (
                  <Badge
                    variant="secondary"
                    className="border-border/70 bg-muted text-muted-foreground border px-2 py-0.5 text-[0.6875rem]"
                  >
                    ENDED
                  </Badge>
                ) : isFuture ? (
                  <Badge className="bg-info/18 text-info-label border-info/30 border px-2 py-0.5 text-[0.6875rem]">
                    UPCOMING
                  </Badge>
                ) : null}
                {programme.isNew ? (
                  <Badge className="bg-info/18 text-info-label border-info/30 border px-2 py-0.5 text-[0.6875rem]">
                    NEW
                  </Badge>
                ) : null}
                {programme.isPremiere ? (
                  <Badge className="bg-warning/18 text-warning-label border-warning/30 border px-2 py-0.5 text-[0.6875rem]">
                    PREMIERE
                  </Badge>
                ) : null}
              </div>

              <SheetTitle className="mt-1 text-lg leading-snug">{programme.title}</SheetTitle>
              {programme.subTitle ? (
                <SheetDescription className="text-foreground/80 text-sm">
                  {programme.subTitle}
                </SheetDescription>
              ) : (
                <SheetDescription className="sr-only">
                  Program details for {programme.title} on {channel.name}
                </SheetDescription>
              )}
            </SheetHeader>

            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
              {isLive ? (
                <div className="border-border/70 bg-card/80 space-y-2 rounded-xl border p-3.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-foreground font-medium">Currently airing</span>
                    <span className="text-muted-foreground tabular-nums">
                      {remainingMinutes} min remaining
                    </span>
                  </div>
                  <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
                    <div
                      className="bg-primary h-full rounded-full transition-[width] duration-300"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              ) : null}

              <dl className="border-border/70 bg-card/70 grid grid-cols-2 gap-x-4 gap-y-3 rounded-xl border p-3.5 text-xs">
                {statusLabel ? (
                  <div className="space-y-1">
                    <dt className="text-muted-foreground font-medium">Status</dt>
                    <dd>
                      {isLive ? (
                        <Badge variant="destructive" className="gap-1 px-1.5 py-0 text-[0.6875rem]">
                          <CircleDot className="size-2.5" aria-hidden="true" />
                          {statusLabel}
                        </Badge>
                      ) : isFuture ? (
                        <Badge className="bg-info/18 text-info-label border-info/30 border px-1.5 py-0 text-[0.6875rem]">
                          {statusLabel}
                        </Badge>
                      ) : (
                        <Badge
                          variant="secondary"
                          className="border-border/70 bg-muted text-muted-foreground border px-1.5 py-0 text-[0.6875rem]"
                        >
                          {statusLabel}
                        </Badge>
                      )}
                    </dd>
                  </div>
                ) : null}

                {airDateLabel ? (
                  <div className="space-y-1">
                    <dt className="text-muted-foreground font-medium">Air Date</dt>
                    <dd className="text-foreground font-medium">{airDateLabel}</dd>
                  </div>
                ) : null}

                {timeRangeLabel ? (
                  <div className="space-y-1">
                    <dt className="text-muted-foreground font-medium">Broadcast Time</dt>
                    <dd className="text-foreground font-medium tabular-nums">{timeRangeLabel}</dd>
                  </div>
                ) : null}

                {hasValidWindow ? (
                  <div className="space-y-1">
                    <dt className="text-muted-foreground font-medium">Duration</dt>
                    <dd className="text-foreground font-medium tabular-nums">
                      {formatDuration(durationMinutes)}
                    </dd>
                  </div>
                ) : null}

                <div className="col-span-2 min-w-0 space-y-1">
                  <dt className="text-muted-foreground font-medium">Channel</dt>
                  <dd className="text-foreground truncate font-medium tabular-nums">
                    {channel.number != null ? `Ch ${channel.number} · ` : ""}
                    {channel.name}
                  </dd>
                </div>
              </dl>

              {categories.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {categories.map((genre) => (
                    <Badge
                      key={genre}
                      variant="secondary"
                      className="border-border/60 bg-secondary/80 border text-xs font-normal"
                    >
                      {genre}
                    </Badge>
                  ))}
                </div>
              ) : null}

              <div className="space-y-1.5">
                <h2 className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                  About
                </h2>
                <p className="text-foreground/90 text-sm leading-relaxed whitespace-pre-line">
                  {programme.desc?.trim() || "No program description available."}
                </p>
              </div>

              {activeRecordingError ? (
                <div
                  role="alert"
                  className="border-destructive/40 bg-destructive/10 text-destructive-label flex items-start gap-2.5 rounded-xl border p-3 text-xs leading-relaxed"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{activeRecordingError}</span>
                </div>
              ) : null}
            </div>

            <div className="border-border/70 bg-background/95 mt-auto flex flex-col gap-2.5 border-t px-5 py-4">
              <Button type="button" size="lg" className="w-full" onClick={handleWatch}>
                <Play className="size-4 fill-current" aria-hidden="true" />
                {isLive ? "Watch Live" : "Watch Channel Live"}
              </Button>

              <div className="grid grid-cols-2 gap-2.5">
                <Button
                  type="button"
                  variant={isRecorded ? "secondary" : "outline"}
                  disabled={!baseUrl || scheduleRecording.isPending || isPast || isRecorded}
                  onClick={() => void handleRecord()}
                  className={cn(
                    isRecorded &&
                      (isRecordingNow
                        ? "border-destructive/40 bg-destructive/10 text-destructive-label border disabled:opacity-100"
                        : "border-success/40 bg-success/15 text-success-label border disabled:opacity-100"),
                    isPast &&
                      !isRecorded &&
                      "disabled:border-border/70 disabled:bg-muted/40 disabled:text-muted-foreground disabled:opacity-65",
                  )}
                >
                  {scheduleRecording.isPending ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : isRecordingNow ? (
                    <CircleDot className="size-4 motion-safe:animate-pulse" aria-hidden="true" />
                  ) : isRecorded ? (
                    <Check className="size-4" aria-hidden="true" />
                  ) : (
                    <CircleDot
                      className={cn("size-4", isPast ? "text-muted-foreground" : "text-red-500")}
                      aria-hidden="true"
                    />
                  )}
                  {isRecordingNow ? "Recording" : isRecorded ? "Scheduled" : "Record"}
                </Button>

                <Button
                  type="button"
                  variant={hasReminder && isFuture ? "secondary" : "outline"}
                  disabled={!baseUrl || toggleReminder.isPending || isPast || isLive}
                  onClick={() => void handleToggleReminder()}
                  className={cn(
                    hasReminder &&
                      isFuture &&
                      "border-primary/40 bg-primary/15 text-foreground font-semibold",
                    (isPast || isLive) &&
                      "disabled:border-border/70 disabled:bg-muted/40 disabled:text-muted-foreground disabled:opacity-65",
                  )}
                >
                  {toggleReminder.isPending ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : hasReminder && isFuture ? (
                    <BellRing className="size-4" aria-hidden="true" />
                  ) : (
                    <Bell className="size-4" aria-hidden="true" />
                  )}
                  {isPast
                    ? "Already Aired"
                    : isLive
                      ? "Airing Now"
                      : hasReminder
                        ? "Reminder Set"
                        : "Remind Me"}
                </Button>
              </div>

              {showPadding ? (
                <div
                  role="group"
                  aria-label="Extra recording time"
                  className="grid grid-cols-2 gap-2.5"
                >
                  {isLive ? null : (
                    <div className="min-w-0 space-y-1">
                      <label
                        htmlFor={`${paddingId}-start`}
                        className="text-muted-foreground block text-xs font-medium"
                      >
                        Start early
                      </label>
                      <RecordingPaddingSelect
                        id={`${paddingId}-start`}
                        minutes={padding.padStartMinutes}
                        onChange={(minutes) => choosePadding({ padStartMinutes: minutes })}
                        disabled={scheduleRecording.isPending}
                        className="w-full"
                      />
                    </div>
                  )}
                  <div className="min-w-0 space-y-1">
                    <label
                      htmlFor={`${paddingId}-end`}
                      className="text-muted-foreground block text-xs font-medium"
                    >
                      End late
                    </label>
                    <RecordingPaddingSelect
                      id={`${paddingId}-end`}
                      minutes={padding.padEndMinutes}
                      onChange={(minutes) => choosePadding({ padEndMinutes: minutes })}
                      disabled={scheduleRecording.isPending}
                      className="w-full"
                    />
                  </div>
                </div>
              ) : null}

              {isPast ? (
                <p className="text-muted-foreground flex items-center justify-center gap-1.5 text-center text-xs">
                  <Clock className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>Past programs cannot be recorded</span>
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

export default ProgrammeSheet;
