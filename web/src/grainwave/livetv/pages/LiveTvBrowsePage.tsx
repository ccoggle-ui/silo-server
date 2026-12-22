// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  AlertTriangle,
  ArrowUpDown,
  CircleDot,
  Clock,
  Info,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Star,
  Tv,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import {
  useLiveTvAccess,
  useLiveTvChannelOrder,
  useLiveTvChannels,
  useLiveTvFavorites,
  useLiveTvNow,
  useLiveTvReminders,
  useLiveTvSearch,
  useToggleLiveTvFavorite,
} from "../api/queries";
import type { ChannelDto, GuideProgrammeDto } from "../api/types";
import { ChannelLogo } from "../components/ChannelLogo";
import { ChannelOrderDialog } from "../components/ChannelOrderDialog";
import { EditGroupsDialog } from "../components/EditGroupsDialog";
import { ProgrammeSheet } from "../components/ProgrammeSheet";
import { watchGroupState } from "../player/watchGroup";
import {
  type GroupFilter,
  normalizeChannelIds,
  orderGroups,
  resolveGroupFilter,
  selectChannels,
} from "../prefs/channelOrder";
import { useGuidePreferences } from "../prefs/guidePreferences";

const TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});

const DAY_TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

function getProgressInfo(
  programme: GuideProgrammeDto | null | undefined,
  nowMs: number,
): { progressPct: number; remainingMin: number; isAiring: boolean } {
  if (!programme) {
    return { progressPct: 0, remainingMin: 0, isAiring: false };
  }
  const startMs = Date.parse(programme.start);
  const endMs = Date.parse(programme.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return { progressPct: 0, remainingMin: 0, isAiring: false };
  }
  if (nowMs < startMs || nowMs >= endMs) {
    return { progressPct: 0, remainingMin: 0, isAiring: false };
  }
  const progressPct = Math.min(100, Math.max(0, ((nowMs - startMs) / (endMs - startMs)) * 100));
  const remainingMin = Math.max(1, Math.ceil((endMs - nowMs) / 60_000));
  return { progressPct, remainingMin, isAiring: true };
}

function formatTimeShort(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) {
    return "";
  }
  return TIME_FORMATTER.format(new Date(ms));
}

function formatProgrammeWindow(programme: GuideProgrammeDto, nowMs: number): string {
  const startMs = Date.parse(programme.start);
  const endMs = Date.parse(programme.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
    return "";
  }
  const now = new Date(nowMs);
  const start = new Date(startMs);
  const isToday =
    now.getFullYear() === start.getFullYear() &&
    now.getMonth() === start.getMonth() &&
    now.getDate() === start.getDate();
  const startLabel = isToday ? TIME_FORMATTER.format(start) : DAY_TIME_FORMATTER.format(start);
  return `${startLabel} – ${TIME_FORMATTER.format(new Date(endMs))}`;
}

function showErrorToast(message: string): void {
  toast.error(message);
}

