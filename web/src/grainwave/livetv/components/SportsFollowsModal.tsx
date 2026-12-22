// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useMemo, useState } from "react";
import { Check, Loader2, Plus, RefreshCw, Search, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useSportsSchedule } from "../api/queries";
import type { FollowedTeamDto } from "../api/types";
import {
  buildTeamDirectory,
  findTeamFollow,
  followKey,
  KNOWN_LEAGUES,
  leagueLabel,
  showErrorToast,
  SportsTeamBadge,
  useTeamFollows,
  type DirectoryTeam,
} from "./SportsTeamBadge";
import { useReturnFocus } from "./useReturnFocus";

const ALL_LEAGUES = "all";
/** College leagues alone can add hundreds of teams; search narrows the rest. */
const MAX_VISIBLE_TEAMS = 60;
const MAX_TEAM_NAME_LENGTH = 100;

export interface SportsFollowsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  baseUrl: string | null;
  tz: string;
  /** Today in `tz` (`yyyy-MM-dd`), the start of the 7-day team directory. */
  todayIso: string;
}

/** Readable name for a stored follow, from this week's teams when one matches. */
function followName(follow: FollowedTeamDto, directory: readonly DirectoryTeam[]): string {
  const match = directory.find((entry) => findTeamFollow([follow], entry.league, entry.team));
  if (match) {
    return match.team.name;
  }
  return /^\d+$/.test(follow.teamKey) ? `Team ${follow.teamKey}` : follow.teamKey;
}

export function SportsFollowsModal({
  open,
  onOpenChange,
  baseUrl,
  tz,
  todayIso,
}: SportsFollowsModalProps) {
  const returnFocus = useReturnFocus();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        {...returnFocus}
        className="flex max-h-[calc(100dvh-4rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        <DialogHeader className="border-border/70 border-b px-5 py-4 text-start max-sm:*:data-[slot=dialog-title]:ps-0">
          <DialogTitle>My teams</DialogTitle>
          <DialogDescription>
            Followed teams stay pinned on the Sports page with their scores and channels.
          </DialogDescription>
        </DialogHeader>
        <FollowsBody baseUrl={baseUrl} tz={tz} todayIso={todayIso} />
      </DialogContent>
    </Dialog>
  );
}

