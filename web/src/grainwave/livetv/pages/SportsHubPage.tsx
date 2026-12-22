// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  AlertTriangle,
  CalendarDays,
  ChevronRight,
  Eye,
  EyeOff,
  Info,
  Loader2,
  Play,
  RefreshCw,
  Star,
  Trophy,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { GatewayProblemError } from "../api/gatewayClient";
import {
  useLiveTvAccess,
  useSportsCalendar,
  useSportsLive,
  useSportsSchedule,
} from "../api/queries";
import type { FollowedTeamDto, ScheduleGameDto, SportsCalendarDayDto } from "../api/types";
import { SportsFollowsModal } from "../components/SportsFollowsModal";
import {
  formatGameDayTime,
  formatGameTime,
  gamePhase,
  gameStatusLabel,
  isTrailing,
  LeaguePill,
  LiveDot,
  LivePill,
  SportsGameDetailSheet,
  type GamePhase,
} from "../components/SportsGameDetailSheet";
import {
  buildTeamDirectory,
  findTeamFollow,
  followKey,
  hasScore,
  leagueLabel,
  SportsTeamBadge,
  teamAccent,
  TeamScore,
  useTeamFollows,
  type SportsTeam,
} from "../components/SportsTeamBadge";
import { getSportsHideScores, setSportsHideScores } from "../player/recordingPlayback";
import { isLiveFeedCurrent, mergeLiveUpdate } from "./sportsLiveMerge";

const CALENDAR_DAYS_BEFORE = 2;
const CALENDAR_DAYS_AFTER = 10;
const CLOCK_TICK_MS = 30_000;
const SCHEDULE_REFRESH_MS = 60_000;
const NOT_READY_RETRY_MS = 8_000;
const LIVE_LEAD_MS = 15 * 60_000;

const LOCAL_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";

type LeagueFilter = "all" | "following" | (string & {});
type SheetSection = "overview" | "channels";
type OpenGame = (game: ScheduleGameDto, section?: SheetSection) => void;

const FOCUS_RING =
  "outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:border-ring";

