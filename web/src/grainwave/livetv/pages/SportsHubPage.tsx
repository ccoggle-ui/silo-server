// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw, Trophy } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { GatewayProblemError } from "../api/gatewayClient";
import {
  useLiveTvAccess,
  useSportsCalendar,
  useSportsLive,
  useSportsSchedule,
  useSportsTeams,
} from "../api/queries";
import type { ScheduleGameDto, SportsTeamDto } from "../api/types";
import { SportsFollowsModal } from "../components/SportsFollowsModal";
import { SportsGameDetailSheet } from "../components/SportsGameDetailSheet";
import { leagueLabel, useTeamFollows } from "../components/SportsTeamBadge";
import { getSportsHideScores, setSportsHideScores } from "../player/recordingPlayback";
import { AlsoLive } from "../sports/hub/AlsoLive";
import { FeaturedGame } from "../sports/hub/FeaturedGame";
import { CalendarStrip, HubToolbar, type LeagueFilter } from "../sports/hub/HubHeader";
import { UpNext, YourTeams, type HubTextOptions } from "../sports/hub/TeamsRail";
import { useTuneGame } from "../sports/hub/useTuneGame";
import {
  buildHubSections,
  isGameFollowed,
  isGameInProgress,
  localDayOf,
  sportsDayOrder,
} from "../sports/hubSections";
import { GAME_GRID, GAME_GRID_ITEM } from "../sports/ui/boardClasses";
import { BoardButton, BoardNotice, BoardSection, BoardSurface } from "../sports/ui/BoardKit";
import { GameCard } from "../sports/ui/GameCard";
import { isLiveFeedCurrent, mergeLiveUpdate } from "./sportsLiveMerge";

const CALENDAR_DAYS_BEFORE = 2;
const CALENDAR_DAYS_AFTER = 10;
const FOLLOWED_GAMES_DAYS = 7;
const CLOCK_TICK_MS = 30_000;
const SCHEDULE_REFRESH_MS = 60_000;
const NOT_READY_RETRY_MS = 8_000;
const LIVE_LEAD_MS = 15 * 60_000;

const LOCAL_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";
const NO_TEAMS: SportsTeamDto[] = [];

type SheetSection = "overview" | "channels";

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

/** The game without its clock and records, for the detail sheet while scores are hidden. */
function withoutSpoilers(game: ScheduleGameDto): ScheduleGameDto {
  return {
    ...game,
    detail: undefined,
    away: game.away && { ...game.away, record: undefined },
    home: game.home && { ...game.home, record: undefined },
  };
}

