// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useMemo, useState } from "react";
import { Loader2, Plus, RefreshCw, Search, X } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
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
import { cn } from "@/lib/utils";
import { useSportsSchedule } from "../api/queries";
import type { FollowedTeamDto } from "../api/types";
import { BoardButton, BoardDialogHeader, BoardNote, BoardSection } from "../sports/ui/BoardKit";
import { fitWord } from "../sports/ui/fitWord";
import { FollowButton } from "../sports/ui/FollowButton";
import { TeamLogoSlab } from "../sports/ui/TeamParts";
import { useFollowToggle, useKeptFollows } from "../sports/ui/useFollowToggle";
import {
  buildTeamDirectory,
  findTeamFollow,
  followKey,
  KNOWN_LEAGUES,
  leagueLabel,
  showErrorToast,
  type DirectoryTeam,
} from "./SportsTeamBadge";
import { useReturnFocus } from "./useReturnFocus";

const ALL_LEAGUES = "all";
/** College leagues alone can add hundreds of teams; search narrows the rest. */
const MAX_VISIBLE_TEAMS = 60;
const MAX_TEAM_NAME_LENGTH = 100;

const FIELD =
  "min-h-11 rounded-none text-base data-[size=default]:h-auto md:text-base focus-visible:ring-foreground";
