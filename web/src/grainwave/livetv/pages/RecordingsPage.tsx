// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useId, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link } from "react-router";
import {
  AlertCircle,
  AlertTriangle,
  CalendarDays,
  CircleDot,
  Clock,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  Video,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  useDeleteLiveTvRecording,
  useLiveTvAccess,
  useLiveTvChannels,
  useLiveTvRecordings,
  useScheduleLiveTvRecording,
  useStopLiveTvRecording,
} from "../api/queries";
import { GatewayProblemError } from "../api/gatewayClient";
import type { ChannelDto, RecordingDto } from "../api/types";
import { ChannelLogo } from "../components/ChannelLogo";
import { describeRecordingError, describeRecordingNotice } from "../player/recordingPlayback";
import { useReturnFocus } from "../components/useReturnFocus";

const RECORDING_LIMIT = 50;
const RECORDING_WARNING_COUNT = 45;
/** The gateway rejects longer recordings. */
const MAX_RECORDING_MS = 24 * 60 * 60_000;
const DEFAULT_RECORDING_MS = 60 * 60_000;
const MAX_CHANNEL_MATCHES = 50;
/** Shorter recordings show their exact length, such as "1m 25s". */
const EXACT_DURATION_MS = 5 * 60_000;
/** Smaller differences between the recorded and the programme's own times are not worth a note. */
const RECORD_WINDOW_TOLERANCE_MS = 60_000;

type StatusFilter = "all" | "ready" | "recording" | "scheduled" | "failed";

const STATUS_FILTERS: ReadonlyArray<{ id: StatusFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "ready", label: "Ready" },
  { id: "recording", label: "Recording" },
  { id: "scheduled", label: "Scheduled" },
  { id: "failed", label: "Failed" },
];

const DATE_FORMATTER = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

const TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

function matchesFilter(recording: RecordingDto, filter: StatusFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "ready":
      return (
        recording.status === "completed" || (recording.status === "stopped" && recording.playable)
      );
    case "recording":
      return recording.status === "in_progress";
    case "scheduled":
      return recording.status === "scheduled";
    case "failed":
      return recording.status === "failed";
  }
}

/** Active recordings first, then the soonest scheduled, then the newest finished. */
function compareRecordings(a: RecordingDto, b: RecordingDto): number {
  const rank = (recording: RecordingDto) =>
    recording.status === "in_progress" ? 0 : recording.status === "scheduled" ? 1 : 2;
  const byRank = rank(a) - rank(b);
  if (byRank !== 0) {
    return byRank;
  }
  const byStart = Date.parse(a.start) - Date.parse(b.start);
  return rank(a) === 2 ? -byStart : byStart;
}

function formatDuration(ms: number): string {
  // Rounding a short recording to minutes can contradict the times shown next to it.
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (ms < EXACT_DURATION_MS && seconds % 60 !== 0) {
    const wholeMinutes = Math.floor(seconds / 60);
    return wholeMinutes === 0 ? `${seconds}s` : `${wholeMinutes}m ${seconds % 60}s`;
  }
  const minutes = Math.max(1, Math.round(ms / 60_000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) {
    return `${rest} min`;
  }
  return rest === 0 ? `${hours}h` : `${hours}h ${rest}m`;
}

function formatWindow(recording: RecordingDto): string | null {
  const start = Date.parse(recording.start);
  const end = Date.parse(recording.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return null;
  }
  const range = `${TIME_FORMATTER.format(start)} - ${TIME_FORMATTER.format(end)}`;
  // Non-breaking, so a narrow row wraps before the length and never inside it.
  const duration = formatDuration(end - start).replaceAll(" ", "\u00a0");
  return `${DATE_FORMATTER.format(start)}, ${range} (${duration})`;
}

/** What an upcoming or running recording really covers, when that is not the programme's own time. */
function formatRecordWindow(recording: RecordingDto): string | null {
  if (recording.status !== "scheduled" && recording.status !== "in_progress") {
    return null;
  }
  const start = Date.parse(recording.recordStart ?? recording.start);
  const end = Date.parse(recording.recordEnd ?? recording.end);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    return null;
  }
  const isDifferent =
    Math.abs(start - Date.parse(recording.start)) > RECORD_WINDOW_TOLERANCE_MS ||
    Math.abs(end - Date.parse(recording.end)) > RECORD_WINDOW_TOLERANCE_MS;
  return isDifferent
    ? `Records ${TIME_FORMATTER.format(start)} - ${TIME_FORMATTER.format(end)}`
    : null;
}

