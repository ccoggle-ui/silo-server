// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { ScheduleTeamDto } from "../api/types";
import {
  DEFAULT_SPORTS_LABELS,
  isScoreHidden,
  isWinnerEmphasis,
  shouldShowScore,
  statusLabel,
  visibleRecord,
  visibleScore,
} from "../sports/spoiler";
import { compactName, sportsLeagueCode } from "../sports/sportsNames";

describe("spoiler rules", () => {
  const winner: ScheduleTeamDto = {
    name: "Pittsburgh Penguins",
    abbr: "PIT",
    score: "4",
    record: "20-10-3",
    winner: true,
  };

  it("controls score visibility and hidden flags by state", () => {
    expect(shouldShowScore("in", false)).toBe(true);
    expect(shouldShowScore("post", false)).toBe(true);
    expect(shouldShowScore("delayed", false)).toBe(true);
    expect(shouldShowScore("pre", false)).toBe(false);
    expect(shouldShowScore("in", true)).toBe(false);

    expect(isScoreHidden("in", true)).toBe(true);
    expect(isScoreHidden("post", true)).toBe(true);
    expect(isScoreHidden("pre", true)).toBe(false);
    expect(isScoreHidden("in", false)).toBe(false);
  });

  it("hides scores, records, and winner emphasis when hideScores is true", () => {
    expect(visibleScore(winner, true)).toBeNull();
    expect(visibleScore(winner, false)).toBe("4");
    expect(visibleScore({ ...winner, score: 0 }, false)).toBe("0");
    expect(visibleScore({ ...winner, score: "  " }, false)).toBeNull();

    expect(visibleRecord(winner, true)).toBeNull();
    expect(visibleRecord(winner, false)).toBe("20-10-3");

    expect(isWinnerEmphasis(winner, "post", false)).toBe(true);
    expect(isWinnerEmphasis(winner, "post", true)).toBe(false);
    expect(isWinnerEmphasis(winner, "in", false)).toBe(false);
  });

  it("strips clocks, OT suffixes, and details from statusLabel while scores are hidden", () => {
    const labels = { ...DEFAULT_SPORTS_LABELS, liveHidden: "In progress" };

    expect(statusLabel("in", "4:12 - 3rd", false, null, labels)).toBe("Live - 4:12 - 3rd");
    expect(statusLabel("in", "Live", false, null, labels)).toBe("Live");
    expect(statusLabel("in", "4:12 - 3rd", true, null, labels)).toBe("In progress");

    expect(statusLabel("post", "Final/OT", false, null, labels)).toBe("Final/OT");
    expect(statusLabel("post", "Final/OT", true, null, labels)).toBe("Final");

    expect(statusLabel("delayed", "Rain delay", false, null, labels)).toBe("Rain delay");
    expect(statusLabel("delayed", "Rain delay", true, null, labels)).toBe("Delayed");

    expect(statusLabel("pre", "7:00 PM ET", false, "8:00 PM", labels)).toBe("8:00 PM");
    expect(statusLabel("pre", "7:00 PM ET", true, null, labels)).toBe("TBD");
    expect(statusLabel("pre", "7:00 PM ET", false, null, labels)).toBe("7:00 PM ET");

    expect(statusLabel("postponed", null, true, null, labels)).toBe("Postponed");
    expect(statusLabel("canceled", null, true, null, labels)).toBe("Canceled");
  });
});

describe("sportsNames", () => {
  it("computes compact league codes", () => {
    expect(sportsLeagueCode("college-football", "College Football")).toBe("NCAAF");
    expect(sportsLeagueCode("mens-college-basketball", "Men's College Basketball")).toBe("NCAAM");
    expect(sportsLeagueCode("nhl", "NHL")).toBe("NHL");
    expect(sportsLeagueCode("epl", "English Premier League")).toBe("EPL");
    expect(sportsLeagueCode("premier-league", "English Premier League")).toBe("EPL");
    expect(sportsLeagueCode("formula-1-championship", "Formula 1 Racing")).toBe("F1R");
    expect(sportsLeagueCode("bundesliga", "Bundesliga")).toBe("BUNDES");
  });

  it("returns shortName when present and falls back to full name", () => {
    expect(compactName({ name: "New England Patriots", shortName: "Patriots" })).toBe("Patriots");
    expect(compactName({ name: "New England Patriots", shortName: "  " })).toBe(
      "New England Patriots",
    );
    expect(compactName({ name: "New England Patriots" })).toBe("New England Patriots");
  });
});
