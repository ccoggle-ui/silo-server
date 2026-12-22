// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
/* eslint-disable react-refresh/only-export-components -- the badge and the team, league, and follow helpers the Sports Hub surfaces share */
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { GatewayProblemError } from "../api/gatewayClient";
import { useLiveTvFollows, useToggleLiveTvFollow } from "../api/queries";
import type { FollowedTeamDto, ScheduleGameDto, ScheduleTeamDto } from "../api/types";

/** Newer gateways also send team colours (`#rrggbb`) on schedule teams. */
export type SportsTeam = ScheduleTeamDto & { color?: string; altColor?: string };

const NEUTRAL_ACCENT = "#5b6575";

// Fallback accents (ESPN team colours) for gateways that don't send `color`.
const TEAM_COLORS: Record<string, string> = {
  nfl: "ARI:a40227 ATL:a71930 BAL:29126f BUF:00338d CAR:0085ca CHI:e64100 CIN:fb4f14 CLE:472a08 DAL:002a5c DEN:fc4c02 DET:0076b6 GB:204e32 HOU:eb0028 IND:003b75 JAX:007487 KC:e31837 LV:a5acaf LAC:0080c6 LAR:003594 MIA:008e97 MIN:4f2683 NE:002a5c NO:d3bc8d NYG:003c7f NYJ:115740 PHI:06424d PIT:ffb612 SF:aa0000 SEA:002a5c TB:bd1c36 TEN:4495d2 WSH:5a1414",
  nba: "ATL:c8102e BOS:008348 BKN:ffffff CHA:008ca8 CHI:ce1141 CLE:860038 DAL:0064b1 DEN:fec524 DET:1d428a GS:fdb927 HOU:ce0e2d IND:ffd520 LAC:c8102e LAL:552583 MEM:5d76a9 MIA:98002e MIL:00471b MIN:266092 NO:b4975a NY:1d428a OKC:007ac1 ORL:0150b5 PHI:1d428a PHX:29127a POR:e03a3e SAC:5a2d81 SA:c4ced4 TOR:d91244 UTAH:4e008e WSH:e31837",
  wnba: "ATL:e31837 CHI:5091cd DAL:002b5c GS:b38fcf HOU:ce0e2d IND:002d62 LV:a7a8aa LA:552583 MIN:266092 NY:86cebc PHX:3c286e POR:cee5eb SEA:2c5235 TOR:33476d WSH:e03a3e",
  nhl: "ANA:fc4c02 BOS:fdb71a BUF:00468b CGY:dd1a32 CAR:e30426 CHI:e31937 COL:860038 CBJ:002d62 DAL:20864c DET:e30526 EDM:00205b FLA:e51937 LA:a2aaad MIN:124734 MTL:c41230 NSH:fdba31 NJ:e30b2b NYI:00529b NYR:0056ae OTT:dd1a32 PHI:fe5823 PIT:fdb71a SJ:00788a SEA:a3dce4 STL:0070b9 TB:003e7e TOR:003e7e UTAH:7ab2e1 VAN:003e7e VGK:344043 WSH:d71830 WPG:002d62",
  mlb: "ARI:aa182c ATH:003831 ATL:ba0c2f BAL:df4601 BOS:0d2b56 CHC:0e3386 CHW:c4ced4 CIN:c6011f CLE:002b5c COL:33006f DET:ff4713 HOU:002d62 KC:004687 LAA:ba0021 LAD:005a9c MIA:00a3e0 MIL:13294b MIN:e20e32 NYM:002d72 NYY:132448 PHI:e81828 PIT:fdb827 SD:2f241d SF:fd5a1e SEA:005c5c STL:be0a14 TB:092c5c TEX:003278 TOR:134a8e WSH:ab0003",
  mls: "ATL:9d2235 ATX:00b140 MTL:003da6 CLT:0085ca CHI:7ccdef COL:8a2432 CLB:fedd00 DC:d61018 CIN:003087 DAL:c6093b HOU:ff6b00 MIA:f7b5cd LA:00235d LAFC:c7a36f MIN:9bcde4 NSH:ece83a NE:022166 NYC:9fd2ff ORL:60269e PHI:e0d0a6 POR:2c5234 RSL:a32035 RBNY:ba0c2f SD:697a7c SJ:003da6 SEA:2dc84d SKC:a7c6ed STL:ec1458 TOR:aa182c VAN:ffffff",
};