/** `yyyy-MM-dd` for an instant in a time zone. */
function isoDateIn(tz: string, ms: number): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(ms);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function addDays(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Formats a calendar date as is, without shifting it into the local zone. */
function formatIsoDate(isoDate: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(`${isoDate}T00:00:00Z`).toLocaleDateString(undefined, {
    ...options,
    timeZone: "UTC",
  });
}

function isSportsNotReady(error: unknown): error is GatewayProblemError {
  return (
    error instanceof GatewayProblemError &&
    error.status === 503 &&
    (error.code ?? error.reason) === "sports_not_ready"
  );
}

function teamStyle(league: string, team: SportsTeam | undefined): CSSProperties {
  return { "--team": teamAccent(league, team) } as CSSProperties;
}

export function SportsHubPage() {
  const { baseUrl } = useLiveTvAccess();
  const tz = LOCAL_TIME_ZONE;

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(interval);
  }, []);
  const todayIso = isoDateIn(tz, nowMs);

  // null follows today, so the board rolls over at midnight.
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [league, setLeague] = useState<LeagueFilter>("all");
  const [hideScores, setHideScores] = useState(getSportsHideScores);
  const [showCalendar, setShowCalendar] = useState(true);
  const [followsOpen, setFollowsOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTarget, setSheetTarget] = useState<{
    game: ScheduleGameDto;
    section: SheetSection;
  } | null>(null);

  const selectedDate = pickedDate ?? todayIso;
  const isToday = selectedDate === todayIso;

  // The league filter runs here rather than as a request parameter: a filtered response lists
  // only that league, which would empty the filter strip and the "Your teams" rail.
  const scheduleQuery = useSportsSchedule(baseUrl, { date: selectedDate, tz });
  const calendarQuery = useSportsCalendar(baseUrl, {
    from: addDays(todayIso, -CALENDAR_DAYS_BEFORE),
    to: addDays(todayIso, CALENDAR_DAYS_AFTER),
    tz,
  });
  const { follows } = useTeamFollows(baseUrl);

  const scheduleGames = scheduleQuery.data?.games;
  const isLiveBoard =
    isToday ||
    (scheduleGames ?? []).some(
      (game) =>
        game.state === "in" ||
        (game.state === "pre" && Math.abs(Date.parse(game.startUtc) - nowMs) <= LIVE_LEAD_MS),
    );
  const liveQuery = useSportsLive(baseUrl, tz, isLiveBoard);
  const liveGames =
    isLiveBoard && isLiveFeedCurrent(liveQuery, scheduleQuery) ? liveQuery.data?.games : undefined;

  const { refetch: refetchSchedule } = scheduleQuery;
  const { refetch: refetchCalendar } = calendarQuery;

  // The live feed drops finished games and has no channel data, so refresh the schedule as well.
  useEffect(() => {
    if (!isLiveBoard || !baseUrl) {
      return;
    }
    const interval = window.setInterval(() => {
      if (!document.hidden) {
        void refetchSchedule();
        void refetchCalendar();
      }
    }, SCHEDULE_REFRESH_MS);
    return () => window.clearInterval(interval);
  }, [baseUrl, isLiveBoard, refetchCalendar, refetchSchedule]);

  const notReadyError = isSportsNotReady(scheduleQuery.error) ? scheduleQuery.error : null;
  const retryDelayMs = notReadyError ? (notReadyError.retryAfterMs ?? NOT_READY_RETRY_MS) : null;
  useEffect(() => {
    if (retryDelayMs === null) {
      return;
    }
    const timer = window.setTimeout(() => {
      void refetchSchedule();
      void refetchCalendar();
    }, retryDelayMs);
    return () => window.clearTimeout(timer);
  }, [refetchCalendar, refetchSchedule, retryDelayMs, scheduleQuery.errorUpdatedAt]);

  const games = useMemo(() => {
    const updates = new Map((liveGames ?? []).map((game) => [game.id, game]));
    return (scheduleGames ?? []).map((game) => {
      const live = updates.get(game.id);
      const merged = live ? mergeLiveUpdate(game, live) : game;
      const followed =
        game.followed ||
        Boolean(
          findTeamFollow(follows, game.league, game.away) ??
          findTeamFollow(follows, game.league, game.home),
        );
      return followed === merged.followed ? merged : { ...merged, followed };
    });
  }, [follows, liveGames, scheduleGames]);

  const leagues = useMemo(() => {
    const names = new Map<string, string>();
    for (const sport of scheduleQuery.data?.sports ?? []) {
      for (const entry of sport.leagues) {
        names.set(entry.id, leagueLabel(entry.id, entry.name));
      }
    }
    for (const game of scheduleGames ?? []) {
      if (!names.has(game.league)) {
        names.set(game.league, leagueLabel(game.league, game.leagueName));
      }
    }
    // Keep the active filter reachable on a day without that league.
    if (league !== "all" && league !== "following" && !names.has(league)) {
      names.set(league, leagueLabel(league));
    }
    return [...names].map(([id, label]) => ({ id, label }));
  }, [league, scheduleGames, scheduleQuery.data?.sports]);

  const board = useMemo(() => {
    const phases: Record<GamePhase, ScheduleGameDto[]> = { live: [], upcoming: [], final: [] };
    for (const game of games) {
      const isVisible =
        league === "all" || (league === "following" ? game.followed : game.league === league);
      if (isVisible) {
        phases[gamePhase(game, nowMs)].push(game);
      }
    }
    phases.live.sort((a, b) => Number(b.followed) - Number(a.followed));
    const inProgress = phases.live.filter((game) => game.state === "in");
    const featured =
      inProgress.find((game) => game.followed) ??
      inProgress.find((game) => game.channelCount > 0) ??
      inProgress[0] ??
      null;
    return { ...phases, featured, otherLive: phases.live.filter((game) => game !== featured) };
  }, [games, league, nowMs]);

  const openGame: OpenGame = (game, section = "overview") => {
    setSheetTarget({ game, section });
    setSheetOpen(true);
  };
  const sheetGame = sheetTarget
    ? (games.find((game) => game.id === sheetTarget.game.id) ?? sheetTarget.game)
    : null;

  const dateLabel = formatIsoDate(selectedDate, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const isEmpty = board.live.length + board.upcoming.length + board.final.length === 0;
  const hasSchedule = scheduleQuery.data !== undefined;
  // A retry clears the error while it runs; keep the notice up instead of flashing skeletons.
  const isWaitingForSports =
    !hasSchedule &&
    (notReadyError !== null ||
      isSportsNotReady(scheduleQuery.failureReason) ||
      (scheduleQuery.isPending && scheduleQuery.errorUpdateCount > 0));

  const handleRetry = () => {
    void refetchSchedule();
    void refetchCalendar();
  };

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <div className="flex min-w-0 flex-col gap-3 xl:flex-row xl:items-center xl:justify-between xl:gap-6">
        <LeagueStrip
          leagues={leagues}
          selected={league}
          onSelect={setLeague}
          isLoading={scheduleQuery.isLoading}
        />
        <div className="order-first flex shrink-0 flex-wrap gap-2 xl:order-none">
          <Button
            type="button"
            variant="outline"
            onClick={() => setFollowsOpen(true)}
            className="max-sm:flex-1 max-sm:gap-1.5 max-sm:text-xs max-sm:has-[>svg]:px-2"
          >
            <Users aria-hidden="true" />
            My teams
            {follows.length > 0 ? (
              <span className="bg-foreground/12 rounded-sm px-1.5 text-xs font-bold tabular-nums">
                {follows.length}
                <span className="sr-only"> followed</span>
              </span>
            ) : null}
          </Button>
          <Button
            type="button"
            variant="outline"
            aria-pressed={hideScores}
            onClick={() => {
              setHideScores(!hideScores);
              setSportsHideScores(!hideScores);
            }}
            className={cn(
              "max-sm:flex-1 max-sm:gap-1.5 max-sm:text-xs max-sm:has-[>svg]:px-2",
              hideScores &&
                "border-warning/40 bg-warning/15 text-warning-label hover:bg-warning/25 hover:text-warning-label",
            )}
          >
            {hideScores ? <Eye aria-hidden="true" /> : <EyeOff aria-hidden="true" />}
            {hideScores ? "Scores hidden" : "Hide scores"}
          </Button>
          <Button
            type="button"
            variant={showCalendar ? "secondary" : "outline"}
            aria-expanded={showCalendar}
            aria-controls="sports-calendar"
            onClick={() => setShowCalendar(!showCalendar)}
            className="max-sm:flex-1 max-sm:gap-1.5 max-sm:text-xs max-sm:has-[>svg]:px-2"
          >
            <CalendarDays aria-hidden="true" />
            Calendar
          </Button>
        </div>
      </div>

      <div id="sports-calendar" hidden={!showCalendar} className="min-w-0">
        <CalendarStrip
          todayIso={todayIso}
          selectedDate={selectedDate}
          days={calendarQuery.data?.days}
          onSelect={(date) => setPickedDate(date === todayIso ? null : date)}
        />
      </div>

      <div className="flex min-h-9 flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-foreground text-xl font-bold tracking-tight">
          {isToday ? (
            <>
              Today <span className="text-muted-foreground font-medium">{dateLabel}</span>
            </>
          ) : (
            dateLabel
          )}
        </h2>
        {!isToday ? (
          <Button type="button" variant="secondary" size="sm" onClick={() => setPickedDate(null)}>
            Back to today
          </Button>
        ) : null}
        {hasSchedule && board.live.length > 0 && liveQuery.isError ? (
          <p className="text-warning-label flex items-center gap-1.5 text-sm">
            <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
            Live scores are delayed. Reconnecting&hellip;
          </p>
        ) : null}
      </div>

      {isWaitingForSports ? (
        <Notice
          icon={<Loader2 className="animate-spin motion-reduce:animate-none" />}
          title="Sports schedule is loading from the gateway"
          detail="Retrying automatically. The first load after a restart can take a minute."
          action={
            <Button type="button" variant="outline" onClick={handleRetry}>
              <RefreshCw aria-hidden="true" />
              Retry now
            </Button>
          }
        />
      ) : scheduleQuery.isError && !hasSchedule ? (
        <Notice
          icon={<AlertTriangle />}
          title="The sports schedule could not be loaded"
          detail={scheduleQuery.error.message}
          action={
            <Button type="button" variant="outline" onClick={handleRetry}>
              <RefreshCw aria-hidden="true" />
              Retry
            </Button>
          }
        />
      ) : !hasSchedule ? (
        <BoardSkeleton />
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[248px_minmax(0,1fr)]">
          <TeamsRail
            baseUrl={baseUrl}
            games={games}
            follows={follows}
            nowMs={nowMs}
            tz={tz}
            todayIso={todayIso}
            dateLabel={dateLabel}
            hideScores={hideScores}
            onOpenGame={openGame}
            onManage={() => setFollowsOpen(true)}
          />

          <div className="@container min-w-0 space-y-7">
            {board.featured ? (
              <ScoreBug
                game={board.featured}
                tz={tz}
                hideScores={hideScores}
                onOpenGame={openGame}
              />
            ) : null}

            {board.otherLive.length > 0 ? (
              <BoardSection title={board.featured ? "Also live" : "Live now"} isLive>
                <ul className="space-y-2">
                  {board.otherLive.map((game) => (
                    <li key={game.id}>
                      <LiveRow game={game} tz={tz} hideScores={hideScores} onOpenGame={openGame} />
                    </li>
                  ))}
                </ul>
              </BoardSection>
            ) : null}

            {board.upcoming.length > 0 ? (
              <BoardSection title="Upcoming">
                <GameGrid
                  games={board.upcoming}
                  phase="upcoming"
                  tz={tz}
                  hideScores={hideScores}
                  onOpenGame={openGame}
                />
              </BoardSection>
            ) : null}

            {board.final.length > 0 ? (
              <BoardSection title="Final">
                <GameGrid
                  games={board.final}
                  phase="final"
                  tz={tz}
                  hideScores={hideScores}
                  onOpenGame={openGame}
                />
              </BoardSection>
            ) : null}

            {isEmpty ? (
              <Notice
                icon={<Trophy />}
                title={
                  league === "all"
                    ? `No games on ${dateLabel}`
                    : league === "following"
                      ? `None of your teams play on ${dateLabel}`
                      : `No ${leagueLabel(league)} games on ${dateLabel}`
                }
                detail={
                  league === "all"
                    ? "Pick another day in the calendar."
                    : "Pick another day, or see every league."
                }
                action={
                  league === "all" ? null : (
                    <Button type="button" variant="outline" onClick={() => setLeague("all")}>
                      Show all leagues
                    </Button>
                  )
                }
              />
            ) : null}
          </div>
        </div>
      )}

      <SportsGameDetailSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        baseUrl={baseUrl}
        tz={tz}
        game={sheetGame}
        nowMs={nowMs}
        hideScores={hideScores}
        section={sheetTarget?.section}
      />
      <SportsFollowsModal
        open={followsOpen}
        onOpenChange={setFollowsOpen}
        baseUrl={baseUrl}
        tz={tz}
        todayIso={todayIso}
      />
    </div>
  );
}

