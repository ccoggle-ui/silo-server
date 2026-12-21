// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import {
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate } from "react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  AlertTriangle,
  BellRing,
  ChevronLeft,
  ChevronRight,
  Clock,
  RefreshCw,
  Star,
  Tv,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  useLiveTvAccess,
  useLiveTvChannels,
  useLiveTvFavorites,
  useLiveTvGuideChunks,
  useLiveTvReminders,
  useToggleLiveTvFavorite,
} from "../api/queries";
import type { ChannelDto, GuideChunkParams, GuideProgrammeDto, GuideResponse } from "../api/types";
import { ChannelLogo } from "../components/ChannelLogo";
import { ProgrammeSheet } from "../components/ProgrammeSheet";

const GUIDE_CHUNK_SIZE = 400;
const WINDOW_HOURS = 12;
const WINDOW_DURATION_MS = WINDOW_HOURS * 60 * 60 * 1_000;
const HOUR_WIDTH_PX = 220;
const HALF_HOUR_WIDTH_PX = HOUR_WIDTH_PX / 2;
const TIMELINE_WIDTH_PX = WINDOW_HOURS * HOUR_WIDTH_PX;
const ROW_HEIGHT_PX = 68;
const MAX_DAY_OFFSET = 6;

const TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

const DAY_LABEL_FORMATTER = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

type HalfDay = "am" | "pm";

interface FocusCoord {
  rowIndex: number;
  programmeIndex: number;
  anchorTimeMs: number;
}

interface CachedChunkSchedule {
  windowStartMs: number;
  windowEndMs: number;
  programmesByChannel: Map<string, GuideProgrammeDto[]>;
}

interface CachedMergedSchedule {
  windowStartMs: number;
  windowEndMs: number;
  dataRefs: GuideResponse[];
  programmesByChannel: Map<string, GuideProgrammeDto[]>;
}

const EMPTY_PROGRAMMES_MAP = new Map<string, GuideProgrammeDto[]>();
const chunkScheduleCache = new WeakMap<GuideResponse, CachedChunkSchedule>();
const mergedScheduleCache = new WeakMap<GuideResponse, CachedMergedSchedule>();

function getChunkProgrammesByChannel(
  data: GuideResponse,
  windowStartMs: number,
  windowEndMs: number,
): Map<string, GuideProgrammeDto[]> {
  const cached = chunkScheduleCache.get(data);
  if (cached && cached.windowStartMs === windowStartMs && cached.windowEndMs === windowEndMs) {
    return cached.programmesByChannel;
  }

  const map = new Map<string, GuideProgrammeDto[]>();
  const chunkProgrammes = data.programmes;
  if (chunkProgrammes) {
    for (const [channelKey, items] of Object.entries(chunkProgrammes)) {
      const timed: { item: GuideProgrammeDto; startMs: number }[] = [];
      for (const item of items ?? []) {
        const startMs = Date.parse(item.start);
        const endMs = Date.parse(item.end);
        if (
          Number.isFinite(startMs) &&
          Number.isFinite(endMs) &&
          endMs > windowStartMs &&
          startMs < windowEndMs
        ) {
          timed.push({ item, startMs });
        }
      }
      timed.sort((a, b) => a.startMs - b.startMs);
      map.set(
        channelKey,
        timed.map((entry) => entry.item),
      );
    }
  }

  chunkScheduleCache.set(data, {
    windowStartMs,
    windowEndMs,
    programmesByChannel: map,
  });
  return map;
}

function getMergedProgrammesByChannel(
  chunkDataList: readonly (GuideResponse | undefined)[],
  windowStartMs: number,
  windowEndMs: number,
): Map<string, GuideProgrammeDto[]> {
  const definedData: GuideResponse[] = [];
  for (const data of chunkDataList) {
    if (data) {
      definedData.push(data);
    }
  }

  const first = definedData[0];
  if (!first) {
    return EMPTY_PROGRAMMES_MAP;
  }
  if (definedData.length === 1) {
    return getChunkProgrammesByChannel(first, windowStartMs, windowEndMs);
  }

  const cachedMerged = mergedScheduleCache.get(first);
  if (
    cachedMerged &&
    cachedMerged.windowStartMs === windowStartMs &&
    cachedMerged.windowEndMs === windowEndMs &&
    cachedMerged.dataRefs.length === definedData.length &&
    cachedMerged.dataRefs.every((ref, idx) => ref === definedData[idx])
  ) {
    return cachedMerged.programmesByChannel;
  }

  const merged = new Map<string, GuideProgrammeDto[]>();
  for (const data of definedData) {
    const chunkMap = getChunkProgrammesByChannel(data, windowStartMs, windowEndMs);
    for (const [channelKey, programmes] of chunkMap) {
      merged.set(channelKey, programmes);
    }
  }

  mergedScheduleCache.set(first, {
    windowStartMs,
    windowEndMs,
    dataRefs: definedData,
    programmesByChannel: merged,
  });
  return merged;
}

