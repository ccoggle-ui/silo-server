// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useCallback, useMemo, useRef, useState } from "react";
import { AlertTriangle, CalendarDays, Loader2, RefreshCw, Search, Users } from "lucide-react";
import { useSearchParams } from "react-router";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent } from "@/components/ui/tabs";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { cn } from "@/lib/utils";
import { useSportsTeams } from "../api/queries";
import type { SportsTeamDto, SportsTeamsResponse } from "../api/types";
import { SportsFollowsModal } from "../components/SportsFollowsModal";
import { leagueLabel } from "../components/SportsTeamBadge";
import { findCatalogueTeamFollow, localDayOf } from "../sports/hubSections";
import { LeagueTabs } from "../sports/teams/LeagueTabs";
import { OtherTeams } from "../sports/teams/OtherTeams";
import { TeamPagesGate } from "../sports/teams/TeamPagesGate";
import { TEAM_GRID, TeamGridSkeleton, TeamTile } from "../sports/teams/TeamTile";
import { BOARD_FOCUS } from "../sports/ui/boardClasses";
import { BackLink, BoardButton, BoardNotice } from "../sports/ui/BoardKit";
import { LOCAL_TIME_ZONE, useBoardClock } from "../sports/ui/useBoardClock";
import { catalogueSide, useFollowToggle, useKeptFollows } from "../sports/ui/useFollowToggle";
import { isWaitingForSports, useNotReadyRetry } from "../sports/ui/useNotReadyRetry";

interface TeamLeague {
  id: string;
  label: string;
  teams: SportsTeamDto[];
}

function toLeagues(response: SportsTeamsResponse | undefined): TeamLeague[] {
  return (response?.leagues ?? [])
    .filter((league) => league.teams.length > 0)
    .map((league) => ({
      id: league.id,
      label: leagueLabel(league.id, league.name),
      teams: [...league.teams].sort((a, b) => a.name.localeCompare(b.name)),
    }));
}

/** Lower case without accents, so that "montreal" finds "Montréal". */
function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

function filterTeams(teams: readonly SportsTeamDto[], filter: string): readonly SportsTeamDto[] {
  const words = fold(filter).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return teams;
  }
  return teams.filter((team) => {
    const text = fold([team.name, team.shortName, team.location, team.abbr].join(" "));
    return words.every((word) => text.includes(word));
  });
}

export function SportsTeamsPage() {
  useDocumentTitle("Sports teams");
  return (
    <TeamPagesGate>
      {({ baseUrl, scopeKey }) => <TeamBrowser key={scopeKey} baseUrl={baseUrl} />}
    </TeamPagesGate>
  );
}

