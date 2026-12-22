// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ScheduleGameDto, SportsGameChannelDto } from "../../api/types";
import { teamAccent } from "../../components/SportsTeamBadge";
import { accent, isLogoLostOnSlab, takesDarkLogo, textOn } from "../teamColors";
import { channelKind } from "../tuneOrder";

/** Surfaces as hex, for contrast math. They match `--card` and `--secondary` in board.css. */
export const BOARD_CARD = "#151a23";
export const BOARD_RAISED = "#242c3a";

/** Stands in for a team without colors, and marks games that are over. */
export const BOARD_NEUTRAL = "#5b6678";
const NEUTRAL_TAG = "#9aa7b8";

/** What the board needs to draw a team; schedule teams and catalogue teams both fit. */
export interface BoardTeam {
  name: string;
  abbr: string;
  shortName?: string;
  logo?: string;
  logoLarge?: string;
  logoDark?: string;
  color?: string;
  altColor?: string;
}

export interface TeamPaint {
  /** The team's color. */
  slab: string;
  /** What the logo and name sit on: `slab`, or a neutral for a logo that is lost on it. */
  ground: string;
  /** Black or white, whichever reads on `ground`; always at least 4.5:1. */
  onGround: string;
}

export function teamPaint(league: string, team: BoardTeam | null | undefined): TeamPaint {
  let slab = BOARD_NEUTRAL;
  if (team) {
    // Gateways without team colors still get the built-in ones.
    const color = team.color || team.altColor ? team.color : teamAccent(league, team);
    slab = accent(color, team.altColor, BOARD_CARD, BOARD_NEUTRAL);
  }
  const ground = isLogoLostOnSlab(team?.logo) ? BOARD_RAISED : slab;
  return { slab, ground, onGround: textOn(ground) };
}

/** The team's second color, for a band next to its slab, or null when it has only one. */
export function teamBand(team: BoardTeam, paint: TeamPaint): string | null {
  const colors = [team.color, team.altColor].map((color) =>
    accent(color, null, BOARD_CARD, paint.slab).toLowerCase(),
  );
  return colors.find((color) => color !== paint.slab.toLowerCase()) ?? null;
}

const SMALL_LOGO_MAX_PX = 64;
const LARGE_LOGO_PX = 160;
const SIZED_LOGO_PREFIX = "https://a.espncdn.com/combiner/i?";

/**
 * Logo addresses to try in turn: the dark-background one where `ground` is dark enough (it may not
 * exist), then the large one above 64 px, then the plain one.
 */
export function logoSources(team: BoardTeam, sizePx: number, ground: string): string[] {
  const sources = [
    takesDarkLogo(ground) ? team.logoDark : undefined,
    sizePx > SMALL_LOGO_MAX_PX ? team.logoLarge : undefined,
    team.logo,
    team.logoLarge,
  ].filter((url): url is string => Boolean(url && /^https?:\/\//.test(url)));
  return [...new Set(sources)].map((url) =>
    // The gateway asks ESPN for 160 px; a bigger or denser slab needs more.
    sizePx > LARGE_LOGO_PX && url.startsWith(SIZED_LOGO_PREFIX)
      ? url.replace(/([?&][wh]=)\d+/g, (_, name: string) => `${name}320`)
      : url,
  );
}

/** The bar on a channel button. A team channel has its team's color; red stays with what is live. */
export function channelTag(
  channel: Pick<SportsGameChannelDto, "source" | "teamId">,
  game: Pick<ScheduleGameDto, "league" | "away" | "home">,
): string {
  switch (channelKind(channel.source)) {
    case "game":
      return "#ffffff";
    case "team": {
      const team = [game.away, game.home].find(
        (side) => side?.espnId && side.espnId === channel.teamId,
      );
      return team ? teamPaint(game.league, team).slab : NEUTRAL_TAG;
    }
    default:
      return NEUTRAL_TAG;
  }
}