const FALLBACK_ACCENTS = new Map(
  Object.entries(TEAM_COLORS).flatMap(([league, teams]) =>
    teams.split(" ").map((entry): [string, string] => {
      const [abbr, hex] = entry.split(":");
      return [`${league}:${abbr}`, `#${hex}`];
    }),
  ),
);

/** Black and near-black disappear on the dark board, so they are not usable as accents. */
function isVisibleColor(color: string | undefined): color is string {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) {
    return false;
  }
  return [1, 3, 5].some((index) => Number.parseInt(color.slice(index, index + 2), 16) >= 0x38);
}

export function teamAccent(league: string, team: SportsTeam | undefined): string {
  if (!team) {
    return NEUTRAL_ACCENT;
  }
  return (
    [team.color, team.altColor].find(isVisibleColor) ??
    FALLBACK_ACCENTS.get(`${league.toLowerCase()}:${team.abbr.toUpperCase()}`) ??
    NEUTRAL_ACCENT
  );
}

/** The leagues the gateway knows, with the short labels broadcasts use. */
export const KNOWN_LEAGUES: readonly { id: string; label: string }[] = [
  { id: "nfl", label: "NFL" },
  { id: "college-football", label: "NCAAF" },
  { id: "nba", label: "NBA" },
  { id: "wnba", label: "WNBA" },
  { id: "mens-college-basketball", label: "NCAAM" },
  { id: "womens-college-basketball", label: "NCAAW" },
  { id: "nhl", label: "NHL" },
  { id: "mens-college-hockey", label: "NCAA Hockey" },
  { id: "womens-college-hockey", label: "NCAAW Hockey" },
  { id: "mlb", label: "MLB" },
  { id: "mls", label: "MLS" },
  { id: "premier-league", label: "Premier League" },
  { id: "la-liga", label: "La Liga" },
  { id: "bundesliga", label: "Bundesliga" },
  { id: "serie-a", label: "Serie A" },
  { id: "ligue-1", label: "Ligue 1" },
  { id: "champions-league", label: "UCL" },
];

export function leagueLabel(leagueId: string, leagueName?: string): string {
  const known = KNOWN_LEAGUES.find((league) => league.id === leagueId.toLowerCase());
  return known?.label ?? leagueName ?? leagueId.toUpperCase();
}

function foldTeamKey(value: string): string {
  return value.toLowerCase().replace(/[-_.]/g, " ").replace(/\s+/g, " ").trim();
}

/** Finds the follow covering a team: an all-digit key is an ESPN id, anything else a name or abbreviation. */
export function findTeamFollow(
  follows: readonly FollowedTeamDto[],
  league: string,
  team: SportsTeam | undefined,
): FollowedTeamDto | undefined {
  if (!team) {
    return undefined;
  }
  return follows.find((follow) => {
    if (follow.league.toLowerCase() !== league.toLowerCase()) {
      return false;
    }
    if (/^\d+$/.test(follow.teamKey)) {
      return follow.teamKey === team.espnId;
    }
    const key = foldTeamKey(follow.teamKey);
    return key === foldTeamKey(team.name) || key === foldTeamKey(team.abbr);
  });
}

export interface DirectoryTeam {
  id: string;
  league: string;
  team: SportsTeam;
}

/** Unique teams across a schedule window, ordered by league and then name. */
export function buildTeamDirectory(games: readonly ScheduleGameDto[]): DirectoryTeam[] {
  const teams = new Map<string, DirectoryTeam>();
  for (const game of games) {
    for (const team of [game.away, game.home]) {
      if (!team || /^(tbd|tba)$/i.test(team.name.trim())) {
        continue;
      }
      const dedupeKey = `${game.league}:${foldTeamKey(team.name)}`;
      const existing = teams.get(dedupeKey);
      if (!existing) {
        teams.set(dedupeKey, {
          id: `${game.league}:${team.espnId || foldTeamKey(team.name)}`,
          league: game.league,
          team,
        });
        continue;
      }
      const nextScore = (team.espnId ? 2 : 0) + (team.logo ? 1 : 0);
      const prevScore = (existing.team.espnId ? 2 : 0) + (existing.team.logo ? 1 : 0);
      if (nextScore > prevScore) {
        teams.set(dedupeKey, {
          id: `${game.league}:${team.espnId || existing.team.espnId || foldTeamKey(team.name)}`,
          league: game.league,
          team: {
            ...existing.team,
            ...team,
            espnId: team.espnId ?? existing.team.espnId,
            logo: team.logo ?? existing.team.logo,
          },
        });
      }
    }
  }
  const rank = (league: string) => {
    const index = KNOWN_LEAGUES.findIndex((known) => known.id === league);
    return index === -1 ? KNOWN_LEAGUES.length : index;
  };
  return [...teams.values()].sort(
    (a, b) =>
      rank(a.league) - rank(b.league) ||
      a.league.localeCompare(b.league) ||
      a.team.name.localeCompare(b.team.name),
  );
}