function findProgrammeIndexForTime(programmes: GuideProgrammeDto[], targetTimeMs: number): number {
  if (programmes.length === 0) {
    return 0;
  }
  const overlappingIdx = programmes.findIndex((item) => {
    const s = Date.parse(item.start);
    const e = Date.parse(item.end);
    return targetTimeMs >= s && targetTimeMs < e;
  });
  if (overlappingIdx >= 0) {
    return overlappingIdx;
  }
  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  programmes.forEach((item, index) => {
    const midpoint = (Date.parse(item.start) + Date.parse(item.end)) / 2;
    const distance = Math.abs(midpoint - targetTimeMs);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  });
  return bestIndex;
}

function compareChannels(a: ChannelDto, b: ChannelDto): number {
  if (a.number != null && b.number != null && a.number !== b.number) {
    return a.number - b.number;
  }
  if (a.number != null && b.number == null) {
    return -1;
  }
  if (a.number == null && b.number != null) {
    return 1;
  }
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
}

function getGenreCardStyle(categories: readonly string[] | null | undefined): string {
  const joined = (categories ?? []).join(" ").toLowerCase();
  if (!joined) {
    return "border-s-border bg-muted/65 hover:bg-accent/75";
  }
  if (
    /\b(sport|sports|football|basketball|baseball|soccer|hockey|tennis|golf|racing|motorsport|mma|boxing|ufc|nfl|nba|mlb|nhl)\b/.test(
      joined,
    )
  ) {
    return "border-s-emerald-500/80 bg-emerald-500/10 hover:bg-emerald-500/18";
  }
  if (/\b(news|politics|business|weather|current affairs|finance)\b/.test(joined)) {
    return "border-s-sky-500/80 bg-sky-500/10 hover:bg-sky-500/18";
  }
  if (/\b(movie|movies|film|cinema)\b/.test(joined)) {
    return "border-s-violet-500/80 bg-violet-500/10 hover:bg-violet-500/18";
  }
  if (/\b(kids|children|family|animation|animated|cartoon)\b/.test(joined)) {
    return "border-s-amber-500/80 bg-amber-500/10 hover:bg-amber-500/18";
  }
  if (/\b(documentary|nature|history|science|education|travel|wildlife)\b/.test(joined)) {
    return "border-s-teal-500/80 bg-teal-500/10 hover:bg-teal-500/18";
  }
  if (/\b(music|concert|arts|opera)\b/.test(joined)) {
    return "border-s-rose-500/80 bg-rose-500/10 hover:bg-rose-500/18";
  }
  if (/\b(comedy|drama|sitcom|series|entertainment|reality|thriller|crime|sci-fi)\b/.test(joined)) {
    return "border-s-indigo-400/80 bg-indigo-500/10 hover:bg-indigo-500/18";
  }
  return "border-s-border bg-muted/65 hover:bg-accent/75";
}

function getLocalMidnightMs(referenceMs: number, dayOffset = 0): number {
  const ref = new Date(referenceMs);
  return new Date(
    ref.getFullYear(),
    ref.getMonth(),
    ref.getDate() + dayOffset,
    0,
    0,
    0,
    0,
  ).getTime();
}

function getHalfDayForTimestamp(nowMs: number): HalfDay {
  const todayMidnightMs = getLocalMidnightMs(nowMs, 0);
  return nowMs - todayMidnightMs < WINDOW_DURATION_MS ? "am" : "pm";
}

function getWindowBounds(dayOffset: number, halfDay: HalfDay): { startMs: number; endMs: number } {
  const baseMidnightMs = getLocalMidnightMs(Date.now(), dayOffset);
  const startMs = halfDay === "am" ? baseMidnightMs : baseMidnightMs + WINDOW_DURATION_MS;
  return {
    startMs,
    endMs: startMs + WINDOW_DURATION_MS,
  };
}

function getDayOptionLabel(dayOffset: number): string {
  if (dayOffset === 0) {
    return "Today";
  }
  if (dayOffset === 1) {
    return "Tomorrow";
  }
  const date = new Date();
  date.setDate(date.getDate() + dayOffset);
  return DAY_LABEL_FORMATTER.format(date);
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
    return true;
  }
  if (target.isContentEditable) {
    return true;
  }
  return Boolean(target.closest('[role="listbox"], [role="menu"], [role="dialog"]'));
}