/** Formats a time for `<input type="datetime-local">`, which takes local time without a zone. */
function toLocalInputValue(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function showErrorToast(message: string): void {
  toast.error(message);
}

function showSuccessToast(message: string, description?: string | null): void {
  toast.success(message, { description });
}

function RecordingStatusBadge({ status }: { status: string }) {
  switch (status) {
    case "in_progress":
      return (
        <Badge variant="destructive">
          <span
            className="size-1.5 rounded-full bg-current motion-safe:animate-pulse"
            aria-hidden="true"
          />
          Recording
        </Badge>
      );
    case "completed":
      return (
        <Badge className="border-success/30 bg-success/15 text-success-label border">Ready</Badge>
      );
    case "scheduled":
      return (
        <Badge className="border-warning/30 bg-warning/15 text-warning-label border">
          Scheduled
        </Badge>
      );
    case "failed":
      return (
        <Badge className="border-destructive/40 bg-destructive/10 text-destructive-label border">
          Failed
        </Badge>
      );
    case "stopped":
      return (
        <Badge variant="secondary" className="text-muted-foreground">
          Stopped
        </Badge>
      );
    default:
      return (
        <Badge variant="secondary" className="text-muted-foreground">
          {status}
        </Badge>
      );
  }
}

interface RecordingCardProps {
  baseUrl: string | null;
  recording: RecordingDto;
  channel: ChannelDto | undefined;
  /** The gateway can end a recording early and keep it (`dvr.stop`). */
  hasDvrStop: boolean;
}

type RecordingAction = "stop" | "delete";

/**
 * On phones the actions fill the row as equal pairs with touch-sized targets. One that is alone,
 * or whose label needs more than half the width, takes a full line.
 */
const ROW_ACTION_CLASS =
  "max-sm:min-h-11 max-sm:grow max-sm:basis-[calc(50%-0.25rem)] max-sm:px-1.5";

function RecordingCard({ baseUrl, recording, channel, hasDvrStop }: RecordingCardProps) {
  const deleteRecording = useDeleteLiveTvRecording(baseUrl);
  const stopRecording = useStopLiveTvRecording(baseUrl);
  const [confirming, setConfirming] = useState<RecordingAction | null>(null);
  /** The button that takes the focus when a confirmation closes. */
  const [focusAfter, setFocusAfter] = useState<RecordingAction | null>(null);

  const channelName =
    channel?.name ?? (recording.channelName?.trim() || `Channel ${recording.channelId}`);
  const title = recording.title?.trim() || channelName;
  const windowLabel = formatWindow(recording);
  const recordWindowLabel = formatRecordWindow(recording);
  const isInProgress = recording.status === "in_progress";
  const canStop = hasDvrStop && isInProgress;
  // Deleting a running recording also removes what it has captured so far.
  const deleteLabel = isInProgress ? "Cancel and delete" : "Delete";
  // The row stays until the refetched list drops it, so keep it locked after a success.
  const isDeleting = deleteRecording.isPending || deleteRecording.isSuccess;
  const isStopping = stopRecording.isPending;

  const closeConfirm = (focus: RecordingAction) => {
    setConfirming(null);
    setFocusAfter(focus);
  };

  const handleStop = () => {
    stopRecording.mutate(recording.id, {
      onSuccess: () => {
        closeConfirm("delete");
        showSuccessToast("Stopped. What was recorded is kept.");
      },
      onError: (error) => {
        // After a 409 the refetched list no longer has a Stop button to focus.
        const isOver = error instanceof GatewayProblemError && error.status === 409;
        closeConfirm(isOver ? "delete" : "stop");
        showErrorToast(describeRecordingError(error));
      },
    });
  };

  const handleDelete = () => {
    deleteRecording.mutate(recording.id, {
      onSuccess: () => showSuccessToast(`Deleted ${title}`),
      onError: (error) => {
        closeConfirm("delete");
        showErrorToast(describeRecordingError(error));
      },
    });
  };

  return (
    <li className="hover:bg-accent/30 flex flex-col gap-3 px-3 py-3.5 transition-colors sm:flex-row sm:items-center sm:gap-4 sm:px-4">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <ChannelLogo baseUrl={baseUrl} channel={channel ?? { name: channelName, number: null }} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className="text-foreground min-w-0 text-sm font-semibold wrap-anywhere">{title}</h2>
            <RecordingStatusBadge status={recording.status} />
          </div>
          {recording.subTitle ? (
            <p className="text-foreground/80 line-clamp-1 text-sm">{recording.subTitle}</p>
          ) : null}
          <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            {title !== channelName ? <span className="font-medium">{channelName}</span> : null}
            {windowLabel ? (
              <span className="inline-flex items-start gap-1 tabular-nums">
                <Clock className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                {windowLabel}
              </span>
            ) : null}
            {recordWindowLabel ? <span className="tabular-nums">{recordWindowLabel}</span> : null}
          </p>
          {recording.description ? (
            <p className="text-muted-foreground line-clamp-2 max-w-3xl text-xs leading-relaxed">
              {recording.description}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 sm:max-w-1/2">
        {isStopping || (confirming === "stop" && canStop) ? (
          <div
            role="group"
            aria-label={`Confirm stopping ${title}`}
            className="flex flex-wrap items-center justify-end gap-2 max-sm:w-full"
          >
            <span className="text-foreground text-xs font-medium max-sm:w-full">Confirm stop?</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              autoFocus
              disabled={isStopping}
              onClick={() => closeConfirm("stop")}
              className={ROW_ACTION_CLASS}
            >
              Continue recording
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isStopping}
              onClick={handleStop}
              className={ROW_ACTION_CLASS}
            >
              {isStopping ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Square className="size-3.5 fill-current" aria-hidden="true" />
              )}
              {isStopping ? "Stopping..." : "Stop and keep"}
            </Button>
          </div>
        ) : confirming === "delete" || isDeleting ? (
          <div
            role="group"
            aria-label={`Confirm deleting ${title}`}
            className="flex flex-wrap items-center justify-end gap-2 max-sm:w-full"
          >
            <span className="text-foreground text-xs font-medium max-sm:w-full">
              Confirm delete?
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              autoFocus
              disabled={isDeleting}
              onClick={() => closeConfirm("delete")}
              className={ROW_ACTION_CLASS}
            >
              {isInProgress ? "Continue recording" : "Cancel"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={isDeleting}
              onClick={handleDelete}
              className={ROW_ACTION_CLASS}
            >
              {isDeleting ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="size-3.5" aria-hidden="true" />
              )}
              {isDeleting ? "Deleting..." : "Delete"}
            </Button>
          </div>
        ) : (
          <>
            {recording.playable ? (
              <Button asChild size="sm" variant="secondary" className={ROW_ACTION_CLASS}>
                <Link
                  to={`/tv/recordings/${encodeURIComponent(recording.id)}`}
                  aria-label={`Watch ${title}`}
                >
                  <Play className="size-3.5 fill-current" aria-hidden="true" />
                  Watch
                </Link>
              </Button>
            ) : null}
            {canStop ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                autoFocus={focusAfter === "stop"}
                aria-label={`Stop and keep ${title}`}
                onClick={() => setConfirming("stop")}
                className={ROW_ACTION_CLASS}
              >
                <Square className="size-3.5 fill-current" aria-hidden="true" />
                Stop and keep
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              autoFocus={focusAfter === "delete"}
              aria-label={`${deleteLabel} ${title}`}
              onClick={() => setConfirming("delete")}
              className={cn(
                "text-destructive-label hover:text-destructive-label",
                "max-sm:bg-destructive/10 max-sm:hover:bg-destructive/20",
                ROW_ACTION_CLASS,
              )}
            >
              <Trash2 className="size-3.5" aria-hidden="true" />
              {deleteLabel}
            </Button>
          </>
        )}
      </div>
    </li>
  );
}

interface ChannelPickerProps {
  baseUrl: string | null;
  channels: ChannelDto[];
  isLoading: boolean;
  selected: ChannelDto | null;
  onSelect: (channel: ChannelDto | null) => void;
}

function ChannelPicker({ baseUrl, channels, isLoading, selected, onSelect }: ChannelPickerProps) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const [isChanging, setIsChanging] = useState(false);

  const allMatches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return channels.filter(
      (channel) =>
        channel.name.toLowerCase().includes(needle) ||
        (channel.number !== null && String(channel.number).startsWith(needle)),
    );
  }, [channels, query]);
  const matches = allMatches.slice(0, MAX_CHANNEL_MATCHES);

  if (selected) {
    return (
      <div className="space-y-2">
        <p className="text-sm leading-none font-medium">Channel</p>
        <div className="border-input flex items-center gap-3 rounded-md border px-3 py-2">
          <ChannelLogo baseUrl={baseUrl} channel={selected} size="sm" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {selected.number !== null ? `${selected.number} ` : ""}
            {selected.name}
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            autoFocus
            aria-label={`Change channel, currently ${selected.name}`}
            onClick={() => {
              setIsChanging(true);
              onSelect(null);
            }}
          >
            Change
          </Button>
        </div>
      </div>
    );
  }

  const optionId = (index: number) => `${id}-option-${index}`;
  const moveTo = (index: number) => {
    setActiveIndex(index);
    document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      moveTo(Math.min(activeIndex + 1, Math.max(0, matches.length - 1)));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      moveTo(Math.max(activeIndex - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const match = matches[activeIndex];
      if (match) {
        onSelect(match);
      }
    }
  };

  return (
    <div className="space-y-2">
      <Label htmlFor={`${id}-search`}>Channel</Label>
      <div className="relative">
        <Search
          className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2"
          aria-hidden="true"
        />
        <Input
          id={`${id}-search`}
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={`${id}-listbox`}
          aria-autocomplete="list"
          aria-activedescendant={matches.length > 0 ? optionId(activeIndex) : undefined}
          autoComplete="off"
          autoFocus={isChanging}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
          placeholder="Search by name or number"
          className="ps-9"
        />
      </div>
      <div
        id={`${id}-listbox`}
        role="listbox"
        aria-label="Channels"
        className="border-border bg-card/60 max-h-44 overflow-y-auto overscroll-contain rounded-md border p-1"
      >
        {matches.map((channel, index) => (
          <div
            key={channel.id}
            id={optionId(index)}
            role="option"
            aria-selected={index === activeIndex}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(channel)}
            className={cn(
              "flex cursor-pointer items-center gap-2.5 rounded-sm px-2 py-1.5 text-sm",
              index === activeIndex ? "bg-accent text-accent-foreground" : "hover:bg-accent/60",
            )}
          >
            <ChannelLogo baseUrl={baseUrl} channel={channel} size="sm" />
            {channel.number !== null ? (
              <span className="text-muted-foreground font-mono text-xs tabular-nums">
                {channel.number}
              </span>
            ) : null}
            <span className="truncate">{channel.name}</span>
          </div>
        ))}
        {matches.length === 0 ? (
          <p className="text-muted-foreground px-2 py-4 text-center text-xs">
            {isLoading ? "Loading channels..." : "No channels found."}
          </p>
        ) : null}
      </div>
      {allMatches.length > matches.length ? (
        <p className="text-muted-foreground text-xs">
          Showing {matches.length} of {allMatches.length} channels. Search to narrow the list.
        </p>
      ) : null}
    </div>
  );
}