export function showErrorToast(message: string): void {
  toast.error(message);
}

const NO_FOLLOWS: FollowedTeamDto[] = [];

export function followKey(follow: FollowedTeamDto): string {
  return `${follow.league}:${follow.teamKey}`;
}

/** The user's followed teams plus a toggle that reports failures, including edits made elsewhere (412). */
export function useTeamFollows(baseUrl: string | null) {
  const followsQuery = useLiveTvFollows(baseUrl);
  const toggleMutation = useToggleLiveTvFollow(baseUrl);
  const follows = followsQuery.data?.follows ?? NO_FOLLOWS;
  const pendingKey =
    toggleMutation.isPending && toggleMutation.variables
      ? followKey(toggleMutation.variables)
      : null;

  const toggleFollow = (follow: FollowedTeamDto, onDone?: () => void) => {
    // One change at a time: each write needs the etag the previous one returned.
    if (toggleMutation.isPending) {
      return;
    }
    toggleMutation.mutate(follow, {
      onSuccess: onDone,
      onError: (error) => {
        const isConflict = error instanceof GatewayProblemError && error.status === 412;
        showErrorToast(
          isConflict
            ? "Your teams were just changed somewhere else. Try again."
            : `Unable to update your teams. ${error.message}`,
        );
      },
    });
  };

  return {
    follows,
    isLoading: followsQuery.isLoading,
    isError: followsQuery.isError,
    pendingKey,
    toggleFollow,
    /** The stored follow for a team, or the one to create. */
    followFor: (league: string, team: SportsTeam): FollowedTeamDto =>
      findTeamFollow(follows, league, team) ?? {
        teamKey: team.espnId || team.name.toLowerCase(),
        league,
      },
  };
}

/** The initials that stand in for a missing logo. */
export function getTeamMonogram(abbr: string | undefined, name: string): string {
  const cleaned = (abbr ?? "").replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
  if (cleaned.length >= 2) {
    return cleaned.slice(0, 4);
  }
  const words = name.split(/\s+/).filter(Boolean);
  const initials = words.map((word) => word[0]).join("");
  const source = initials.length >= 2 ? initials : name.replace(/\s+/g, "");
  return source.toUpperCase().slice(0, 3) || "TBD";
}

const SIZE_CLASSES = {
  sm: "size-7 rounded-md p-0.5 text-[0.5625rem]",
  md: "size-10 rounded-lg p-1 text-xs",
  lg: "size-14 rounded-xl p-1.5 text-sm",
} as const;

export interface SportsTeamBadgeProps {
  name: string;
  abbr?: string;
  logo?: string;
  size?: keyof typeof SIZE_CLASSES;
  className?: string;
}

/** Decorative: always render the team's name or abbreviation next to it. */
export function SportsTeamBadge({
  name,
  abbr,
  logo,
  size = "md",
  className,
}: SportsTeamBadgeProps) {
  const [failedLogo, setFailedLogo] = useState<string | null>(null);
  const showLogo = Boolean(logo) && failedLogo !== logo;

  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden",
        // Team logos are drawn for light backgrounds; dark ones vanish on the board.
        showLogo ? "bg-white/90" : "bg-foreground/15 text-foreground",
        SIZE_CLASSES[size],
        className,
      )}
    >
      {showLogo ? (
        <img
          src={logo}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailedLogo(logo ?? null)}
          className="size-full object-contain"
        />
      ) : (
        <span className="leading-none font-bold tracking-tight select-none">
          {getTeamMonogram(abbr, name)}
        </span>
      )}
    </span>
  );
}

export function hasScore(team: SportsTeam | undefined): boolean {
  return team?.score !== undefined && team.score !== null && team.score !== "";
}

export function TeamScore({
  team,
  hidden,
  className,
}: {
  team: SportsTeam;
  hidden: boolean;
  className?: string;
}) {
  if (hidden) {
    return (
      <span className={cn("text-muted-foreground font-bold", className)}>
        <span aria-hidden="true">••</span>
        <span className="sr-only">Score hidden</span>
      </span>
    );
  }
  return (
    <span className={cn("font-bold tabular-nums", className)}>
      {hasScore(team) ? team.score : "–"}
    </span>
  );
}

export default SportsTeamBadge;