function isNonCellInteractiveControl(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.closest('[data-guide-programme-cell="true"]')) {
    return false;
  }
  return Boolean(
    target.closest(
      'button, a, select, input, textarea, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"]',
    ),
  );
}

function showErrorToast(message: string): void {
  toast.error(message);
}

export function TvGuidePage() {
  const navigate = useNavigate();
  const { baseUrl } = useLiveTvAccess();

  const channelsQuery = useLiveTvChannels(baseUrl);
  const favoritesQuery = useLiveTvFavorites(baseUrl);
  const remindersQuery = useLiveTvReminders(baseUrl);
  const toggleFavorite = useToggleLiveTvFavorite(baseUrl);

  const [groupValue, setGroupValue] = useState<string>("all");
  const [dayOffset, setDayOffset] = useState<number>(0);
  const [halfDay, setHalfDay] = useState<HalfDay>(() => getHalfDayForTimestamp(Date.now()));
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [focusCoord, setFocusCoord] = useState<FocusCoord | null>(null);
  const [sheetSelection, setSheetSelection] = useState<{
    channel: ChannelDto;
    programme: GuideProgrammeDto;
  } | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const hasAutoScrolledRef = useRef(false);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  const { startMs: windowStartMs, endMs: windowEndMs } = useMemo(
    () => getWindowBounds(dayOffset, halfDay),
    [dayOffset, halfDay],
  );
  const windowStartIso = useMemo(() => new Date(windowStartMs).toISOString(), [windowStartMs]);
  const windowEndIso = useMemo(() => new Date(windowEndMs).toISOString(), [windowEndMs]);

  const allChannels = useMemo(
    () => channelsQuery.data?.channels ?? [],
    [channelsQuery.data?.channels],
  );

  const sortedGroups = useMemo(() => {
    const groups = channelsQuery.data?.groups ?? [];
    return [...groups].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  }, [channelsQuery.data?.groups]);

  const favoriteIds = useMemo(
    () => new Set(favoritesQuery.data?.channelIds ?? []),
    [favoritesQuery.data?.channelIds],
  );

  const filteredChannels = useMemo(() => {
    const matching = allChannels.filter((channel) => {
      if (groupValue === "all") {
        return true;
      }
      if (groupValue === "favorites") {
        return favoriteIds.has(String(channel.id));
      }
      return String(channel.groupId) === groupValue;
    });
    return matching.sort(compareChannels);
  }, [allChannels, groupValue, favoriteIds]);

  const chunks = useMemo<GuideChunkParams[]>(() => {
    if (filteredChannels.length === 0) {
      return [];
    }
    const list: GuideChunkParams[] = [];
    for (let i = 0; i < filteredChannels.length; i += GUIDE_CHUNK_SIZE) {
      list.push({
        start: windowStartIso,
        end: windowEndIso,
        channelIds: filteredChannels.slice(i, i + GUIDE_CHUNK_SIZE).map((ch) => ch.id),
      });
    }
    return list;
  }, [filteredChannels, windowStartIso, windowEndIso]);

  const guideQueries = useLiveTvGuideChunks(baseUrl, chunks, Boolean(baseUrl) && chunks.length > 0);

  const programmesByChannel = useMemo(
    () =>
      getMergedProgrammesByChannel(
        guideQueries.map((query) => query.data),
        windowStartMs,
        windowEndMs,
      ),
    [guideQueries, windowStartMs, windowEndMs],
  );

  const hasGuideError = guideQueries.some((query) => query.isError);
  const isGuideStale = guideQueries.some((query) => Boolean(query.data?.stale));

  const reminders = useMemo(
    () => remindersQuery.data?.reminders ?? [],
    [remindersQuery.data?.reminders],
  );

  const reminderProgrammeIds = useMemo(() => {
    const set = new Set<string>();
    for (const reminder of reminders) {
      if (reminder.kind === "programme") {
        set.add(reminder.refId);
      }
    }
    return set;
  }, [reminders]);

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual returns imperative helpers that are intentionally unmemoized
  const rowVirtualizer = useVirtualizer({
    count: filteredChannels.length,
    getScrollElement: () => scrollContainerRef.current,
    estimateSize: () => ROW_HEIGHT_PX,
    overscan: 8,
  });

  const scrollTimelineToTime = useCallback(
    (targetMs: number, startMs: number, behavior: ScrollBehavior = "smooth") => {
      const container = scrollContainerRef.current;
      if (!container) {
        return;
      }
      const offsetPx = ((targetMs - startMs) / 3_600_000) * HOUR_WIDTH_PX;
      const leadInPx = 120;
      container.scrollTo({
        left: Math.max(0, offsetPx - leadInPx),
        behavior,
      });
    },
    [],
  );

  const jumpToNow = useCallback(() => {
    const currentMs = Date.now();
    const targetHalfDay = getHalfDayForTimestamp(currentMs);
    const { startMs } = getWindowBounds(0, targetHalfDay);
    setDayOffset(0);
    setHalfDay(targetHalfDay);
    setNowMs(currentMs);
    window.requestAnimationFrame(() => {
      scrollTimelineToTime(currentMs, startMs, "smooth");
    });
  }, [scrollTimelineToTime]);

  useEffect(() => {
    if (hasAutoScrolledRef.current || filteredChannels.length === 0) {
      return;
    }
    if (nowMs >= windowStartMs && nowMs <= windowEndMs) {
      hasAutoScrolledRef.current = true;
      window.requestAnimationFrame(() => {
        scrollTimelineToTime(nowMs, windowStartMs, "auto");
      });
    }
  }, [filteredChannels.length, nowMs, windowStartMs, windowEndMs, scrollTimelineToTime]);

  const clampedFocus = useMemo<FocusCoord | null>(() => {
    if (!focusCoord || filteredChannels.length === 0) {
      return null;
    }
    const rowIndex = Math.min(Math.max(0, focusCoord.rowIndex), filteredChannels.length - 1);
    const channel = filteredChannels[rowIndex];
    const rowProgrammes = channel ? (programmesByChannel.get(String(channel.id)) ?? []) : [];
    const programmeIndex =
      rowProgrammes.length > 0
        ? Math.min(Math.max(0, focusCoord.programmeIndex), rowProgrammes.length - 1)
        : 0;
    return {
      rowIndex,
      programmeIndex,
      anchorTimeMs: focusCoord.anchorTimeMs,
    };
  }, [focusCoord, filteredChannels, programmesByChannel]);

  const scrollProgrammeIntoViewHorizontally = useCallback(
    (programme: GuideProgrammeDto) => {
      const container = scrollContainerRef.current;
      if (!container) {
        return;
      }
      const startMs = Math.max(Date.parse(programme.start), windowStartMs);
      const endMs = Math.min(Date.parse(programme.end), windowEndMs);
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
        return;
      }
      const leftPx = ((startMs - windowStartMs) / 3_600_000) * HOUR_WIDTH_PX;
      const rightPx = ((endMs - windowStartMs) / 3_600_000) * HOUR_WIDTH_PX;
      const channelColWidth = window.innerWidth >= 768 ? 196 : 128;
      const visibleTimelineWidth = Math.max(160, container.clientWidth - channelColWidth);
      const currentLeft = container.scrollLeft;
      const currentRight = currentLeft + visibleTimelineWidth;

      if (leftPx < currentLeft + 24) {
        container.scrollTo({ left: Math.max(0, leftPx - 48), behavior: "smooth" });
      } else if (rightPx > currentRight - 24) {
        container.scrollTo({
          left: Math.max(0, leftPx - Math.min(80, visibleTimelineWidth / 4)),
          behavior: "smooth",
        });
      }
    },
    [windowStartMs, windowEndMs],
  );

  useEffect(() => {
    const handleWindowKeyDown = (event: KeyboardEvent) => {
      if (sheetSelection !== null || isEditableElement(event.target)) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (event.key === "n" || event.key === "N") {
        event.preventDefault();
        jumpToNow();
      }
    };

    window.addEventListener("keydown", handleWindowKeyDown);
    return () => window.removeEventListener("keydown", handleWindowKeyDown);
  }, [jumpToNow, sheetSelection]);

  const handleGridKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (sheetSelection !== null || isEditableElement(event.target)) {
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    if (filteredChannels.length === 0 || isNonCellInteractiveControl(event.target)) {
      return;
    }

    if (
      event.key === "ArrowDown" ||
      event.key === "ArrowUp" ||
      event.key === "ArrowLeft" ||
      event.key === "ArrowRight"
    ) {
      event.preventDefault();

      const currentRowIndex = clampedFocus?.rowIndex ?? 0;
      const currentAnchorMs =
        clampedFocus?.anchorTimeMs ??
        (nowMs >= windowStartMs && nowMs < windowEndMs ? nowMs : windowStartMs);

      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        const delta = event.key === "ArrowDown" ? 1 : -1;
        const nextRow =
          clampedFocus === null
            ? 0
            : Math.min(Math.max(0, currentRowIndex + delta), filteredChannels.length - 1);
        const nextChannel = filteredChannels[nextRow];
        const nextProgrammes = nextChannel
          ? (programmesByChannel.get(String(nextChannel.id)) ?? [])
          : [];
        const nextProgIdx = findProgrammeIndexForTime(nextProgrammes, currentAnchorMs);

        setFocusCoord({
          rowIndex: nextRow,
          programmeIndex: nextProgIdx,
          anchorTimeMs: currentAnchorMs,
        });
        rowVirtualizer.scrollToIndex(nextRow, { align: "auto" });
        return;
      }

      const activeChannel = filteredChannels[currentRowIndex];
      if (!activeChannel) {
        return;
      }
      const rowProgrammes = programmesByChannel.get(String(activeChannel.id)) ?? [];
      if (rowProgrammes.length === 0) {
        setFocusCoord({
          rowIndex: currentRowIndex,
          programmeIndex: 0,
          anchorTimeMs: currentAnchorMs,
        });
        return;
      }

      const currentProgIdx =
        clampedFocus?.programmeIndex ?? findProgrammeIndexForTime(rowProgrammes, currentAnchorMs);
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const nextProgIdx = Math.min(Math.max(0, currentProgIdx + delta), rowProgrammes.length - 1);
      const targetProgramme = rowProgrammes[nextProgIdx];
      if (!targetProgramme) {
        return;
      }

      const clippedStart = Math.max(Date.parse(targetProgramme.start), windowStartMs);
      const clippedEnd = Math.min(Date.parse(targetProgramme.end), windowEndMs);
      const nextAnchorMs = (clippedStart + clippedEnd) / 2;

      setFocusCoord({
        rowIndex: currentRowIndex,
        programmeIndex: nextProgIdx,
        anchorTimeMs: Number.isFinite(nextAnchorMs) ? nextAnchorMs : currentAnchorMs,
      });
      scrollProgrammeIntoViewHorizontally(targetProgramme);
      return;
    }

    if (event.key === "Enter" && clampedFocus) {
      const activeChannel = filteredChannels[clampedFocus.rowIndex];
      if (!activeChannel) {
        return;
      }
      const rowProgrammes = programmesByChannel.get(String(activeChannel.id)) ?? [];
      const activeProgramme = rowProgrammes[clampedFocus.programmeIndex];
      if (activeProgramme) {
        event.preventDefault();
        setSheetSelection({ channel: activeChannel, programme: activeProgramme });
      }
    }
  };

  const timeTicks = useMemo(() => {
    const ticks: { offsetPx: number; label: string; isHour: boolean }[] = [];
    for (let i = 0; i < WINDOW_HOURS * 2; i += 1) {
      const tickDate = new Date(windowStartMs + i * 30 * 60_000);
      ticks.push({
        offsetPx: i * HALF_HOUR_WIDTH_PX,
        label: TIME_FORMATTER.format(tickDate),
        isHour: i % 2 === 0,
      });
    }
    return ticks;
  }, [windowStartMs]);

  const isNowInWindow = nowMs >= windowStartMs && nowMs <= windowEndMs;
  const nowOffsetPx = isNowInWindow ? ((nowMs - windowStartMs) / 3_600_000) * HOUR_WIDTH_PX : 0;

  const canStepPrev = dayOffset > 0 || halfDay === "pm";
  const canStepNext = dayOffset < MAX_DAY_OFFSET || halfDay === "am";

  const handleStepWindow = (direction: -1 | 1) => {
    if (direction === -1) {
      if (halfDay === "pm") {
        setHalfDay("am");
      } else if (dayOffset > 0) {
        setDayOffset((prev) => prev - 1);
        setHalfDay("pm");
      }
      return;
    }
    if (halfDay === "am") {
      setHalfDay("pm");
    } else if (dayOffset < MAX_DAY_OFFSET) {
      setDayOffset((prev) => prev + 1);
      setHalfDay("am");
    }
  };

  const handleWatchChannel = (channelId: number) => {
    void navigate(`/tv/watch/${channelId}`);
  };

  const handleToggleFavorite = (channelId: number) => {
    toggleFavorite.mutate(channelId, {
      onError: (error) => {
        const message =
          error instanceof Error ? error.message : "Unable to update favorite channel.";
        showErrorToast(message);
      },
    });
  };

  const handleRefetchGuide = () => {
    for (const query of guideQueries) {
      void query.refetch();
    }
  };

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      {/* Controls toolbar */}
      <div className="border-border/80 bg-card/60 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border p-2.5 sm:p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select value={groupValue} onValueChange={setGroupValue}>
            <SelectTrigger size="sm" aria-label="Channel group" className="min-w-[148px]">
              <SelectValue placeholder="All Channels" />
            </SelectTrigger>
            <SelectContent position="popper">
              <SelectItem value="all">All Channels</SelectItem>
              <SelectItem value="favorites">Favorites</SelectItem>
              {sortedGroups.map((group) => (
                <SelectItem key={group.id} value={String(group.id)}>
                  {group.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={String(dayOffset)} onValueChange={(value) => setDayOffset(Number(value))}>
            <SelectTrigger size="sm" aria-label="Guide day" className="min-w-[132px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent position="popper">
              {Array.from({ length: MAX_DAY_OFFSET + 1 }).map((_, offset) => (
                <SelectItem key={offset} value={String(offset)}>
                  {getDayOptionLabel(offset)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <div className="border-border/80 bg-background/70 inline-flex items-center rounded-md border p-0.5">
            <button
              type="button"
              onClick={() => handleStepWindow(-1)}
              disabled={!canStepPrev}
              aria-label="Previous 12 hours"
              className="text-muted-foreground hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-sm transition-colors disabled:pointer-events-none disabled:opacity-40"
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => setHalfDay("am")}
              aria-pressed={halfDay === "am"}
              className={cn(
                "rounded-sm px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors",
                halfDay === "am"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              AM
            </button>
            <button
              type="button"
              onClick={() => setHalfDay("pm")}
              aria-pressed={halfDay === "pm"}
              className={cn(
                "rounded-sm px-2.5 py-1 text-xs font-medium whitespace-nowrap transition-colors",
                halfDay === "pm"
                  ? "bg-primary text-primary-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              PM
            </button>
            <button
              type="button"
              onClick={() => handleStepWindow(1)}
              disabled={!canStepNext}
              aria-label="Next 12 hours"
              className="text-muted-foreground hover:bg-accent hover:text-foreground flex size-7 items-center justify-center rounded-sm transition-colors disabled:pointer-events-none disabled:opacity-40"
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </div>

          <Button type="button" size="sm" variant="secondary" onClick={jumpToNow}>
            <Clock className="size-3.5" aria-hidden="true" />
            Jump to Now
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isGuideStale ? (
            <span className="border-warning/30 bg-warning/10 text-warning-label inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              Stale guide data
            </span>
          ) : null}

          {hasGuideError ? (
            <Button type="button" size="xs" variant="outline" onClick={handleRefetchGuide}>
              <RefreshCw className="size-3" aria-hidden="true" />
              Reload guide
            </Button>
          ) : null}

          <span className="text-muted-foreground hidden text-xs md:inline">
            Arrows to navigate · Enter for details · N for now
          </span>
        </div>
      </div>

      {/* Main grid states */}
      {channelsQuery.isLoading ? (
        <div className="border-border/80 bg-card/50 space-y-2 rounded-2xl border p-4">
          <Skeleton className="h-9 w-full rounded-lg" />
          {Array.from({ length: 7 }).map((_, index) => (
            <Skeleton key={index} className="h-14 w-full rounded-lg" />
          ))}
        </div>
      ) : channelsQuery.isError ? (
        <div className="border-border bg-card flex flex-col items-center gap-3 rounded-2xl border p-8 text-center">
          <p className="text-foreground text-base font-semibold">Unable to load TV Guide</p>
          <p className="text-muted-foreground text-sm">
            {channelsQuery.error instanceof Error
              ? channelsQuery.error.message
              : "Could not load channel lineup."}
          </p>
          <Button type="button" variant="outline" onClick={() => channelsQuery.refetch()}>
            <RefreshCw className="size-4" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : filteredChannels.length === 0 ? (
        <div className="border-border bg-card flex flex-col items-center gap-3 rounded-2xl border p-10 text-center">
          <div className="bg-muted text-muted-foreground flex size-11 items-center justify-center rounded-full">
            <Tv className="size-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h2 className="text-foreground text-base font-semibold">
              {groupValue === "favorites" ? "No favorite channels yet" : "No channels available"}
            </h2>
            <p className="text-muted-foreground text-sm">
              {groupValue === "favorites"
                ? "Star channels from the guide or Channels tab to view them here."
                : "Select a different channel group to inspect its schedule."}
            </p>
          </div>
          {groupValue !== "all" ? (
            <Button type="button" variant="outline" onClick={() => setGroupValue("all")}>
              Show All Channels
            </Button>
          ) : null}
        </div>
      ) : (
        <div
          ref={scrollContainerRef}
          tabIndex={0}
          onKeyDown={handleGridKeyDown}
          aria-label="TV Guide schedule grid"
          className="border-border/80 bg-card/60 focus-visible:ring-ring/50 relative h-[calc(100dvh-16.5rem)] min-h-[26rem] w-full overflow-auto rounded-2xl border [--guide-channel-col:128px] focus-visible:ring-[2px] focus-visible:outline-none md:[--guide-channel-col:196px]"
        >
          <div
            className="relative"
            style={{ width: `calc(var(--guide-channel-col) + ${TIMELINE_WIDTH_PX}px)` }}
          >
            {/* Sticky top time ruler */}
            <div className="border-border bg-card/95 sticky top-0 z-30 flex border-b backdrop-blur-md">
              <div className="border-border bg-card sticky start-0 z-40 flex h-10 w-(--guide-channel-col) shrink-0 items-center justify-between border-e px-2.5 md:px-3">
                <span className="text-muted-foreground truncate text-xs font-semibold">
                  Channels
                </span>
                <span className="text-muted-foreground/80 font-mono text-[0.6875rem] tabular-nums">
                  {filteredChannels.length}
                </span>
              </div>

              <div
                dir="ltr"
                className="relative h-10 shrink-0 select-none"
                style={{ width: `${TIMELINE_WIDTH_PX}px` }}
              >
                {timeTicks.map((tick) => (
                  <div
                    key={tick.offsetPx}
                    className="border-border/60 absolute top-0 bottom-0 flex items-center border-s ps-2"
                    style={{ left: `${tick.offsetPx}px`, width: `${HALF_HOUR_WIDTH_PX}px` }}
                  >
                    <span
                      className={cn(
                        "truncate text-xs tabular-nums",
                        tick.isHour
                          ? "text-foreground/90 font-semibold"
                          : "text-muted-foreground font-normal",
                      )}
                    >
                      {tick.label}
                    </span>
                  </div>
                ))}

                {isNowInWindow ? (
                  <div
                    className="pointer-events-none absolute top-0 bottom-0 z-10 -translate-x-1/2"
                    style={{ left: `${nowOffsetPx}px` }}
                  >
                    <span className="bg-destructive-fill text-destructive-foreground mt-1 block rounded-full px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide uppercase shadow-xs">
                      Now
                    </span>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Virtualized channel rows */}
            <div className="relative" style={{ height: `${rowVirtualizer.getTotalSize()}px` }}>
              {isNowInWindow ? (
                <div
                  aria-hidden="true"
                  className="bg-destructive pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 shadow-[0_0_8px_rgba(239,68,68,0.65)]"
                  style={{ insetInlineStart: `calc(var(--guide-channel-col) + ${nowOffsetPx}px)` }}
                />
              ) : null}

              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const channel = filteredChannels[virtualRow.index];
                if (!channel) {
                  return null;
                }
                const chunkIndex = Math.floor(virtualRow.index / GUIDE_CHUNK_SIZE);
                const isChunkLoading = Boolean(guideQueries[chunkIndex]?.isLoading);
                const rowProgrammes = programmesByChannel.get(String(channel.id)) ?? [];
                const isFav = favoriteIds.has(String(channel.id));
                const isRowFocused = clampedFocus?.rowIndex === virtualRow.index;

                return (
                  <div
                    key={channel.id}
                    className="absolute start-0 top-0 flex w-full"
                    style={{
                      height: `${ROW_HEIGHT_PX}px`,
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                  >
                    {/* Sticky left channel cell */}
                    <div
                      className={cn(
                        "border-border/70 bg-card sticky start-0 z-25 flex h-full w-(--guide-channel-col) shrink-0 items-center gap-1.5 border-e border-b px-2 md:gap-2 md:px-2.5",
                        isRowFocused && "bg-accent/90",
                      )}
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleFavorite(channel.id)}
                        aria-label={
                          isFav
                            ? `Remove ${channel.name} from favorites`
                            : `Add ${channel.name} to favorites`
                        }
                        aria-pressed={isFav}
                        className="text-muted-foreground hover:text-warning hidden size-6 shrink-0 items-center justify-center rounded-md transition-colors md:flex"
                      >
                        <Star
                          className={cn("size-3.5", isFav && "fill-warning text-warning")}
                          aria-hidden="true"
                        />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleWatchChannel(channel.id)}
                        title={`Watch ${channel.name}`}
                        className="hover:bg-accent/70 focus-visible:ring-ring/50 flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1 text-start transition-colors focus-visible:ring-[2px] focus-visible:outline-none"
                      >
                        <ChannelLogo baseUrl={baseUrl} channel={channel} size="sm" />
                        <div className="min-w-0 flex-1">
                          {channel.number != null ? (
                            <span className="text-muted-foreground block font-mono text-[0.6875rem] leading-tight font-semibold tabular-nums">
                              {channel.number}
                            </span>
                          ) : null}
                          <span className="text-foreground block truncate text-xs leading-tight font-medium">
                            {channel.name}
                          </span>
                        </div>
                      </button>
                    </div>

                    {/* Horizontal timeline cells */}
                    <div
                      dir="ltr"
                      className="border-border/50 relative h-full shrink-0 border-b"
                      style={{
                        width: `${TIMELINE_WIDTH_PX}px`,
                        backgroundImage:
                          "repeating-linear-gradient(to right, transparent 0, transparent 109px, color-mix(in srgb, var(--border) 45%, transparent) 109px, color-mix(in srgb, var(--border) 45%, transparent) 110px)",
                      }}
                    >
                      {isChunkLoading ? (
                        <div className="flex h-full items-center gap-2 px-2">
                          <Skeleton className="h-12 w-56 rounded-lg opacity-60" />
                          <Skeleton className="h-12 w-80 rounded-lg opacity-45" />
                          <Skeleton className="h-12 w-64 rounded-lg opacity-35" />
                        </div>
                      ) : rowProgrammes.length === 0 ? (
                        <div className="text-muted-foreground/70 flex h-full items-center px-3 text-xs">
                          No schedule data
                        </div>
                      ) : (
                        rowProgrammes.map((programme, progIndex) => {
                          const rawStartMs = Date.parse(programme.start);
                          const rawEndMs = Date.parse(programme.end);
                          const clippedStartMs = Math.max(rawStartMs, windowStartMs);
                          const clippedEndMs = Math.min(rawEndMs, windowEndMs);
                          const leftPx =
                            ((clippedStartMs - windowStartMs) / 3_600_000) * HOUR_WIDTH_PX;
                          const widthPx = Math.max(
                            26,
                            ((clippedEndMs - clippedStartMs) / 3_600_000) * HOUR_WIDTH_PX - 2,
                          );
                          const isAiring = nowMs >= rawStartMs && nowMs < rawEndMs;
                          const isFocused =
                            isRowFocused && clampedFocus?.programmeIndex === progIndex;
                          const hasReminder = reminderProgrammeIds.has(programme.id);
                          const genreClasses = getGenreCardStyle(programme.category ?? []);

                          return (
                            <button
                              key={`${programme.id}-${programme.start}`}
                              type="button"
                              data-guide-programme-cell="true"
                              onClick={() => {
                                setFocusCoord({
                                  rowIndex: virtualRow.index,
                                  programmeIndex: progIndex,
                                  anchorTimeMs: (clippedStartMs + clippedEndMs) / 2,
                                });
                                setSheetSelection({ channel, programme });
                              }}
                              className={cn(
                                "border-border/50 absolute top-1 bottom-1 flex flex-col justify-between overflow-hidden rounded-lg border border-s-[3px] px-2 py-1.5 text-start transition-colors focus-visible:outline-none",
                                genreClasses,
                                isAiring && "ring-primary/35 ring-1 ring-inset",
                                isFocused && "ring-primary z-10 ring-2 ring-inset",
                              )}
                              style={{
                                left: `${leftPx}px`,
                                width: `${widthPx}px`,
                              }}
                            >
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span className="text-foreground truncate text-xs leading-tight font-semibold">
                                  {programme.title}
                                </span>
                                {hasReminder ? (
                                  <BellRing
                                    className="text-primary size-3 shrink-0"
                                    aria-label="Reminder set"
                                  />
                                ) : null}
                              </div>

                              {widthPx >= 72 ? (
                                <div className="flex min-w-0 items-center justify-between gap-1.5">
                                  <span className="text-muted-foreground truncate text-[0.6875rem] tabular-nums">
                                    {TIME_FORMATTER.format(new Date(rawStartMs))}
                                  </span>

                                  {widthPx >= 112 ? (
                                    <div className="flex shrink-0 items-center gap-1">
                                      {programme.isLive ? (
                                        <Badge
                                          variant="destructive"
                                          className="h-4 px-1 py-0 text-[0.625rem]"
                                        >
                                          LIVE
                                        </Badge>
                                      ) : null}
                                      {programme.isNew ? (
                                        <Badge className="bg-info/20 text-info-label border-info/30 h-4 border px-1 py-0 text-[0.625rem]">
                                          NEW
                                        </Badge>
                                      ) : null}
                                      {programme.isPremiere ? (
                                        <Badge className="bg-warning/20 text-warning-label border-warning/30 h-4 border px-1 py-0 text-[0.625rem]">
                                          PREMIERE
                                        </Badge>
                                      ) : null}
                                    </div>
                                  ) : null}
                                </div>
                              ) : null}
                            </button>
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <ProgrammeSheet
        open={sheetSelection !== null}
        onOpenChange={(open) => {
          if (!open) {
            setSheetSelection(null);
          }
        }}
        baseUrl={baseUrl}
        channel={sheetSelection?.channel ?? null}
        programme={sheetSelection?.programme ?? null}
        reminders={reminders}
        onWatchChannel={handleWatchChannel}
      />
    </div>
  );
}

export default TvGuidePage;