interface ScheduleRecordingFormProps {
  baseUrl: string | null;
  onClose: () => void;
}

function ScheduleRecordingForm({ baseUrl, onClose }: ScheduleRecordingFormProps) {
  const id = useId();
  const channelsQuery = useLiveTvChannels(baseUrl);
  const scheduleRecording = useScheduleLiveTvRecording(baseUrl);

  const [channel, setChannel] = useState<ChannelDto | null>(null);
  const [start, setStart] = useState(() => {
    const fiveMinutes = 5 * 60_000;
    return toLocalInputValue(Math.ceil(Date.now() / fiveMinutes) * fiveMinutes);
  });
  const [end, setEnd] = useState(() =>
    toLocalInputValue(new Date(start).getTime() + DEFAULT_RECORDING_MS),
  );
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);

  const channels = useMemo(
    () =>
      [...(channelsQuery.data?.channels ?? [])].sort(
        (a, b) =>
          (a.number ?? Infinity) - (b.number ?? Infinity) ||
          a.name.localeCompare(b.name, undefined, { numeric: true }),
      ),
    [channelsQuery.data],
  );

  const handleStartChange = (value: string) => {
    // Move the end along with the start so the chosen length is kept.
    const length = new Date(end).getTime() - new Date(start).getTime();
    const nextStart = new Date(value).getTime();
    if (length > 0 && Number.isFinite(nextStart)) {
      setEnd(toLocalInputValue(nextStart + length));
    }
    setStart(value);
  };

  const validate = (): string | null => {
    const startMs = new Date(start).getTime();
    const endMs = new Date(end).getTime();
    if (!channel) {
      return "Choose a channel to record.";
    }
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      return "Enter a start and end time.";
    }
    if (endMs <= startMs) {
      return "The end time must be after the start time.";
    }
    if (endMs <= Date.now()) {
      return "The end time must be in the future.";
    }
    if (endMs - startMs > MAX_RECORDING_MS) {
      return "A recording can be at most 24 hours long.";
    }
    return null;
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const problem = validate();
    setError(problem);
    if (problem || !channel) {
      return;
    }
    scheduleRecording.mutate(
      {
        channelId: channel.id,
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
        title: title.trim() || null,
      },
      {
        onSuccess: (recording) => {
          showSuccessToast(
            `Recording scheduled for ${title.trim() || channel.name}`,
            describeRecordingNotice(recording),
          );
          onClose();
        },
        onError: (cause) => setError(describeRecordingError(cause)),
      },
    );
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="min-w-0 space-y-4">
      <ChannelPicker
        baseUrl={baseUrl}
        channels={channels}
        isLoading={channelsQuery.isLoading}
        selected={channel}
        onSelect={(next) => {
          setChannel(next);
          setError(null);
        }}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`${id}-start`}>Start</Label>
          <Input
            id={`${id}-start`}
            type="datetime-local"
            required
            value={start}
            onChange={(event) => handleStartChange(event.target.value)}
            className="dark:[color-scheme:dark]"
          />
        </div>
        <div className="min-w-0 space-y-2">
          <Label htmlFor={`${id}-end`}>End</Label>
          <Input
            id={`${id}-end`}
            type="datetime-local"
            required
            min={start}
            value={end}
            onChange={(event) => setEnd(event.target.value)}
            className="dark:[color-scheme:dark]"
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-title`}>Title (optional)</Label>
        <Input
          id={`${id}-title`}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder={channel ? channel.name : "Uses the channel name if left empty"}
        />
      </div>

      {error ? (
        <div
          role="alert"
          className="border-destructive/40 bg-destructive/10 text-destructive-label flex items-start gap-2.5 rounded-xl border p-3 text-sm"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </div>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={!baseUrl || scheduleRecording.isPending}>
          {scheduleRecording.isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <CircleDot className="size-4" aria-hidden="true" />
          )}
          {scheduleRecording.isPending ? "Scheduling..." : "Schedule Recording"}
        </Button>
      </DialogFooter>
    </form>
  );
}

export function RecordingsPage() {
  const returnFocus = useReturnFocus();
  const { baseUrl, me } = useLiveTvAccess();
  const hasDvrStop = Boolean(me?.features?.includes("dvr.stop"));
  const recordingsQuery = useLiveTvRecordings(baseUrl);
  const channelsQuery = useLiveTvChannels(baseUrl);

  const [filter, setFilter] = useState<StatusFilter>("all");
  const [isScheduling, setIsScheduling] = useState(false);

  const recordings = useMemo(
    () => [...(recordingsQuery.data?.recordings ?? [])].sort(compareRecordings),
    [recordingsQuery.data],
  );
  const channelById = useMemo(
    () => new Map((channelsQuery.data?.channels ?? []).map((channel) => [channel.id, channel])),
    [channelsQuery.data],
  );
  const visibleRecordings = recordings.filter((recording) => matchesFilter(recording, filter));

  const count = recordings.length;
  const isFull = count >= RECORDING_LIMIT;
  const isNearlyFull = !isFull && count >= RECORDING_WARNING_COUNT;
  const activeFilterLabel = STATUS_FILTERS.find((item) => item.id === filter)?.label ?? "";

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {recordingsQuery.data ? (
          <p
            className={cn(
              "inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium tabular-nums",
              isFull
                ? "border-destructive/40 bg-destructive/10 text-destructive-label"
                : isNearlyFull
                  ? "border-warning/30 bg-warning/10 text-warning-label"
                  : "border-border/80 bg-card/70 text-muted-foreground",
            )}
          >
            {isFull || isNearlyFull ? (
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            ) : (
              <Video className="size-4 shrink-0" aria-hidden="true" />
            )}
            {count} / {RECORDING_LIMIT} recordings
          </p>
        ) : (
          <Skeleton className="h-9 w-40 rounded-lg" />
        )}
        <Button type="button" onClick={() => setIsScheduling(true)} disabled={!baseUrl}>
          <Plus className="size-4" aria-hidden="true" />
          Schedule Recording
        </Button>
      </div>

      {isFull ? (
        <div
          role="status"
          className="border-destructive/40 bg-destructive/10 text-destructive-label flex items-start gap-2.5 rounded-xl border p-3.5 text-sm"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            You have reached the limit of {RECORDING_LIMIT} recordings. Scheduled, finished and
            failed recordings all count, so delete one before you schedule another.
          </p>
        </div>
      ) : null}

      {recordingsQuery.isLoading || (!baseUrl && !recordingsQuery.data) ? (
        <div className="space-y-3" role="status" aria-label="Loading recordings">
          {Array.from({ length: 5 }, (_, index) => (
            <Skeleton key={index} className="h-24 w-full rounded-xl" />
          ))}
        </div>
      ) : !recordingsQuery.data ? (
        <div className="border-border bg-card flex flex-col items-center gap-3 rounded-2xl border p-8 text-center">
          <h2 className="text-foreground text-base font-semibold">Unable to load recordings</h2>
          <p className="text-muted-foreground max-w-md text-sm">
            {describeRecordingError(recordingsQuery.error)}
          </p>
          <Button type="button" variant="outline" onClick={() => void recordingsQuery.refetch()}>
            <RefreshCw className="size-4" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : count === 0 ? (
        <div className="border-border bg-card flex flex-col items-center gap-3 rounded-2xl border p-10 text-center">
          <div className="bg-muted text-muted-foreground flex size-11 items-center justify-center rounded-full">
            <Video className="size-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-foreground text-base font-semibold">No recordings yet</h2>
            <p className="text-muted-foreground max-w-sm text-sm">
              Pick a show in the TV Guide and choose Record, or schedule a channel and time
              yourself.
            </p>
          </div>
          <Button asChild variant="outline" className="mt-1">
            <Link to="/tv/guide">
              <CalendarDays className="size-4" aria-hidden="true" />
              Open TV Guide
            </Link>
          </Button>
        </div>
      ) : (
        <>
          <div
            role="group"
            aria-label="Filter recordings by status"
            className="flex flex-wrap items-center gap-2"
          >
            {STATUS_FILTERS.map(({ id, label }) => {
              const isSelected = filter === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setFilter(id)}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:text-sm",
                    "focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none",
                    isSelected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border/80 bg-card/70 text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <span>{label}</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[0.6875rem] tabular-nums",
                      isSelected
                        ? "bg-primary-foreground/15 text-primary-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {recordings.filter((recording) => matchesFilter(recording, id)).length}
                  </span>
                </button>
              );
            })}
          </div>

          {visibleRecordings.length > 0 ? (
            <ul
              aria-label="Recordings"
              className="divide-border/60 border-border/80 bg-card/70 divide-y overflow-hidden rounded-xl border"
            >
              {visibleRecordings.map((recording) => (
                <RecordingCard
                  key={recording.id}
                  baseUrl={baseUrl}
                  recording={recording}
                  channel={channelById.get(recording.channelId)}
                  hasDvrStop={hasDvrStop}
                />
              ))}
            </ul>
          ) : (
            <div className="border-border bg-card flex flex-col items-center gap-3 rounded-2xl border p-10 text-center">
              <p className="text-foreground text-sm font-semibold">
                No recordings match &ldquo;{activeFilterLabel}&rdquo;
              </p>
              <Button type="button" variant="outline" size="sm" onClick={() => setFilter("all")}>
                Show all recordings
              </Button>
            </div>
          )}
        </>
      )}

      <Dialog open={isScheduling} onOpenChange={setIsScheduling}>
        <DialogContent {...returnFocus}>
          <DialogHeader>
            <DialogTitle>Schedule Recording</DialogTitle>
            <DialogDescription>
              Record a channel for a set time. Times are in your local time zone.
            </DialogDescription>
          </DialogHeader>
          <ScheduleRecordingForm baseUrl={baseUrl} onClose={() => setIsScheduling(false)} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default RecordingsPage;
