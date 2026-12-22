// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScheduleTeamDto } from "../api/types";

const LEAGUE_CODES: Record<string, string> = {
  "college-football": "NCAAF",
  "mens-college-basketball": "NCAAM",
  "womens-college-basketball": "NCAAW",
  ligaportugal: "LIGA PT",
  coupedefrance: "COUPE FR",
};

/** A league as a few letters: its own short name, else its id, else its initials ("EPL"). */
export function sportsLeagueCode(league: string, leagueName = ""): string {
  const id = league.trim();
  const name = leagueName.trim();
  const known = LEAGUE_CODES[id.toLowerCase()];
  if (known) {
    return known;
  }
  if (name.length >= 1 && name.length <= 7) {
    return name.toUpperCase();
  }
  if (id.length >= 1 && id.length <= 5 && /^[\p{L}\p{N}]+$/u.test(id)) {
    return id.toUpperCase();
  }
  const words = (name || id).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 0);
  const code =
    words.length >= 2
      ? words
          .slice(0, 5)
          .map((word) => (/^\p{Nd}+$/u.test(word) ? word : (Array.from(word)[0] ?? "")))
          .join("")
      : (words[0] ?? "").slice(0, 6);
  return code.toUpperCase();
}

/** "Patriots" rather than "New England Patriots"; falls back to the full name. */
export function compactName(team: Pick<ScheduleTeamDto, "name" | "shortName">): string {
  const short = team.shortName?.trim();
  return short ? short : team.name.trim();
}
