// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useCallback, useMemo, useState } from "react";
import { AlertTriangle, Loader2, RefreshCw, SearchX } from "lucide-react";
import { useParams } from "react-router";
import { Skeleton } from "@/components/ui/skeleton";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { GatewayProblemError } from "../api/gatewayClient";
import { useSportsLive, useSportsTeam } from "../api/queries";
import type { ScheduleGameDto, SportsTeamPageResponse } from "../api/types";
import { SportsGameDetailSheet } from "../components/SportsGameDetailSheet";
import { leagueLabel } from "../components/SportsTeamBadge";
import { prepareSportsWatch } from "../player/sportsWatch";
import { FeaturedGame } from "../sports/hub/FeaturedGame";
import { isGameInProgress, liveAndUpcomingGames, localDayOf } from "../sports/hubSections";
import { TeamHeader } from "../sports/teams/TeamHeader";
import { TeamPagesGate } from "../sports/teams/TeamPagesGate";
import {
  channelStationLabel,
  teamChannelToTuneTarget,
  type SportsTuneTarget,
} from "../sports/tuneOrder";
import { GAME_GRID, GAME_GRID_ITEM } from "../sports/ui/boardClasses";
import { BackLink, BoardButton, BoardNote, BoardNotice, BoardSection } from "../sports/ui/BoardKit";
import { teamPaint } from "../sports/ui/boardPaint";
import { ChannelSection, type ChannelItem } from "../sports/ui/ChannelSection";
import { FollowButton } from "../sports/ui/FollowButton";
import { GameCard } from "../sports/ui/GameCard";
import { LOCAL_TIME_ZONE, useBoardClock } from "../sports/ui/useBoardClock";
import { catalogueSide, useFollowToggle } from "../sports/ui/useFollowToggle";
import { useHiddenScores } from "../sports/ui/useHiddenScores";
import { isWaitingForSports, useNotReadyRetry } from "../sports/ui/useNotReadyRetry";
import { isLiveFeedCurrent, mergeLiveUpdate } from "./sportsLiveMerge";

const NO_GAMES: ScheduleGameDto[] = [];

interface TeamPageProps {
  baseUrl: string | null;
  hasTeamChannels: boolean;
  league: string;
  teamId: string;
}

export function SportsTeamPage() {
  const { league = "", teamId = "" } = useParams();
  return (
    <TeamPagesGate>
      {({ baseUrl, hasTeamChannels, scopeKey }) => (
        // A new profile, gateway, or team starts over: closed details, folded channels, hidden scores.
        <TeamPage
          key={`${scopeKey}|${league}/${teamId}`}
          baseUrl={baseUrl}
          hasTeamChannels={hasTeamChannels}
          league={league}
          teamId={teamId}
        />
      )}
    </TeamPagesGate>
  );
}

function isNotFound(error: unknown): boolean {
  return error instanceof GatewayProblemError && error.status === 404;
}

function TeamPage({ baseUrl, hasTeamChannels, league, teamId }: TeamPageProps) {
  const teamQuery = useSportsTeam(baseUrl, league, teamId, LOCAL_TIME_ZONE);
  const page = teamQuery.data;
  useDocumentTitle(page?.team.name ?? "Team");

  const { refetch } = teamQuery;
  const retry = useCallback(() => void refetch(), [refetch]);
  useNotReadyRetry(teamQuery, retry);
  const teamsPath = `/tv/sports/teams?league=${encodeURIComponent(league)}`;

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div>
        <BackLink to={teamsPath} label="Teams" />
      </div>
      {page ? (
        <TeamContent
          baseUrl={baseUrl}
          hasTeamChannels={hasTeamChannels}
          page={page}
          updatedAt={teamQuery.dataUpdatedAt}
        />
      ) : isNotFound(teamQuery.error) || isNotFound(teamQuery.failureReason) ? (
        <BoardNotice
          icon={<SearchX />}
          title="Team not found"
          detail="This team is not in the server's team list."
          action={<BoardButton to={teamsPath}>All teams</BoardButton>}
        />
      ) : isWaitingForSports(teamQuery) ? (
        <BoardNotice
          icon={<Loader2 className="animate-spin motion-reduce:animate-none" />}
          title="This team is loading from the gateway"
          detail="Retrying automatically. The first load after a restart can take a minute."
          action={
            <BoardButton onClick={retry}>
              <RefreshCw aria-hidden="true" />
              Retry now
            </BoardButton>
          }
        />
      ) : teamQuery.isError ? (
        <BoardNotice
          icon={<AlertTriangle />}
          title="This team could not be loaded"
          detail={teamQuery.error.message}
          action={
            <BoardButton onClick={retry}>
              <RefreshCw aria-hidden="true" />
              Retry
            </BoardButton>
          }
        />
      ) : (
        <div role="status" aria-label="Loading team" className="space-y-6">
          <Skeleton className="h-32 rounded-none" />
          <Skeleton className="h-48 rounded-none" />
        </div>
      )}
    </div>
  );
}