function FollowsBody({
  baseUrl,
  tz,
  todayIso,
}: Pick<SportsFollowsModalProps, "baseUrl" | "tz" | "todayIso">) {
  const weekQuery = useSportsSchedule(baseUrl, { from: todayIso, days: 7, tz });
  const { follows, isLoading, isError, pendingKey, followFor, toggleFollow } =
    useTeamFollows(baseUrl);

  const [search, setSearch] = useState("");
  const [league, setLeague] = useState(ALL_LEAGUES);
  const [newTeamName, setNewTeamName] = useState("");
  const [newTeamLeague, setNewTeamLeague] = useState(KNOWN_LEAGUES[0]?.id ?? "nfl");

  const directory = useMemo(
    () => buildTeamDirectory(weekQuery.data?.games ?? []),
    [weekQuery.data],
  );
  const directoryLeagues = useMemo(
    () => [...new Set(directory.map((entry) => entry.league))],
    [directory],
  );
  const matches = useMemo(() => {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    return directory.filter((entry) => {
      if (league !== ALL_LEAGUES && entry.league !== league) {
        return false;
      }
      const text =
        `${entry.team.name} ${entry.team.abbr} ${leagueLabel(entry.league)}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
  }, [directory, league, search]);
  const visibleTeams = matches.slice(0, MAX_VISIBLE_TEAMS);
  const canEdit = !isLoading && !isError;

  const handleAddByName = (event: React.FormEvent) => {
    event.preventDefault();
    const name = newTeamName.trim();
    if (!name || !canEdit) {
      return;
    }
    // Prefer this week's team, so the follow is stored with its ESPN id.
    const typed: FollowedTeamDto = { teamKey: name.toLowerCase(), league: newTeamLeague };
    const known = directory.find((entry) => findTeamFollow([typed], entry.league, entry.team));
    const alreadyFollowed = known
      ? findTeamFollow(follows, known.league, known.team)
      : follows.find((follow) => followKey(follow) === followKey(typed));
    if (alreadyFollowed) {
      showErrorToast(`You already follow ${known?.team.name ?? name}.`);
      return;
    }
    toggleFollow(known ? followFor(known.league, known.team) : typed, () => setNewTeamName(""));
  };

  return (
    <div className="overlay-scroll min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-5 py-5">
      <section aria-labelledby="followed-teams-heading" className="space-y-2.5">
        <h3 id="followed-teams-heading" className="text-sm font-semibold">
          Following
        </h3>
        {isLoading ? (
          <Skeleton className="h-9 w-48 rounded-lg" />
        ) : isError ? (
          <p role="alert" className="text-destructive-label text-sm">
            Your teams could not be loaded. Close this window and try again.
          </p>
        ) : follows.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            You don&rsquo;t follow any teams yet. Pick some below.
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {follows.map((follow) => {
              const name = followName(follow, directory);
              return (
                <li
                  key={followKey(follow)}
                  className="bg-card flex max-w-full items-center gap-2 rounded-lg ps-3 text-sm"
                >
                  <span className="text-muted-foreground shrink-0 text-xs font-bold tracking-wide uppercase">
                    {leagueLabel(follow.league)}
                  </span>
                  <span className="text-foreground truncate font-medium capitalize">{name}</span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Unfollow ${name}`}
                    onClick={() => toggleFollow(follow)}
                    className="text-muted-foreground"
                  >
                    {pendingKey === followKey(follow) ? (
                      <Loader2 className="animate-spin" aria-hidden="true" />
                    ) : (
                      <X aria-hidden="true" />
                    )}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="find-teams-heading" className="space-y-3">
        <h3 id="find-teams-heading" className="text-sm font-semibold">
          Teams playing this week
        </h3>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="text-muted-foreground pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search teams"
              aria-label="Search teams"
              className="ps-9"
            />
          </div>
          <Select value={league} onValueChange={setLeague}>
            <SelectTrigger aria-label="Filter teams by league" className="w-32 shrink-0 sm:w-40">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL_LEAGUES}>All leagues</SelectItem>
              {directoryLeagues.map((id) => (
                <SelectItem key={id} value={id}>
                  {leagueLabel(id)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {weekQuery.isLoading ? (
          <div aria-busy="true" aria-label="Loading teams" className="grid gap-2 sm:grid-cols-2">
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-14 rounded-lg" />
            ))}
          </div>
        ) : weekQuery.isError && !weekQuery.data ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-muted-foreground text-sm">
              This week&rsquo;s teams could not be loaded. You can still add a team by name.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void weekQuery.refetch()}
            >
              <RefreshCw aria-hidden="true" />
              Retry
            </Button>
          </div>
        ) : visibleTeams.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No matching team plays in the next 7 days. Add it by name below.
          </p>
        ) : (
          <>
            <ul className="grid gap-2 sm:grid-cols-2">
              {visibleTeams.map((entry) => {
                const follow = followFor(entry.league, entry.team);
                const isFollowed = Boolean(findTeamFollow(follows, entry.league, entry.team));
                return (
                  <li
                    key={entry.id}
                    className="bg-card flex min-w-0 items-center gap-3 rounded-lg px-3 py-2"
                  >
                    <SportsTeamBadge
                      name={entry.team.name}
                      abbr={entry.team.abbr}
                      logo={entry.team.logo}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-foreground truncate text-sm font-medium">
                        {entry.team.name}
                      </p>
                      <p className="text-muted-foreground text-xs">{leagueLabel(entry.league)}</p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={isFollowed ? "secondary" : "outline"}
                      aria-pressed={isFollowed}
                      aria-label={`${isFollowed ? "Following" : "Follow"} ${entry.team.name}`}
                      disabled={!canEdit}
                      onClick={() => toggleFollow(follow)}
                    >
                      {pendingKey === followKey(follow) ? (
                        <Loader2 className="animate-spin" aria-hidden="true" />
                      ) : isFollowed ? (
                        <Check aria-hidden="true" />
                      ) : (
                        <Plus aria-hidden="true" />
                      )}
                      {isFollowed ? "Following" : "Follow"}
                    </Button>
                  </li>
                );
              })}
            </ul>
            {matches.length > visibleTeams.length ? (
              <p className="text-muted-foreground text-xs">
                Showing {visibleTeams.length} of {matches.length} teams. Search or pick a league to
                see the rest.
              </p>
            ) : null}
          </>
        )}
      </section>

      <form onSubmit={handleAddByName} className="space-y-3">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">Add by team name</h3>
          <p id="add-team-hint" className="text-muted-foreground text-xs">
            For a team that isn&rsquo;t playing this week. Use the full name, such as Utah Jazz, or
            the scoreboard abbreviation.
          </p>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <div className="space-y-1.5">
            <Label htmlFor="add-team-league">League</Label>
            <Select value={newTeamLeague} onValueChange={setNewTeamLeague}>
              <SelectTrigger id="add-team-league" className="w-full sm:w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {KNOWN_LEAGUES.map((known) => (
                  <SelectItem key={known.id} value={known.id}>
                    {known.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0 flex-1 space-y-1.5">
            <Label htmlFor="add-team-name">Team</Label>
            <Input
              id="add-team-name"
              value={newTeamName}
              onChange={(event) => setNewTeamName(event.target.value)}
              maxLength={MAX_TEAM_NAME_LENGTH}
              autoComplete="off"
              aria-describedby="add-team-hint"
            />
          </div>
          <Button type="submit" variant="secondary" disabled={!newTeamName.trim() || !canEdit}>
            <Plus aria-hidden="true" />
            Follow team
          </Button>
        </div>
      </form>
    </div>
  );
}

export default SportsFollowsModal;