function LeagueStrip({
  leagues,
  selected,
  onSelect,
  isLoading,
}: {
  leagues: { id: string; label: string }[];
  selected: LeagueFilter;
  onSelect: (league: LeagueFilter) => void;
  isLoading: boolean;
}) {
  const options = [
    { id: "all", label: "All" },
    { id: "following", label: "Following" },
    ...leagues,
  ];

  // The selected pill must stay on screen, or the strip looks like nothing is selected.
  const stripRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const revealSelected = () => {
      const strip = stripRef.current;
      const pill = strip?.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (strip && pill) {
        strip.scrollLeft = pill.offsetLeft - (strip.clientWidth - pill.offsetWidth) / 2;
      }
    };
    revealSelected();
    window.addEventListener("resize", revealSelected);
    return () => window.removeEventListener("resize", revealSelected);
  }, [selected]);

  return (
    <div className="min-w-0 flex-1">
      {/* The padding keeps focus rings inside the scroll box. */}
      <div
        ref={stripRef}
        role="group"
        aria-label="Filter by league"
        className="relative -m-1 flex items-center gap-2 overflow-x-auto mask-r-from-[calc(100%-2.5rem)] p-1 pe-10 [scrollbar-width:none]"
      >
        {options.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={selected === id}
            onClick={() => onSelect(id)}
            className={cn(
              "inline-flex h-9 shrink-0 items-center rounded-full border px-3.5 text-sm font-bold tracking-wide whitespace-nowrap uppercase transition-colors",
              FOCUS_RING,
              selected === id
                ? "border-primary bg-primary text-primary-foreground shadow-xs"
                : "border-border/80 bg-card/70 text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            {label}
          </button>
        ))}
        {isLoading
          ? [0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-9 w-16 shrink-0 rounded-full" />
            ))
          : null}
      </div>
    </div>
  );
}