function TeamBrowser({ baseUrl }: { baseUrl: string | null }) {
  const nowMs = useBoardClock();
  const today = localDayOf(nowMs, LOCAL_TIME_ZONE);
  const teamsQuery = useSportsTeams(baseUrl);
  const follows = useFollowToggle(baseUrl);
  const { listed, keep } = useKeptFollows(follows.follows);
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState("");
  const [followsOpen, setFollowsOpen] = useState(false);
  const filterRef = useRef<HTMLInputElement>(null);

  const { refetch } = teamsQuery;
  const retry = useCallback(() => void refetch(), [refetch]);
  useNotReadyRetry(teamsQuery, retry);

  const leagues = useMemo(() => toLeagues(teamsQuery.data), [teamsQuery.data]);
  const wanted = searchParams.get("league")?.toLowerCase();
  const league = leagues.find((entry) => entry.id.toLowerCase() === wanted) ?? leagues[0];
  const selectLeague = (id: string) =>
    setSearchParams(
      (params) => {
        const next = new URLSearchParams(params);
        next.set("league", id);
        return next;
      },
      { replace: true },
    );

  const otherFollows = useMemo(
    () =>
      leagues.length === 0
        ? []
        : listed.filter(
            (follow) =>
              !leagues.some((entry) =>
                entry.teams.some((team) => findCatalogueTeamFollow([follow], team)),
              ),
          ),
    [leagues, listed],
  );

  const teams = useMemo(() => (league ? filterTeams(league.teams, filter) : []), [filter, league]);
  const otherMatches = useMemo(
    () =>
      teams.length > 0
        ? []
        : leagues
            .map((entry) => ({ ...entry, count: filterTeams(entry.teams, filter).length }))
            .filter((entry) => entry.count > 0),
    [filter, leagues, teams.length],
  );

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <BackLink to="/tv/sports" label="Sports" />
        <h2 className="text-2xl leading-tight font-bold tracking-wide uppercase">Teams</h2>
        <BoardButton onClick={() => setFollowsOpen(true)} className="@2xl/board:ms-auto">
          <CalendarDays aria-hidden="true" />
          Teams from upcoming games
        </BoardButton>
      </div>

      {league ? (
        <Tabs value={league.id} onValueChange={selectLeague} className="min-w-0 gap-4">
          <div className="flex min-w-0 flex-col gap-3 @4xl/board:flex-row @4xl/board:items-center @4xl/board:justify-between @4xl/board:gap-6">
            <LeagueTabs leagues={leagues} selected={league.id} />
            <div className="relative shrink-0 @4xl/board:w-72">
              <Search
                className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2"
                aria-hidden="true"
              />
              <Input
                ref={filterRef}
                type="search"
                value={filter}
                onChange={(event) => setFilter(event.target.value)}
                placeholder="Filter teams"
                aria-label="Filter teams by name"
                autoComplete="off"
                className="focus-visible:ring-foreground min-h-11 rounded-none ps-10 text-base md:text-base"
              />
            </div>
          </div>
          <p role="status" className="sr-only">
            {filter.trim() && teams.length > 0
              ? `${teams.length} ${league.label} ${teams.length === 1 ? "team" : "teams"}`
              : null}
          </p>
          {leagues.map((entry) => (
            <TabsContent key={entry.id} value={entry.id} className={cn("min-w-0", BOARD_FOCUS)}>
              {entry.id !== league.id ? null : teams.length > 0 ? (
                <ul className={TEAM_GRID}>
                  {teams.map((team) => (
                    <li key={team.id} className="min-w-0">
                      <TeamTile
                        team={team}
                        follow={follows.buttonProps(team.league, catalogueSide(team))}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <BoardNotice
                  icon={<Search />}
                  title={`No ${entry.label} team matches "${filter.trim()}"`}
                  detail={
                    otherMatches.length > 0 ? "There are matches in other leagues." : undefined
                  }
                  action={
                    otherMatches.length > 0 ? (
                      <div className="flex flex-wrap justify-center gap-2">
                        {otherMatches.map((other) => (
                          <BoardButton
                            key={other.id}
                            onClick={() => {
                              selectLeague(other.id);
                              // This button goes away with the notice.
                              filterRef.current?.focus();
                            }}
                          >
                            {other.label} ({other.count})
                          </BoardButton>
                        ))}
                      </div>
                    ) : null
                  }
                />
              )}
            </TabsContent>
          ))}
        </Tabs>
      ) : isWaitingForSports(teamsQuery) ? (
        <BoardNotice
          icon={<Loader2 className="animate-spin motion-reduce:animate-none" />}
          title="The team list is loading from the gateway"
          detail="Retrying automatically. The first load after a restart can take a minute."
          action={
            <BoardButton onClick={retry}>
              <RefreshCw aria-hidden="true" />
              Retry now
            </BoardButton>
          }
        />
      ) : teamsQuery.isError ? (
        <BoardNotice
          icon={<AlertTriangle />}
          title="The team list could not be loaded"
          detail={teamsQuery.error.message}
          action={
            <BoardButton onClick={retry}>
              <RefreshCw aria-hidden="true" />
              Retry
            </BoardButton>
          }
        />
      ) : teamsQuery.data ? (
        <BoardNotice
          icon={<Users />}
          title="This server has no team list"
          detail="You can still follow teams from upcoming games."
        />
      ) : (
        <TeamGridSkeleton label="Loading teams" />
      )}

      {otherFollows.length > 0 ? (
        <OtherTeams
          baseUrl={baseUrl}
          tz={LOCAL_TIME_ZONE}
          nowMs={nowMs}
          today={today}
          follows={otherFollows}
          toggles={follows}
          onUnfollow={keep}
        />
      ) : null}

      <SportsFollowsModal
        open={followsOpen}
        onOpenChange={setFollowsOpen}
        baseUrl={baseUrl}
        tz={LOCAL_TIME_ZONE}
        todayIso={today}
      />
    </div>
  );
}

export default SportsTeamsPage;