export function LiveTvBrowsePage() {
  const navigate = useNavigate();
  const { baseUrl } = useLiveTvAccess();

  const channelsQuery = useLiveTvChannels(baseUrl);
  const nowQuery = useLiveTvNow(baseUrl);
  const favoritesQuery = useLiveTvFavorites(baseUrl);
  const orderQuery = useLiveTvChannelOrder(baseUrl);
  const remindersQuery = useLiveTvReminders(baseUrl);
  const toggleFavorite = useToggleLiveTvFavorite(baseUrl);

  const { preferences } = useGuidePreferences();
  const { hiddenGroupIds, groupOrder, groupNames, defaultGroup } = preferences;

  // Null until the user picks a group, so the default group applies.
  const [chosenGroup, setActiveGroup] = useState<GroupFilter | null>(null);
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [isGroupsEditorOpen, setIsGroupsEditorOpen] = useState(false);
  const [searchInput, setSearchInput] = useState("");
  const [debouncedQuery, setDebouncedQuery] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [sheetSelection, setSheetSelection] = useState<{
    channel: ChannelDto;
    programme: GuideProgrammeDto;
  } | null>(null);

  const scrollParentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 250);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setNowMs(Date.now());
    }, 30_000);
    return () => window.clearInterval(interval);
  }, []);

  const isSearchActive = debouncedQuery.length > 0;
  const searchQuery = useLiveTvSearch(baseUrl, debouncedQuery, 50, isSearchActive);

  const allChannels = useMemo(
    () => channelsQuery.data?.channels ?? [],
    [channelsQuery.data?.channels],
  );

  const channelById = useMemo(() => {
    const map = new Map<number, ChannelDto>();
    for (const channel of allChannels) {
      map.set(channel.id, channel);
    }
    return map;
  }, [allChannels]);

  const rawGroups = useMemo(() => channelsQuery.data?.groups ?? [], [channelsQuery.data?.groups]);

  const sortedGroups = useMemo(
    () => orderGroups(rawGroups, allChannels, groupOrder, groupNames),
    [rawGroups, allChannels, groupOrder, groupNames],
  );

  const groupChannelCounts = useMemo(() => {
    const counts = new Map<number, number>();
    for (const channel of allChannels) {
      counts.set(channel.groupId, (counts.get(channel.groupId) ?? 0) + 1);
    }
    return counts;
  }, [allChannels]);

  const visibleGroups = useMemo(
    () => sortedGroups.filter((group) => !hiddenGroupIds.includes(group.id)),
    [sortedGroups, hiddenGroupIds],
  );
  const activeGroup = resolveGroupFilter(chosenGroup ?? defaultGroup, visibleGroups);

  const allCount = useMemo(
    () =>
      selectChannels({
        channels: allChannels,
        groups: rawGroups,
        filter: "all",
        favoriteIds: [],
        orderIds: [],
        hiddenGroupIds,
      }).length,
    [allChannels, rawGroups, hiddenGroupIds],
  );

  const favoriteIds = useMemo(
    () => new Set(normalizeChannelIds(favoritesQuery.data?.channelIds ?? [])),
    [favoritesQuery.data?.channelIds],
  );

  const favoriteCount = useMemo(() => {
    let count = 0;
    for (const channel of allChannels) {
      if (favoriteIds.has(String(channel.id))) {
        count += 1;
      }
    }
    return count;
  }, [allChannels, favoriteIds]);

  const filteredChannels = useMemo(
    () =>
      selectChannels({
        channels: allChannels,
        groups: rawGroups,
        filter: activeGroup,
        favoriteIds: favoritesQuery.data?.channelIds ?? [],
        orderIds: orderQuery.data?.channelIds ?? [],
        hiddenGroupIds,
      }),
    [
      allChannels,
      rawGroups,
      activeGroup,
      favoritesQuery.data?.channelIds,
      orderQuery.data?.channelIds,
      hiddenGroupIds,
    ],
  );

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual returns imperative helpers that are intentionally unmemoized
  const rowVirtualizer = useVirtualizer({
    count: filteredChannels.length,
    getScrollElement: () => scrollParentRef.current,
    estimateSize: () => 92,
    overscan: 10,
  });

  // Waiting for the list that decides this view avoids showing it empty or out of order.
  const isListLoading =
    activeGroup === "favorites"
      ? favoritesQuery.isLoading
      : typeof activeGroup === "number" && orderQuery.isLoading;
  const allHidden = activeGroup === "all" && sortedGroups.length > 0 && allCount === 0;

  const handleWatchChannel = (channelId: number) => {
    void navigate(`/tv/watch/${channelId}`, {
      state: watchGroupState(isSearchActive ? "all" : activeGroup),
    });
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

  const handleClearSearch = () => {
    setSearchInput("");
    setDebouncedQuery("");
  };

  const nowChannels = nowQuery.data?.channels ?? {};
  const reminders = remindersQuery.data?.reminders ?? [];
  const isStale = Boolean(channelsQuery.data?.stale || nowQuery.data?.stale);

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      {/* Top bar: search + group pills */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full min-w-0 md:max-w-xl">
            <Search
              className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search channels and programs..."
              aria-label="Search channels and programs"
              className="bg-card/80 ps-9 pe-9"
            />
            {searchInput ? (
              <button
                type="button"
                onClick={handleClearSearch}
                aria-label="Clear search"
                className="text-muted-foreground hover:text-foreground absolute end-2 top-1/2 flex size-6 -translate-y-1/2 items-center justify-center rounded-md transition-colors"
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            ) : null}
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={allChannels.length === 0}
            onClick={() => setIsEditorOpen(true)}
          >
            <ArrowUpDown className="size-3.5" aria-hidden="true" />
            Edit channels
          </Button>

          {isStale ? (
            <div className="border-warning/30 bg-warning/10 text-warning-label inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              <span>Channel or guide data may be slightly out of date.</span>
            </div>
          ) : null}
        </div>

        {!isSearchActive ? (
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <div
                role="tablist"
                aria-label="Channel groups"
                className="flex w-full items-center gap-2 overflow-x-auto pe-10 pb-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeGroup === "all"}
                  onClick={() => setActiveGroup("all")}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:text-sm",
                    "focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none",
                    activeGroup === "all"
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border/80 bg-card/70 text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <span>All Channels</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[0.6875rem] tabular-nums",
                      activeGroup === "all"
                        ? "bg-primary-foreground/15 text-primary-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {allCount}
                  </span>
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={activeGroup === "favorites"}
                  onClick={() => setActiveGroup("favorites")}
                  className={cn(
                    "inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:text-sm",
                    "focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none",
                    activeGroup === "favorites"
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border/80 bg-card/70 text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  <Star
                    className={cn(
                      "size-3.5",
                      activeGroup === "favorites" ? "fill-current" : "text-warning",
                    )}
                    aria-hidden="true"
                  />
                  <span>Favorites</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.5 text-[0.6875rem] tabular-nums",
                      activeGroup === "favorites"
                        ? "bg-primary-foreground/15 text-primary-foreground"
                        : "bg-muted text-muted-foreground",
                    )}
                  >
                    {favoriteCount}
                  </span>
                </button>

                {visibleGroups.map((group) => {
                  const count = groupChannelCounts.get(group.id) ?? 0;
                  const isSelected = activeGroup === group.id;
                  return (
                    <button
                      key={group.id}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      onClick={() => setActiveGroup(group.id)}
                      className={cn(
                        "inline-flex shrink-0 items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:text-sm",
                        "focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none",
                        isSelected
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border/80 bg-card/70 text-muted-foreground hover:bg-accent hover:text-foreground",
                      )}
                    >
                      <span>{group.name}</span>
                      <span
                        className={cn(
                          "rounded-full px-1.5 py-0.5 text-[0.6875rem] tabular-nums",
                          isSelected
                            ? "bg-primary-foreground/15 text-primary-foreground"
                            : "bg-muted text-muted-foreground",
                        )}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div
                aria-hidden="true"
                className="from-background pointer-events-none absolute inset-y-0 end-0 w-10 bg-linear-to-l to-transparent"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={sortedGroups.length === 0}
              onClick={() => setIsGroupsEditorOpen(true)}
              className="shrink-0"
            >
              <SlidersHorizontal className="size-3.5" aria-hidden="true" />
              Edit groups
            </Button>
          </div>
        ) : null}
      </div>

      {/* Search results mode */}
      {isSearchActive ? (
        <div className="space-y-6">
          {searchQuery.isLoading ? (
            <div className="space-y-3">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-16 w-full rounded-xl" />
              <Skeleton className="h-16 w-full rounded-xl" />
            </div>
          ) : searchQuery.isError ? (
            <div className="border-border bg-card flex flex-col items-center gap-3 rounded-2xl border p-8 text-center">
              <p className="text-foreground text-sm font-medium">Search failed</p>
              <p className="text-muted-foreground text-xs">
                {searchQuery.error instanceof Error
                  ? searchQuery.error.message
                  : "Unable to search Live TV right now."}
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => searchQuery.refetch()}
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                Try again
              </Button>
            </div>
          ) : (searchQuery.data?.channels.length ?? 0) === 0 &&
            (searchQuery.data?.programmes.length ?? 0) === 0 ? (
            <div className="border-border bg-card flex flex-col items-center gap-3 rounded-2xl border p-10 text-center">
              <Search className="text-muted-foreground size-8" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-foreground text-sm font-semibold">
                  No results for &ldquo;{debouncedQuery}&rdquo;
                </p>
                <p className="text-muted-foreground text-xs">
                  Try another channel name, channel number, or program title.
                </p>
              </div>
              <Button type="button" variant="outline" size="sm" onClick={handleClearSearch}>
                Clear search
              </Button>
            </div>
          ) : (
            <>
              {(searchQuery.data?.channels.length ?? 0) > 0 ? (
                <section aria-label="Matching channels" className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h2 className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                      Channels ({searchQuery.data?.channels.length ?? 0})
                    </h2>
                  </div>
                  <div className="divide-border/60 border-border/80 bg-card/70 divide-y overflow-hidden rounded-xl border">
                    {(searchQuery.data?.channels ?? []).map((channel) => {
                      const isFav = favoriteIds.has(String(channel.id));
                      const nowEntry = nowChannels[String(channel.id)];
                      return (
                        <div
                          key={channel.id}
                          className="hover:bg-accent/50 flex items-center gap-3 px-3 py-2.5 transition-colors sm:px-4"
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
                            className="text-muted-foreground hover:text-warning flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors"
                          >
                            <Star
                              className={cn("size-4", isFav && "fill-warning text-warning")}
                              aria-hidden="true"
                            />
                          </button>

                          <button
                            type="button"
                            onClick={() => handleWatchChannel(channel.id)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-start focus-visible:outline-none"
                          >
                            <ChannelLogo baseUrl={baseUrl} channel={channel} size="sm" />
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
                              {nowEntry?.current ? (
                                <p className="text-muted-foreground truncate text-xs">
                                  On now: {nowEntry.current.title}
                                </p>
                              ) : null}
                            </div>
                          </button>

                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => handleWatchChannel(channel.id)}
                          >
                            <Play className="size-3.5 fill-current" aria-hidden="true" />
                            Watch
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ) : null}

              {(searchQuery.data?.programmes.length ?? 0) > 0 ? (
                <section aria-label="Matching programs" className="space-y-2.5">
                  <h2 className="text-muted-foreground text-xs font-semibold tracking-wider uppercase">
                    Programs ({searchQuery.data?.programmes.length ?? 0})
                  </h2>
                  <div className="divide-border/60 border-border/80 bg-card/70 divide-y overflow-hidden rounded-xl border">
                    {(searchQuery.data?.programmes ?? []).map((hit) => {
                      const channel = channelById.get(hit.channelId) ?? {
                        id: hit.channelId,
                        number: null,
                        name: `Channel ${hit.channelId}`,
                        groupId: 0,
                      };
                      const progress = getProgressInfo(hit.programme, nowMs);
                      return (
                        <button
                          key={`${hit.channelId}-${hit.programme.id}-${hit.programme.start}`}
                          type="button"
                          onClick={() => setSheetSelection({ channel, programme: hit.programme })}
                          className="hover:bg-accent/50 flex w-full items-center gap-3 px-3 py-3 text-start transition-colors sm:px-4"
                        >
                          <ChannelLogo baseUrl={baseUrl} channel={channel} size="sm" />
                          <div className="min-w-0 flex-1 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-foreground truncate text-sm font-semibold">
                                {hit.programme.title}
                              </span>
                              {hit.programme.isLive || progress.isAiring ? (
                                <Badge
                                  variant="destructive"
                                  className="px-1.5 py-0 text-[0.625rem]"
                                >
                                  LIVE
                                </Badge>
                              ) : null}
                              {hit.programme.isNew ? (
                                <Badge className="bg-info/18 text-info-label border-info/30 border px-1.5 py-0 text-[0.625rem]">
                                  NEW
                                </Badge>
                              ) : null}
                              {hit.programme.isPremiere ? (
                                <Badge className="bg-warning/18 text-warning-label border-warning/30 border px-1.5 py-0 text-[0.625rem]">
                                  PREMIERE
                                </Badge>
                              ) : null}
                            </div>
                            <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                              <span className="truncate font-medium">
                                {channel.number != null ? `${channel.number} · ` : ""}
                                {channel.name}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Clock className="size-3" aria-hidden="true" />
                                {formatProgrammeWindow(hit.programme, nowMs)}
                              </span>
                            </div>
                          </div>
                          <Info
                            className="text-muted-foreground size-4 shrink-0"
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })}
                  </div>
                </section>
              ) : null}
            </>
          )}
        </div>
      ) : channelsQuery.isLoading || isListLoading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading channels">
          {Array.from({ length: 6 }).map((_, index) => (
            <Skeleton key={index} className="h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : channelsQuery.isError ? (
        <div className="border-border bg-card flex flex-col items-center gap-3 rounded-2xl border p-8 text-center">
          <p className="text-foreground text-base font-semibold">Unable to load channels</p>
          <p className="text-muted-foreground text-sm">
            {channelsQuery.error instanceof Error
              ? channelsQuery.error.message
              : "Something went wrong while fetching channels."}
          </p>
          <Button type="button" variant="outline" onClick={() => channelsQuery.refetch()}>
            <RefreshCw className="size-4" aria-hidden="true" />
            Retry
          </Button>
        </div>
      ) : filteredChannels.length === 0 ? (
        <div className="border-border bg-card flex flex-col items-center gap-3 rounded-2xl border p-10 text-center">
          {activeGroup === "favorites" ? (
            <>
              <div className="bg-warning/15 text-warning flex size-11 items-center justify-center rounded-full">
                <Star className="size-5" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h2 className="text-foreground text-base font-semibold">
                  No favorite channels yet
                </h2>
                <p className="text-muted-foreground max-w-sm text-sm">
                  Star any channel to pin it here for quick access.
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                className="mt-1"
                onClick={() => setActiveGroup("all")}
              >
                Browse All Channels
              </Button>
            </>
          ) : (
            <>
              <div className="bg-muted text-muted-foreground flex size-11 items-center justify-center rounded-full">
                <Tv className="size-5" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <h2 className="text-foreground text-base font-semibold">
                  {allHidden ? "All channel groups are hidden" : "No channels in this group"}
                </h2>
                <p className="text-muted-foreground text-sm">
                  {allHidden
                    ? "Show groups again in Live TV Settings."
                    : "Select another category or view all channels."}
                </p>
              </div>
              {activeGroup !== "all" && allCount > 0 ? (
                <Button
                  type="button"
                  variant="outline"
                  className="mt-1"
                  onClick={() => setActiveGroup("all")}
                >
                  Show All Channels
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : (
        <div
          ref={scrollParentRef}
          className="border-border/80 bg-card/45 h-[calc(100dvh-18rem)] min-h-[24rem] w-full overflow-y-auto rounded-2xl border"
        >
          <div className="relative w-full" style={{ height: `${rowVirtualizer.getTotalSize()}px` }}>
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const channel = filteredChannels[virtualRow.index];
              if (!channel) {
                return null;
              }
              const isFav = favoriteIds.has(String(channel.id));
              const nowEntry = nowChannels[String(channel.id)];
              const current = nowEntry?.current ?? null;
              const next = nowEntry?.next ?? null;
              const progress = getProgressInfo(current, nowMs);
              const detailProgramme = current ?? next;

              return (
                <div
                  key={channel.id}
                  data-index={virtualRow.index}
                  ref={rowVirtualizer.measureElement}
                  className="border-border/60 absolute start-0 top-0 w-full border-b last:border-b-0"
                  style={{ transform: `translateY(${virtualRow.start}px)` }}
                >
                  <div className="hover:bg-accent/45 grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-1.5 gap-y-2.5 px-3 py-3 transition-colors sm:grid-cols-[auto_16rem_minmax(0,1fr)_auto] sm:gap-x-3.5 sm:gap-y-0 sm:px-4 lg:grid-cols-[auto_18rem_minmax(0,1fr)_auto]">
                    <button
                      type="button"
                      onClick={() => handleToggleFavorite(channel.id)}
                      aria-label={
                        isFav
                          ? `Remove ${channel.name} from favorites`
                          : `Add ${channel.name} to favorites`
                      }
                      aria-pressed={isFav}
                      className="text-muted-foreground hover:bg-accent hover:text-warning focus-visible:ring-ring/50 col-start-2 row-start-1 flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:ring-[3px] focus-visible:outline-none sm:col-start-1 sm:row-start-1"
                    >
                      <Star
                        className={cn("size-4", isFav && "fill-warning text-warning")}
                        aria-hidden="true"
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleWatchChannel(channel.id)}
                      className="focus-visible:ring-ring/50 col-start-1 row-start-1 flex min-w-0 items-center gap-3 rounded-lg text-start focus-visible:ring-[3px] focus-visible:outline-none sm:col-start-2 sm:row-start-1 sm:w-64 sm:shrink-0 lg:w-72"
                    >
                      <ChannelLogo baseUrl={baseUrl} channel={channel} size="md" />
                      <div className="min-w-0 flex-1">
                        {channel.number != null ? (
                          <span className="text-muted-foreground block text-xs font-semibold tabular-nums">
                            {`Ch ${channel.number}`}
                          </span>
                        ) : null}
                        <span className="text-foreground block truncate text-sm font-semibold">
                          {channel.name}
                        </span>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleWatchChannel(channel.id)}
                      className="focus-visible:ring-ring/50 col-span-3 col-start-1 row-start-2 min-w-0 space-y-1.5 rounded-lg text-start focus-visible:ring-[3px] focus-visible:outline-none sm:col-span-1 sm:col-start-3 sm:row-start-1"
                    >
                      {current ? (
                        <>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-foreground truncate text-sm font-medium">
                              {current.title}
                            </span>
                            {current.isLive || progress.isAiring ? (
                              <Badge
                                variant="destructive"
                                className="gap-1 px-1.5 py-0 text-[0.625rem]"
                              >
                                <CircleDot className="size-2.5" aria-hidden="true" />
                                LIVE
                              </Badge>
                            ) : null}
                            {current.isNew ? (
                              <Badge className="bg-info/18 text-info-label border-info/30 border px-1.5 py-0 text-[0.625rem]">
                                NEW
                              </Badge>
                            ) : null}
                            {current.isPremiere ? (
                              <Badge className="bg-warning/18 text-warning-label border-warning/30 border px-1.5 py-0 text-[0.625rem]">
                                PREMIERE
                              </Badge>
                            ) : null}
                          </div>

                          {progress.isAiring ? (
                            <div className="flex max-w-xs items-center gap-2.5">
                              <div className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full">
                                <div
                                  className="bg-primary h-full rounded-full"
                                  style={{ width: `${progress.progressPct}%` }}
                                />
                              </div>
                              <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                                {progress.remainingMin}m left
                              </span>
                            </div>
                          ) : null}
                        </>
                      ) : (
                        <p className="text-muted-foreground text-xs">
                          No current program information
                        </p>
                      )}

                      {next ? (
                        <p className="text-muted-foreground truncate text-xs">
                          <span className="text-foreground/75 font-medium">Up next:</span>{" "}
                          {next.title}
                          {formatTimeShort(next.start) ? ` · ${formatTimeShort(next.start)}` : ""}
                        </p>
                      ) : null}
                    </button>

                    <div className="col-start-3 row-start-1 flex shrink-0 items-center gap-1 sm:col-start-4 sm:row-start-1 sm:gap-1.5">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={!detailProgramme}
                        aria-label={`Program details for ${channel.name}`}
                        onClick={() => {
                          if (detailProgramme) {
                            setSheetSelection({ channel, programme: detailProgramme });
                          }
                        }}
                      >
                        <Info className="size-4" aria-hidden="true" />
                      </Button>

                      <Button
                        type="button"
                        variant="secondary"
                        size="icon-sm"
                        aria-label={`Watch ${channel.name}`}
                        onClick={() => handleWatchChannel(channel.id)}
                        className="sm:hidden"
                      >
                        <Play className="size-3.5 fill-current" aria-hidden="true" />
                      </Button>

                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => handleWatchChannel(channel.id)}
                        className="hidden sm:inline-flex"
                      >
                        <Play className="size-3.5 fill-current" aria-hidden="true" />
                        Watch
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {isEditorOpen && baseUrl ? (
        <ChannelOrderDialog
          onClose={() => setIsEditorOpen(false)}
          baseUrl={baseUrl}
          channels={allChannels}
          groups={sortedGroups}
          allGroups={rawGroups}
          hiddenGroupIds={hiddenGroupIds}
          initialFilter={activeGroup}
        />
      ) : null}

      <EditGroupsDialog
        open={isGroupsEditorOpen}
        onOpenChange={setIsGroupsEditorOpen}
        groups={rawGroups}
        channels={allChannels}
        baseUrl={baseUrl}
      />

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

export default LiveTvBrowsePage;