function CalendarStrip({
  todayIso,
  selectedDate,
  days,
  onSelect,
}: {
  todayIso: string;
  selectedDate: string;
  days: SportsCalendarDayDto[] | undefined;
  onSelect: (date: string) => void;
}) {
  const dates = Array.from({ length: CALENDAR_DAYS_BEFORE + CALENDAR_DAYS_AFTER + 1 }, (_, index) =>
    addDays(todayIso, index - CALENDAR_DAYS_BEFORE),
  );
  return (
    <div
      role="group"
      aria-label="Choose a day"
      className="relative -m-1 flex gap-1.5 overflow-x-auto overscroll-x-contain p-1 [scrollbar-width:none]"
    >
      {dates.map((date) => {
        const day = days?.find((entry) => entry.date === date);
        const isSelected = date === selectedDate;
        const isLive = Boolean(day && day.liveGames > 0);
        return (
          <button
            key={date}
            type="button"
            aria-pressed={isSelected}
            aria-current={date === todayIso ? "date" : undefined}
            onClick={() => onSelect(date)}
            className={cn(
              "flex min-w-16 flex-1 flex-col items-center gap-0.5 rounded-lg border px-2 py-2 transition-colors",
              FOCUS_RING,
              isSelected
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-card text-foreground hover:bg-accent border-transparent",
            )}
          >
            <span className="text-xs font-bold tracking-wide whitespace-nowrap uppercase">
              {date === todayIso ? "Today" : formatIsoDate(date, { weekday: "short" })}
            </span>
            <span className="relative text-xl leading-tight font-bold tabular-nums">
              {Number(date.slice(8))}
              {isLive ? <LiveDot className="absolute start-full top-1/2 ms-1.5 -mt-1" /> : null}
            </span>
            <span
              className={cn(
                "text-xs whitespace-nowrap tabular-nums",
                !isSelected && "text-muted-foreground",
              )}
            >
              {/* The gateway counts only games on the user's channels. */}
              {day ? (
                <>
                  {day.games} on TV
                  {isLive ? <span className="sr-only">, {day.liveGames} live now</span> : null}
                </>
              ) : (
                <span aria-hidden="true">&nbsp;</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function BoardSection({
  title,
  isLive = false,
  children,
}: {
  title: string;
  isLive?: boolean;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="space-y-3">
      <h3 className="text-muted-foreground flex items-center gap-2 text-sm font-bold tracking-widest uppercase">
        {isLive ? <LiveDot /> : null}
        {title}
      </h3>
      {children}
    </section>
  );
}

function Notice({
  icon,
  title,
  detail,
  action,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  action: ReactNode;
}) {
  return (
    <div
      role="status"
      className="bg-card flex flex-col items-center gap-4 rounded-xl px-6 py-12 text-center"
    >
      <span aria-hidden="true" className="text-muted-foreground [&_svg]:size-7">
        {icon}
      </span>
      <div className="space-y-1">
        <p className="text-foreground font-semibold">{title}</p>
        <p className="text-muted-foreground max-w-md text-sm">{detail}</p>
      </div>
      {action}
    </div>
  );
}

function BoardSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading games"
      className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-[248px_minmax(0,1fr)]"
    >
      <div className="flex gap-3 overflow-hidden lg:flex-col">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-24 w-64 shrink-0 rounded-lg lg:w-full" />
        ))}
      </div>
      <div className="space-y-4">
        <Skeleton className="h-44 w-full rounded-xl" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <Skeleton key={index} className="h-36 rounded-lg" />
          ))}
        </div>
      </div>
    </div>
  );
}