const OPTION = "min-h-11 rounded-none text-base";
const TEAM_GRID = "grid gap-2 @[34rem]/follows:grid-cols-2";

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
        showCloseButton={false}
        className="sports-board flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-w-2xl"
      >
        <BoardDialogHeader>
          <DialogTitle className="text-xl leading-tight font-bold tracking-wide uppercase">
            My teams
          </DialogTitle>
          <DialogDescription className="text-base leading-snug">
            Followed teams stay pinned on the Sports page with their scores and channels.
          </DialogDescription>
        </BoardDialogHeader>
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
  const { follows, isLoading, isError, isPending, isFollowing, followFor, toggle, buttonProps } =
    useFollowToggle(baseUrl);
  const { listed, keep } = useKeptFollows(follows);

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
    toggle(known ? followFor(known.league, known.team) : typed, () => setNewTeamName(""));
  };

  return (
    <div className="overlay-scroll @container/follows min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-4">
      <BoardSection title="Following">
        {isLoading ? (
          <Skeleton className="h-11 w-48 rounded-none" />
        ) : isError ? (
          <p role="alert" className="bg-card px-4 py-4 text-base">
            Your teams could not be loaded. Close this window and try again.
          </p>
        ) : listed.length === 0 ? (
          <BoardNote>You don&rsquo;t follow any teams yet. Pick some below.</BoardNote>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {listed.map((follow) => {
              const name = followName(follow, directory);
              const isFollowed = isFollowing(follow);
              return (
                <li
                  key={followKey(follow)}
                  className="bg-card flex max-w-full flex-col items-stretch text-base leading-tight @max-[16rem]/follows:w-full @[16rem]/follows:flex-row @[16rem]/follows:gap-2 @[16rem]/follows:ps-3"
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5 px-3 py-2 @[16rem]/follows:flex-row @[16rem]/follows:items-center @[16rem]/follows:gap-2 @[16rem]/follows:p-0">
                    <span className="text-muted-foreground shrink-0 text-sm tracking-wide uppercase">
                      {leagueLabel(follow.league)}
                    </span>
                    <span
                      style={fitWord(name)}
                      className={cn(
                        "board-fit min-w-0 font-bold wrap-anywhere capitalize [--fit-max:1rem] [--fit-room:calc(100cqi-1.5rem)] @[16rem]/follows:py-2",
                        !isFollowed && "text-muted-foreground",
                      )}
                    >
                      {name}
                    </span>
                  </div>
                  <BoardButton
                    aria-label={`${isFollowed ? "Unfollow" : "Follow"} ${name}`}
                    aria-busy={isPending(follow)}
                    onClick={() => {
                      keep(follow);
                      toggle(follow);
                    }}
                  >
                    {isPending(follow) ? (
                      <Loader2
                        className="animate-spin motion-reduce:animate-none"
                        aria-hidden="true"
                      />
                    ) : isFollowed ? (
                      <X aria-hidden="true" />
                    ) : (
                      <Plus aria-hidden="true" />
                    )}
                  </BoardButton>
                </li>
              );
            })}
          </ul>
        )}
      </BoardSection>

      <BoardSection title="Teams from upcoming games">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-0 flex-[1_1_12rem]">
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
              className={cn(FIELD, "ps-9")}
            />
          </div>
          <Select value={league} onValueChange={setLeague}>
            <SelectTrigger
              aria-label="Filter teams by league"
              className={cn(FIELD, "max-w-full min-w-[min(100%,10rem)] flex-[0_1_10rem]")}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="sports-board rounded-none">
              <SelectItem value={ALL_LEAGUES} className={OPTION}>
                All leagues
              </SelectItem>
              {directoryLeagues.map((id) => (
                <SelectItem key={id} value={id} className={OPTION}>
                  {leagueLabel(id)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {weekQuery.isLoading ? (
          <div role="status" aria-label="Loading teams" className={TEAM_GRID}>
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-16 rounded-none" />
            ))}
          </div>
        ) : weekQuery.isError && !weekQuery.data ? (
          <>
            <BoardNote>
              The teams of upcoming games could not be loaded. You can still add a team by name.
            </BoardNote>
            <BoardButton onClick={() => void weekQuery.refetch()}>
              <RefreshCw aria-hidden="true" />
              Retry
            </BoardButton>
          </>
        ) : visibleTeams.length === 0 ? (
          <BoardNote>No matching team plays in the next 7 days. Add it by name below.</BoardNote>
        ) : (
          <>
            <ul className={TEAM_GRID}>
              {visibleTeams.map((entry) => (
                <li key={entry.id} className="@container/tile min-w-0">
                  <div className="bg-card flex min-h-16 flex-col items-stretch @[16rem]/tile:flex-row">
                    <TeamLogoSlab league={entry.league} team={entry.team} size={36} />
                    <div className="min-w-0 flex-1 px-3 py-2 leading-tight @[16rem]/tile:self-center @[16rem]/tile:ps-1 @[16rem]/tile:pe-2">
                      <p
                        style={fitWord(entry.team.name)}
                        className="board-fit leading-tight font-bold wrap-anywhere [--fit-max:1.125rem] [--fit-room:calc(100cqi-1.5rem)] @[16rem]/tile:[--fit-room:calc(100cqi-8.5rem)]"
                      >
                        {entry.team.name}
                      </p>
                      <p className="text-muted-foreground text-sm">{leagueLabel(entry.league)}</p>
                    </div>
                    <FollowButton {...buttonProps(entry.league, entry.team)} variant="icon" />
                  </div>
                </li>
              ))}
            </ul>
            {matches.length > visibleTeams.length ? (
              <p className="text-muted-foreground text-base">
                Showing {visibleTeams.length} of {matches.length} teams. Search or pick a league to
                see the rest.
              </p>
            ) : null}
          </>
        )}
      </BoardSection>

      <BoardSection title="Add by team name">
        <form onSubmit={handleAddByName} className="space-y-3">
          <p id="add-team-hint" className="text-muted-foreground text-base leading-snug">
            For a team that isn&rsquo;t playing this week. Use the full name, such as Utah Jazz, or
            the scoreboard abbreviation.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div className="max-w-full min-w-0 flex-[0_1_10rem] space-y-1.5">
              <Label htmlFor="add-team-league" className="text-base">
                League
              </Label>
              <Select value={newTeamLeague} onValueChange={setNewTeamLeague}>
                <SelectTrigger
                  id="add-team-league"
                  className={cn(FIELD, "w-full min-w-[min(100%,10rem)]")}
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="sports-board rounded-none">
                  {KNOWN_LEAGUES.map((known) => (
                    <SelectItem key={known.id} value={known.id} className={OPTION}>
                      {known.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="min-w-0 flex-[1_1_12rem] space-y-1.5">
              <Label htmlFor="add-team-name" className="text-base">
                Team
              </Label>
              <Input
                id="add-team-name"
                value={newTeamName}
                onChange={(event) => setNewTeamName(event.target.value)}
                maxLength={MAX_TEAM_NAME_LENGTH}
                autoComplete="off"
                aria-describedby="add-team-hint"
                className={FIELD}
              />
            </div>
            {/* Not disabled while the field is empty: it empties after a follow, and a disabled
                button loses focus. */}
            <BoardButton
              type="submit"
              disabled={!canEdit}
              aria-disabled={!newTeamName.trim()}
              className="aria-disabled:opacity-60"
            >
              <Plus aria-hidden="true" />
              Follow team
            </BoardButton>
          </div>
        </form>
      </BoardSection>
    </div>
  );
}

export default SportsFollowsModal;