function TeamContent({
  baseUrl,
  hasTeamChannels,
  page,
  updatedAt,
}: Pick<TeamPageProps, "baseUrl" | "hasTeamChannels"> & {
  page: SportsTeamPageResponse;
  updatedAt: number;
}) {
  const { team, channels } = page;
  const tz = LOCAL_TIME_ZONE;
  const nowMs = useBoardClock();
  const today = localDayOf(nowMs, tz);
  const follows = useFollowToggle(baseUrl);
  const scores = useHiddenScores();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetTarget, setSheetTarget] = useState<{
    game: ScheduleGameDto;
    section: "overview" | "channels";
  } | null>(null);

  // The team page is read once a minute; the live feed keeps the clock and score closer.
  const pageGames = page.games ?? NO_GAMES;
  const hasLiveGame = pageGames.some((game) => isGameInProgress(game, nowMs));
  const liveQuery = useSportsLive(baseUrl, tz, hasLiveGame);
  const liveGames =
    // The page has no timestamp of its own, so this compares when both were fetched.
    hasLiveGame && isLiveFeedCurrent(liveQuery, { data: { now: "" }, dataUpdatedAt: updatedAt })
      ? liveQuery.data?.games
      : undefined;
  const games = useMemo(() => {
    const updates = new Map((liveGames ?? []).map((game) => [game.id, game]));
    return pageGames.map((game) => {
      const live = updates.get(game.id);
      return live ? mergeLiveUpdate(game, live) : game;
    });
  }, [liveGames, pageGames]);
  const nextGames = useMemo(() => liveAndUpcomingGames(games, nowMs), [games, nowMs]);
  const liveGame = nextGames.find((game) => isGameInProgress(game, nowMs));
  const upcomingGames = nextGames.filter((game) => game !== liveGame);

  const uniqueChannels = useMemo(() => {
    const seen = new Set<string>();
    return channels.filter((channel) => {
      if (seen.has(channel.id)) {
        return false;
      }
      seen.add(channel.id);
      return true;
    });
  }, [channels]);

  const { watchList, streamIdByChannelId } = useMemo(() => {
    const targets: SportsTuneTarget[] = [];
    const streamIds = new Map<string, number>();
    for (const channel of uniqueChannels) {
      const target = teamChannelToTuneTarget(channel);
      if (target) {
        targets.push(target);
        streamIds.set(target.channelId, target.streamId);
      }
    }
    return {
      watchList: prepareSportsWatch(team.name, targets),
      streamIdByChannelId: streamIds,
    };
  }, [team.name, uniqueChannels]);

  const tag = teamPaint(team.league, team).slab;
  const channelItems = useMemo(
    () =>
      uniqueChannels.map(
        (channel): ChannelItem => ({
          channelId: channel.id,
          streamId: streamIdByChannelId.get(channel.id) ?? null,
          watchList,
          kind: "team",
          showKind: false,
          name: channel.name.trim() || channel.label?.trim() || "Team channel",
          number: channel.num,
          station: channel.name.trim() ? channelStationLabel(channel) : null,
          tag,
        }),
      ),
    [streamIdByChannelId, tag, uniqueChannels, watchList],
  );

  const openGame = useCallback(
    (game: ScheduleGameDto, section: "overview" | "channels" = "overview") => {
      setSheetTarget({ game, section });
      setSheetOpen(true);
    },
    [],
  );
  const openOverview = useCallback((game: ScheduleGameDto) => openGame(game), [openGame]);
  const sheetGame = sheetTarget
    ? (games.find((game) => game.id === sheetTarget.game.id) ?? sheetTarget.game)
    : null;
  const textOptions = { nowMs, tz, today };

  return (
    <>
      <TeamHeader team={team} leagueName={leagueLabel(team.league)}>
        <FollowButton
          {...follows.buttonProps(team.league, catalogueSide(team))}
          className="@3xl/board:min-w-48"
        />
      </TeamHeader>

      {liveGame ? (
        <FeaturedGame
          featured={{ game: liveGame, reason: "live" }}
          baseUrl={baseUrl}
          teamChannels={hasTeamChannels}
          textOptions={textOptions}
          hideScores={scores.hideScores}
          isRevealed={scores.isRevealed(liveGame)}
          onRevealedChange={scores.changeRevealed}
          onOpenGame={openGame}
        />
      ) : null}

      <div className="mt-2 grid min-w-0 grid-cols-1 items-start gap-6 @4xl/board:grid-cols-[minmax(20rem,1fr)_minmax(0,2fr)]">
        {channelItems.length > 0 ? (
          <ChannelSection title="Channels" channels={channelItems} />
        ) : (
          <BoardSection title="Channels">
            <BoardNote>No team channel on this server</BoardNote>
          </BoardSection>
        )}
        <BoardSection title="Upcoming games" className="@container/main">
          {upcomingGames.length > 0 ? (
            <ul className={GAME_GRID}>
              {upcomingGames.map((game) => (
                <li key={game.id} className={GAME_GRID_ITEM}>
                  <GameCard
                    game={game}
                    {...textOptions}
                    hideScores={scores.hidesScores(game)}
                    onOpen={openOverview}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <BoardNote>No upcoming games on the schedule</BoardNote>
          )}
        </BoardSection>
      </div>

      <SportsGameDetailSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        baseUrl={baseUrl}
        tz={tz}
        game={sheetGame}
        nowMs={nowMs}
        hideScores={scores.hideScores}
        isRevealed={sheetGame ? scores.isRevealed(sheetGame) : false}
        onRevealedChange={scores.changeRevealed}
        section={sheetTarget?.section}
      />
    </>
  );
}

export default SportsTeamPage;