const RAIL_PHASE_ORDER: Record<GamePhase, number> = { live: 0, upcoming: 1, final: 2 };

function TeamsRail({
  baseUrl,
  games,
  follows,
  nowMs,
  tz,
  todayIso,
  dateLabel,
  hideScores,
  onOpenGame,
  onManage,
}: {
  baseUrl: string | null;
  games: ScheduleGameDto[];
  follows: readonly FollowedTeamDto[];
  nowMs: number;
  tz: string;
  todayIso: string;
  dateLabel: string;
  hideScores: boolean;
  onOpenGame: OpenGame;
  onManage: () => void;
}) {
  const followedGames = games
    .filter((game) => game.followed)
    .map((game) => ({ game, phase: gamePhase(game, nowMs) }))
    .sort((a, b) => RAIL_PHASE_ORDER[a.phase] - RAIL_PHASE_ORDER[b.phase]);
  const idleFollows = follows.filter(
    (follow) =>
      !games.some(
        (game) =>
          findTeamFollow([follow], game.league, game.away) ??
          findTeamFollow([follow], game.league, game.home),
      ),
  );

  // Follows store only an id, so names and next games come from the week ahead.
  const weekQuery = useSportsSchedule(
    baseUrl,
    { from: todayIso, days: 7, tz },
    idleFollows.length > 0,
  );
  const weekGames = weekQuery.data?.games;
  const directory = useMemo(() => buildTeamDirectory(weekGames ?? []), [weekGames]);

  const isEmpty = followedGames.length === 0 && follows.length === 0;

  return (
    <section aria-label="Your teams" className="flex min-w-0 flex-col gap-4">
      <h3 className="text-muted-foreground text-sm font-bold tracking-widest uppercase">
        Your teams
      </h3>

      {isEmpty ? (
        <button
          type="button"
          onClick={onManage}
          className={cn(
            "border-border text-muted-foreground hover:bg-card hover:text-foreground flex w-full items-center gap-3 rounded-lg border border-dashed px-4 py-4 text-start text-sm transition-colors",
            FOCUS_RING,
          )}
        >
          <Star className="size-5 shrink-0" aria-hidden="true" />
          Follow teams to pin scores &amp; watch links here
        </button>
      ) : null}

      {followedGames.length > 0 ? (
        <ul className="relative -m-1 flex gap-3 overflow-x-auto overscroll-x-contain p-1 [scrollbar-width:none] lg:flex-col lg:overflow-visible">
          {followedGames.map(({ game, phase }) => (
            <li key={game.id} className="w-64 shrink-0 lg:w-full">
              <RailCard
                game={game}
                phase={phase}
                follows={follows}
                tz={tz}
                hideScores={hideScores}
                onOpenGame={onOpenGame}
              />
            </li>
          ))}
        </ul>
      ) : null}

      {idleFollows.length > 0 ? (
        <ul className="relative -m-1 flex gap-x-5 gap-y-2.5 overflow-x-auto overscroll-x-contain p-1 [scrollbar-width:none] lg:flex-col lg:overflow-visible">
          {idleFollows.map((follow) => {
            const team = directory.find((entry) =>
              findTeamFollow([follow], entry.league, entry.team),
            )?.team;
            const next = weekGames?.find(
              (game) =>
                Date.parse(game.startUtc) > nowMs &&
                (findTeamFollow([follow], game.league, game.away) ??
                  findTeamFollow([follow], game.league, game.home)),
            );
            const fallbackName = /^\d+$/.test(follow.teamKey)
              ? `${leagueLabel(follow.league)} team`
              : follow.teamKey;
            const name = team?.name ?? fallbackName;
            return (
              <li key={followKey(follow)} className="flex shrink-0 items-center gap-2.5">
                <SportsTeamBadge name={name} abbr={team?.abbr} logo={team?.logo} size="sm" />
                <div className="min-w-0 text-xs">
                  <p className="text-foreground truncate font-medium capitalize">{name}</p>
                  <p className="text-muted-foreground">No game on {dateLabel}</p>
                  {next ? (
                    <p className="text-muted-foreground tabular-nums">
                      Next: {formatGameDayTime(next.startUtc, tz)}
                    </p>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}

function RailCard({
  game,
  phase,
  follows,
  tz,
  hideScores,
  onOpenGame,
}: {
  game: ScheduleGameDto;
  phase: GamePhase;
  follows: readonly FollowedTeamDto[];
  tz: string;
  hideScores: boolean;
  onOpenGame: OpenGame;
}) {
  const isAway = Boolean(findTeamFollow(follows, game.league, game.away));
  const team = isAway ? game.away : (game.home ?? game.away);
  const opponent = isAway ? game.home : game.away;
  const showScores = phase !== "upcoming" && hasScore(team) && hasScore(opponent);

  return (
    <button
      type="button"
      onClick={() => onOpenGame(game)}
      style={teamStyle(game.league, team)}
      className={cn(
        "bg-card hover:bg-accent flex h-full min-h-24 w-full items-stretch overflow-hidden rounded-lg border border-transparent text-start transition-colors",
        FOCUS_RING,
      )}
    >
      <span className="flex w-22 shrink-0 items-center bg-[color-mix(in_oklab,var(--team)_75%,black)] ps-3 [clip-path:polygon(0_0,100%_0,80%_100%,0_100%)]">
        <SportsTeamBadge
          name={team?.name ?? game.title}
          abbr={team?.abbr}
          logo={team?.logo}
          size="lg"
        />
      </span>
      <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5 py-1.5 ps-2 pe-3">
        <span className="text-foreground line-clamp-2 shrink-0 leading-tight font-bold">
          {team?.name ?? game.title}
        </span>
        {opponent ? (
          showScores && hideScores ? (
            <span className="text-muted-foreground flex items-center gap-1.5 text-sm font-medium">
              {isAway ? "at" : "vs"} {opponent.abbr}
              <span className="bg-foreground/12 text-foreground rounded-sm px-1.5 text-xs whitespace-nowrap lg:capitalize">
                <span className="lg:sr-only">Score </span>hidden
              </span>
            </span>
          ) : showScores ? (
            <span className="text-muted-foreground truncate text-sm font-medium tabular-nums">
              <span className="text-foreground text-lg font-bold">{team?.score}</span>
              <span className="ms-2">
                {opponent.abbr} {opponent.score}
              </span>
            </span>
          ) : (
            <span className="text-muted-foreground truncate text-sm font-medium">
              {isAway ? "at" : "vs"} {opponent.abbr}
            </span>
          )
        ) : null}
        <span className="text-foreground flex min-w-0 items-center gap-1.5 text-xs font-medium tabular-nums">
          {phase === "live" ? (
            <>
              <LiveDot />
              <span className="sr-only">Live</span>
            </>
          ) : null}
          <span className="truncate">{gameStatusLabel(game, phase, tz, hideScores)}</span>
        </span>
      </span>
    </button>
  );
}

function BugTeam({
  game,
  team,
  opponent,
  hideScores,
  side,
}: {
  game: ScheduleGameDto;
  team: SportsTeam;
  opponent: SportsTeam | undefined;
  hideScores: boolean;
  side: "away" | "home";
}) {
  const isHome = side === "home";
  return (
    <div
      style={teamStyle(game.league, team)}
      className={cn("flex h-full min-w-0 items-stretch", isHome && "@3xl:flex-row-reverse")}
    >
      <div
        className={cn(
          "relative flex min-w-0 flex-1 items-center gap-3 py-3 ps-4 pe-9",
          "bg-[color-mix(in_oklab,var(--team)_60%,black)] text-white",
          "[clip-path:polygon(0_0,100%_0,calc(100%-1.5rem)_100%,0_100%)]",
          "@3xl:py-5",
          isHome &&
            "@3xl:flex-row-reverse @3xl:ps-9 @3xl:pe-4 @3xl:text-end @3xl:[clip-path:polygon(1.5rem_0,100%_0,100%_100%,0_100%)]",
        )}
      >
        <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-1.5 bg-(--team)" />
        <SportsTeamBadge
          name={team.name}
          abbr={team.abbr}
          logo={team.logo}
          size="lg"
          className="@3xl:size-10 @4xl:size-14"
        />
        <div className="min-w-0">
          <p className="line-clamp-3 text-lg leading-tight font-bold @3xl:text-base @4xl:text-xl">
            {team.name}
          </p>
          {team.record ? (
            <p className="mt-0.5 text-sm text-white/85 tabular-nums">{team.record}</p>
          ) : null}
        </div>
      </div>
      <div className="flex w-22 shrink-0 items-center justify-center @3xl:w-28">
        <TeamScore
          team={team}
          hidden={hideScores}
          className={cn(
            "text-4xl leading-none @3xl:text-5xl",
            !hideScores && "text-foreground",
            isTrailing(team, opponent, hideScores) && "text-muted-foreground",
          )}
        />
      </div>
    </div>
  );
}

/** The featured live game, drawn like a broadcast score bug. */
function ScoreBug({
  game,
  tz,
  hideScores,
  onOpenGame,
}: {
  game: ScheduleGameDto;
  tz: string;
  hideScores: boolean;
  onOpenGame: OpenGame;
}) {
  // ESPN sends "4:12 - 4th"; the clock leads and the period sits under it.
  const [clock, period] = gameStatusLabel(game, "live", tz, hideScores).split(/\s+-\s+/, 2);

  return (
    <section aria-label={`Featured live game: ${game.title}`} className="space-y-3">
      <div className="bg-card overflow-hidden rounded-xl">
        <div className="grid grid-cols-1 @3xl:grid-cols-[minmax(0,1fr)_8rem_minmax(0,1fr)] @4xl:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)]">
          <div className="order-first flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 @3xl:order-2 @3xl:flex-col @3xl:justify-center @3xl:px-2 @3xl:text-center">
            <LivePill />
            <p className="text-foreground text-lg leading-tight font-bold tabular-nums @3xl:text-2xl">
              {clock}
              {period ? (
                <span className="text-muted-foreground ms-2 text-sm font-semibold @3xl:ms-0 @3xl:block">
                  {period}
                </span>
              ) : null}
            </p>
            <LeaguePill game={game} className="ms-auto @3xl:ms-0" />
          </div>
          {game.away && game.home ? (
            <>
              <div className="min-w-0 @3xl:order-1">
                <BugTeam
                  game={game}
                  team={game.away}
                  opponent={game.home}
                  hideScores={hideScores}
                  side="away"
                />
              </div>
              <div className="min-w-0 @3xl:order-3">
                <BugTeam
                  game={game}
                  team={game.home}
                  opponent={game.away}
                  hideScores={hideScores}
                  side="home"
                />
              </div>
            </>
          ) : (
            <p className="text-foreground px-4 pb-4 text-xl font-bold @3xl:order-1 @3xl:col-span-2 @3xl:py-8">
              {game.title}
            </p>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {game.channelCount > 0 ? (
          <Button type="button" size="lg" onClick={() => onOpenGame(game, "channels")}>
            <Play className="fill-current" aria-hidden="true" />
            {game.channelCount === 1 ? "Watch" : `Channels (${game.channelCount})`}
          </Button>
        ) : null}
        <Button type="button" size="lg" variant="outline" onClick={() => onOpenGame(game)}>
          <Info aria-hidden="true" />
          Details
        </Button>
        {game.network ? (
          <span className="bg-foreground/12 text-foreground ms-auto max-w-full truncate rounded-sm px-2.5 py-1 text-sm font-bold">
            {game.network}
          </span>
        ) : null}
      </div>
    </section>
  );
}

function LiveRowTeam({
  game,
  team,
  opponent,
  hideScores,
}: {
  game: ScheduleGameDto;
  team: SportsTeam;
  opponent: SportsTeam;
  hideScores: boolean;
}) {
  return (
    <span
      style={teamStyle(game.league, team)}
      className={cn(
        "relative order-4 col-span-3 flex min-w-0 items-center gap-3 px-3 py-2.5 @3xl:order-none @3xl:col-span-1",
        isTrailing(team, opponent, hideScores) ? "text-muted-foreground" : "text-foreground",
      )}
    >
      <span
        aria-hidden="true"
        className="absolute inset-x-3 bottom-0 h-1 bg-[color-mix(in_oklab,var(--team)_80%,white)]"
      />
      <SportsTeamBadge name={team.name} abbr={team.abbr} logo={team.logo} size="sm" />
      <span className="line-clamp-2 min-w-0 flex-1 leading-tight font-bold @3xl:text-sm @5xl:text-base">
        {team.name}
      </span>
      <TeamScore team={team} hidden={hideScores} className="shrink-0 text-2xl leading-none" />
    </span>
  );
}

function LiveRow({
  game,
  tz,
  hideScores,
  onOpenGame,
}: {
  game: ScheduleGameDto;
  tz: string;
  hideScores: boolean;
  onOpenGame: OpenGame;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpenGame(game, game.channelCount > 0 ? "channels" : "overview")}
      className={cn(
        "bg-card hover:bg-accent grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-stretch overflow-hidden rounded-lg border border-transparent text-start transition-colors",
        "@3xl:grid-cols-[5rem_minmax(0,1fr)_minmax(0,1fr)_9rem_5.5rem]",
        FOCUS_RING,
      )}
    >
      <span className="bg-foreground/12 text-foreground flex items-center justify-center py-2 ps-3 pe-5 text-center text-xs font-bold tracking-wider uppercase [clip-path:polygon(0_0,100%_0,calc(100%-0.75rem)_100%,0_100%)]">
        {leagueLabel(game.league, game.leagueName)}
      </span>
      {game.away && game.home ? (
        <>
          <LiveRowTeam game={game} team={game.away} opponent={game.home} hideScores={hideScores} />
          <LiveRowTeam game={game} team={game.home} opponent={game.away} hideScores={hideScores} />
        </>
      ) : (
        <span className="text-foreground order-4 col-span-3 truncate px-3 py-3 font-bold @3xl:order-none @3xl:col-span-2">
          {game.title}
        </span>
      )}
      <span className="flex min-w-0 items-center gap-2 px-3 py-2 text-sm font-semibold tabular-nums">
        <LiveDot />
        <span className="min-w-0">
          <span className="sr-only">Live, </span>
          <span className="block truncate">{gameStatusLabel(game, "live", tz, hideScores)}</span>
          {game.network ? (
            <span className="text-muted-foreground block truncate text-xs font-medium">
              {game.network}
            </span>
          ) : null}
        </span>
      </span>
      <span className="bg-foreground/8 text-foreground flex items-center justify-center gap-1 px-3 text-sm font-bold whitespace-nowrap tabular-nums">
        {game.channelCount > 0 ? (
          <>
            {game.channelCount}
            <span aria-hidden="true">CH</span>
            <span className="sr-only">{game.channelCount === 1 ? "channel" : "channels"}</span>
          </>
        ) : (
          "Details"
        )}
        <ChevronRight className="size-4 rtl:rotate-180" aria-hidden="true" />
      </span>
    </button>
  );
}

function GameGrid({
  games,
  phase,
  tz,
  hideScores,
  onOpenGame,
}: {
  games: ScheduleGameDto[];
  phase: "upcoming" | "final";
  tz: string;
  hideScores: boolean;
  onOpenGame: OpenGame;
}) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {games.map((game) => (
        <li key={game.id} className="min-w-0">
          <GameTile
            game={game}
            phase={phase}
            tz={tz}
            hideScores={hideScores}
            onOpenGame={onOpenGame}
          />
        </li>
      ))}
    </ul>
  );
}

function GameTile({
  game,
  phase,
  tz,
  hideScores,
  onOpenGame,
}: {
  game: ScheduleGameDto;
  phase: "upcoming" | "final";
  tz: string;
  hideScores: boolean;
  onOpenGame: OpenGame;
}) {
  const isFinal = phase === "final";
  // A finished game's record already counts its result.
  const showRecord = !(isFinal && hideScores);
  const hasResult = isFinal && hasScore(game.away) && hasScore(game.home);
  const stripe = isFinal
    ? undefined
    : {
        backgroundImage: `linear-gradient(90deg, ${teamAccent(game.league, game.away)} 50%, ${teamAccent(game.league, game.home)} 50%)`,
      };
  const availability = isFinal
    ? null
    : game.channelCount > 0
      ? `Watch · ${game.channelCount} ch`
      : game.availability === "pending"
        ? "Pending"
        : null;

  return (
    <button
      type="button"
      onClick={() => onOpenGame(game)}
      className={cn(
        "bg-card hover:bg-accent flex h-full w-full flex-col overflow-hidden rounded-lg border border-transparent text-start transition-colors",
        FOCUS_RING,
      )}
    >
      <span
        aria-hidden="true"
        style={stripe}
        className={cn("h-1.5 w-full shrink-0", isFinal && "bg-foreground/20")}
      />
      <span className="flex w-full flex-1 flex-col gap-2.5 px-3.5 py-3">
        <span className="flex w-full items-center gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 truncate font-bold tabular-nums",
              isFinal
                ? "text-muted-foreground text-sm tracking-wider uppercase"
                : "text-foreground",
            )}
          >
            {gameStatusLabel(game, phase, tz, hideScores)}
            {hasResult && hideScores ? " · Score hidden" : ""}
          </span>
          {game.followed ? (
            <>
              <Star className="fill-warning text-warning size-4 shrink-0" aria-hidden="true" />
              <span className="sr-only">Followed</span>
            </>
          ) : null}
          <LeaguePill game={game} />
        </span>

        {game.away && game.home ? (
          <span className="flex w-full flex-col gap-1.5">
            <TileTeam
              team={game.away}
              opponent={game.home}
              showScore={hasResult && !hideScores}
              showRecord={showRecord}
              hideScores={hideScores}
            />
            <TileTeam
              team={game.home}
              opponent={game.away}
              showScore={hasResult && !hideScores}
              showRecord={showRecord}
              hideScores={hideScores}
              isHome
            />
          </span>
        ) : (
          <span className="text-foreground line-clamp-2 font-bold">{game.title}</span>
        )}

        {game.state === "delayed" || (!isFinal && (game.network || availability)) ? (
          <span className="mt-auto flex w-full items-center justify-between gap-2 pt-0.5 text-xs font-medium">
            <span className="text-muted-foreground min-w-0 truncate tabular-nums">
              {[game.state === "delayed" ? formatGameTime(game.startUtc, tz) : null, game.network]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {availability ? (
              <span
                className={cn(
                  "shrink-0 rounded-sm px-2 py-0.5 font-bold whitespace-nowrap tabular-nums",
                  game.channelCount > 0
                    ? "bg-foreground/12 text-foreground"
                    : "bg-foreground/8 text-muted-foreground",
                )}
              >
                {availability}
              </span>
            ) : null}
          </span>
        ) : null}
      </span>
    </button>
  );
}

function TileTeam({
  team,
  opponent,
  showScore,
  showRecord,
  hideScores,
  isHome = false,
}: {
  team: SportsTeam;
  opponent: SportsTeam;
  showScore: boolean;
  showRecord: boolean;
  hideScores: boolean;
  isHome?: boolean;
}) {
  return (
    <span
      className={cn(
        "flex w-full items-center gap-2.5 text-sm",
        showScore && isTrailing(team, opponent, hideScores)
          ? "text-muted-foreground font-medium"
          : "text-foreground font-bold",
      )}
    >
      <SportsTeamBadge name={team.name} abbr={team.abbr} logo={team.logo} size="sm" />
      <span className="min-w-0 flex-1 truncate">
        {isHome ? <span className="sr-only">at </span> : null}
        {team.name}
      </span>
      {showScore ? (
        <TeamScore team={team} hidden={false} className="text-base" />
      ) : showRecord && team.record ? (
        <span className="text-muted-foreground shrink-0 text-xs font-medium tabular-nums">
          {team.record}
        </span>
      ) : null}
    </span>
  );
}

export default SportsHubPage;