export function SportsHubPage() {
  const { baseUrl, me } = useLiveTvAccess();
  const tz = LOCAL_TIME_ZONE;
  const hasTeamPages = Boolean(me?.features?.includes("sports.teams"));
  const hasTeamChannels = Boolean(me?.features?.includes("sports.teamChannels"));
  const teamsPath = hasTeamPages ? "/tv/sports/teams" : null;

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(interval);
  }, []);
  const todayIso = localDayOf(nowMs, tz);

  // null follows today, so the board rolls over at midnight.
  const [pickedDate, setPickedDate] = useState<string | null>(null);
  const [league, setLeague] = useState<LeagueFilter>("all");
  const [hideScores, setHideScores] = useState(getSportsHideScores);
  const [revealedIds, setRevealedIds] = useState<ReadonlySet<string>>(new Set());
  const [followsOpen, setFollowsOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTarget, setSheetTarget] = useState<{
    game: ScheduleGameDto;
    section: SheetSection;
  } | null>(null);

  const selectedDate = pickedDate ?? todayIso;
  const isToday = selectedDate === todayIso;

  const {
    follows,
    isLoading: isLoadingFollows,
    isError: hasFollowsError,
  } = useTeamFollows(baseUrl);

  // The league filter runs here rather than as a request parameter: a filtered response lists
  // only that league, which would empty the filter strip and the "Your teams" rail.
  const scheduleQuery = useSportsSchedule(baseUrl, { date: selectedDate, tz });
  const weekQuery = useSportsSchedule(
    baseUrl,
    { from: todayIso, days: FOLLOWED_GAMES_DAYS, tz },
    isToday && follows.length > 0,
  );
  const calendarQuery = useSportsCalendar(baseUrl, {
    from: addDays(todayIso, -CALENDAR_DAYS_BEFORE),
    to: addDays(todayIso, CALENDAR_DAYS_AFTER),
    tz,
  });
  const teamsQuery = useSportsTeams(baseUrl, hasTeamPages && follows.length > 0);
  const catalogue = useMemo(
    () => teamsQuery.data?.leagues.flatMap((entry) => entry.teams) ?? NO_TEAMS,
    [teamsQuery.data],
  );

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

  const dayGames = useMemo(() => {
    const updates = new Map((liveGames ?? []).map((game) => [game.id, game]));
    return (scheduleGames ?? []).map((game) => {
      const live = updates.get(game.id);
      const merged = live ? mergeLiveUpdate(game, live) : game;
      const followed = game.followed || isGameFollowed(game, follows);
      return followed === merged.followed ? merged : { ...merged, followed };
    });
  }, [follows, liveGames, scheduleGames]);

  // On today's board the followed teams' games of the coming days join in.
  const weekGames = isToday ? weekQuery.data?.games : undefined;
  const games = useMemo(() => {
    const dayIds = new Set(dayGames.map((game) => game.id));
    const comingGames = (weekGames ?? [])
      .filter(
        (game) =>
          game.day > todayIso &&
          !dayIds.has(game.id) &&
          (game.followed || isGameFollowed(game, follows)),
      )
      .map((game) => (game.followed ? game : { ...game, followed: true }));
    return [...dayGames, ...comingGames];
  }, [dayGames, follows, todayIso, weekGames]);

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

  const visibleGames = useMemo(
    () =>
      games.filter(
        (game) =>
          league === "all" || (league === "following" ? game.followed : game.league === league),
      ),
    [games, league],
  );
  const sections = useMemo(
    () =>
      isToday
        ? buildHubSections({ games: visibleGames, followedTeams: [], nowMs, today: todayIso })
        : null,
    [isToday, nowMs, todayIso, visibleGames],
  );
  // The league filter does not apply to the followed teams.
  const teamTiles = useMemo(
    () =>
      buildHubSections({
        games,
        followedTeams: follows,
        nowMs,
        today: todayIso,
        teams: catalogue,
      }).yourTeams,
    [catalogue, follows, games, nowMs, todayIso],
  );
  const otherDayGames = useMemo(
    () => (isToday ? [] : [...visibleGames].sort(sportsDayOrder(nowMs))),
    [isToday, nowMs, visibleGames],
  );

  const openGame = useCallback(
    (game: ScheduleGameDto, section: SheetSection = "overview") => {
      setSheetTarget({ game, section });
      setSheetOpen(true);
    },
    [setSheetOpen, setSheetTarget],
  );
  const openOverview = useCallback((game: ScheduleGameDto) => openGame(game), [openGame]);
  const { tuneGame, tuningGameId } = useTuneGame({
    baseUrl,
    tz,
    gatewayRanked: hasTeamChannels,
    onUnavailable: (game) => openGame(game, "channels"),
  });

  const hidesScores = (game: ScheduleGameDto) => hideScores && !revealedIds.has(game.id);
  const handleHideScoresChange = (hide: boolean) => {
    setHideScores(hide);
    setSportsHideScores(hide);
    setRevealedIds(new Set());
  };
  const handleRevealedChange = (game: ScheduleGameDto, isRevealed: boolean) => {
    const next = new Set(revealedIds);
    if (isRevealed) {
      next.add(game.id);
    } else {
      next.delete(game.id);
    }
    setRevealedIds(next);
  };

  const currentSheetGame = sheetTarget
    ? (games.find((game) => game.id === sheetTarget.game.id) ?? sheetTarget.game)
    : null;
  const sheetHidesScores = currentSheetGame ? hidesScores(currentSheetGame) : hideScores;
  const sheetGame =
    currentSheetGame && sheetHidesScores ? withoutSpoilers(currentSheetGame) : currentSheetGame;

  const dateLabel = formatIsoDate(selectedDate, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const calendarDays = Array.from(
    { length: CALENDAR_DAYS_BEFORE + CALENDAR_DAYS_AFTER + 1 },
    (_, index) => {
      const date = addDays(todayIso, index - CALENDAR_DAYS_BEFORE);
      return {
        date,
        label: date === todayIso ? "Today" : formatIsoDate(date, { weekday: "short" }),
        isToday: date === todayIso,
        counts: calendarQuery.data?.days.find((day) => day.date === date),
      };
    },
  );

  const hasSchedule = scheduleQuery.data !== undefined;
  // A retry clears the error while it runs; keep the notice up instead of flashing skeletons.
  const isWaitingForSports =
    !hasSchedule &&
    (notReadyError !== null ||
      isSportsNotReady(scheduleQuery.failureReason) ||
      (scheduleQuery.isPending && scheduleQuery.errorUpdateCount > 0));
  const areScoresDelayed =
    hasSchedule && liveQuery.isError && visibleGames.some((game) => isGameInProgress(game, nowMs));

  const handleRetry = () => {
    void refetchSchedule();
    void refetchCalendar();
  };

  const textOptions: HubTextOptions = { nowMs, tz, today: isToday ? todayIso : undefined };
  const featured = sections?.featured ?? null;
  const isEmpty = sections
    ? !featured && sections.upNext.length + sections.alsoLive.length + sections.today.length === 0
    : otherDayGames.length === 0;

  const renderCards = (cards: ScheduleGameDto[]) => (
    <ul className={GAME_GRID}>
      {cards.map((game) => (
        <li key={game.id} className={GAME_GRID_ITEM}>
          <GameCard
            game={game}
            {...textOptions}
            hideScores={hidesScores(game)}
            onOpen={openOverview}
          />
        </li>
      ))}
    </ul>
  );

  const emptyNotice = (
    <BoardNotice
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
          <BoardButton onClick={() => setLeague("all")}>Show all leagues</BoardButton>
        )
      }
    />
  );

  return (
    <BoardSurface>
      <div className="flex min-w-0 flex-col gap-4">
        <HubToolbar
          leagues={leagues}
          league={league}
          onLeagueChange={setLeague}
          isLoading={scheduleQuery.isLoading}
          followCount={follows.length}
          teamsPath={teamsPath}
          onManageTeams={() => setFollowsOpen(true)}
          hideScores={hideScores}
          onHideScoresChange={handleHideScoresChange}
        />
        <CalendarStrip
          days={calendarDays}
          selectedDate={selectedDate}
          onSelect={(date) => setPickedDate(date === todayIso ? null : date)}
        />

        <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="text-2xl leading-tight font-bold tracking-wide uppercase">
            {isToday ? (
              <>
                Today <span className="text-muted-foreground font-semibold">{dateLabel}</span>
              </>
            ) : (
              dateLabel
            )}
          </h2>
          {!isToday ? (
            <BoardButton onClick={() => setPickedDate(null)}>Back to today</BoardButton>
          ) : null}
          {areScoresDelayed ? (
            <p role="status" className="flex items-center gap-1.5 text-base">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              Live scores are delayed. Reconnecting&hellip;
            </p>
          ) : null}
        </div>

        {isWaitingForSports ? (
          <BoardNotice
            icon={<Loader2 className="animate-spin motion-reduce:animate-none" />}
            title="Sports schedule is loading from the gateway"
            detail="Retrying automatically. The first load after a restart can take a minute."
            action={
              <BoardButton onClick={handleRetry}>
                <RefreshCw aria-hidden="true" />
                Retry now
              </BoardButton>
            }
          />
        ) : scheduleQuery.isError && !hasSchedule ? (
          <BoardNotice
            icon={<AlertTriangle />}
            title="The sports schedule could not be loaded"
            detail={scheduleQuery.error.message}
            action={
              <BoardButton onClick={handleRetry}>
                <RefreshCw aria-hidden="true" />
                Retry
              </BoardButton>
            }
          />
        ) : !hasSchedule ? (
          <HubSkeleton withRail={isToday} />
        ) : sections ? (
          <div className="grid min-w-0 grid-cols-1 gap-6 @4xl/board:grid-cols-[16rem_minmax(0,1fr)] @4xl/board:grid-rows-[auto_1fr]">
            {featured ? (
              <div className="min-w-0 @4xl/board:col-start-2">
                <FeaturedGame
                  featured={featured}
                  baseUrl={baseUrl}
                  teamChannels={hasTeamChannels}
                  textOptions={textOptions}
                  hideScores={hideScores}
                  isRevealed={revealedIds.has(featured.game.id)}
                  onRevealedChange={handleRevealedChange}
                  onOpenGame={openGame}
                />
              </div>
            ) : null}
            <div className="min-w-0 space-y-6 @4xl/board:col-start-1 @4xl/board:row-span-2 @4xl/board:row-start-1">
              <YourTeams
                tiles={teamTiles}
                catalogue={catalogue}
                status={isLoadingFollows ? "loading" : hasFollowsError ? "error" : "ready"}
                isLoadingGames={weekQuery.isLoading}
                teamsPath={teamsPath}
                onManageTeams={() => setFollowsOpen(true)}
                textOptions={textOptions}
                hidesScores={hidesScores}
                onOpenGame={openOverview}
              />
              {sections.upNext.length > 0 ? (
                <UpNext
                  games={sections.upNext}
                  textOptions={textOptions}
                  hidesScores={hidesScores}
                  onOpenGame={openOverview}
                />
              ) : null}
            </div>
            <div
              className={cn(
                "@container/main min-w-0 space-y-6 @4xl/board:col-start-2",
                featured
                  ? "@4xl/board:row-start-2"
                  : "@4xl/board:row-span-2 @4xl/board:row-start-1",
              )}
            >
              {sections.alsoLive.length > 0 ? (
                <AlsoLive
                  games={sections.alsoLive}
                  textOptions={textOptions}
                  hidesScores={hidesScores}
                  onOpenGame={openOverview}
                  onWatch={tuneGame}
                  tuningGameId={tuningGameId}
                />
              ) : null}
              {sections.today.length > 0 ? (
                <BoardSection title="Today">{renderCards(sections.today)}</BoardSection>
              ) : null}
              {isEmpty ? emptyNotice : null}
            </div>
          </div>
        ) : (
          <div className="@container/main min-w-0">
            {isEmpty ? (
              emptyNotice
            ) : (
              <BoardSection title="Games">{renderCards(otherDayGames)}</BoardSection>
            )}
          </div>
        )}
      </div>

      <SportsGameDetailSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        baseUrl={baseUrl}
        tz={tz}
        game={sheetGame}
        nowMs={nowMs}
        hideScores={sheetHidesScores}
        section={sheetTarget?.section}
      />
      <SportsFollowsModal
        open={followsOpen}
        onOpenChange={setFollowsOpen}
        baseUrl={baseUrl}
        tz={tz}
        todayIso={todayIso}
      />
    </BoardSurface>
  );
}

function HubSkeleton({ withRail }: { withRail: boolean }) {
  return (
    <div
      role="status"
      aria-label="Loading games"
      className={cn(
        "grid min-w-0 grid-cols-1 gap-6",
        withRail && "@4xl/board:grid-cols-[16rem_minmax(0,1fr)]",
      )}
    >
      {withRail ? (
        <div className="order-last flex gap-2 overflow-hidden @4xl/board:order-none @4xl/board:flex-col">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-24 w-64 shrink-0 rounded-none @4xl/board:w-full" />
          ))}
        </div>
      ) : null}
      <div className="@container/main min-w-0 space-y-6">
        {withRail ? <Skeleton className="h-48 w-full rounded-none" /> : null}
        <div className={GAME_GRID}>
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-36 rounded-none" />
          ))}
        </div>
      </div>
    </div>
  );
}

export default SportsHubPage;
