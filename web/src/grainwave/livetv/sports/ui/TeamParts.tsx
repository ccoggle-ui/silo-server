// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState, type ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { Link } from "react-router";
import { cn } from "@/lib/utils";
import { getTeamMonogram } from "../../components/SportsTeamBadge";
import { BOARD_CARD, logoSources, teamPaint, type BoardTeam, type TeamPaint } from "./boardPaint";
import { fitWord } from "./fitWord";
import { teamCode, teamShortName } from "./gameText";

/** Addresses that failed where a later one loaded, so lists do not ask for them again. */
const missingLogos = new Set<string>();

export interface TeamLogoProps {
  team: BoardTeam;
  /** Edge in px at the default text size. It grows with the text, on a phone only by about a third. */
  size: number;
  /** The color behind it (`#rrggbb`), which decides whether the dark-background logo is used. */
  ground?: string;
  className?: string;
}

/** A bare logo, or the team's initials. Decorative: always put the team's name next to it. */
export function TeamLogo({ team, size, ground = BOARD_CARD, className }: TeamLogoProps) {
  const [failed, setFailed] = useState<readonly string[]>([]);
  const pixelRatio = window.devicePixelRatio || 1;
  const source = logoSources(team, size * pixelRatio, ground).find(
    (url) => !failed.includes(url) && !missingLogos.has(url),
  );
  const edge = `min(${size / 16}rem, ${size * 0.36}vw)`;
  const box = { width: edge, height: edge };

  if (source) {
    return (
      <img
        key={source}
        src={source}
        alt=""
        loading="lazy"
        decoding="async"
        style={box}
        onLoad={() => failed.forEach((url) => missingLogos.add(url))}
        onError={() => setFailed((urls) => [...urls, source])}
        className={cn("shrink-0 object-contain", className)}
      />
    );
  }
  const initials = getTeamMonogram(team.abbr, team.name);
  // Sized from the box: the initials have to stay inside it.
  const fontSize = `calc(${edge} * ${Math.min(0.5, 1.5 / initials.length)})`;
  return (
    <span
      aria-hidden="true"
      style={{ ...box, fontSize }}
      className={cn(
        "flex shrink-0 items-center justify-center overflow-hidden bg-[#3a465a] leading-none font-bold text-white select-none",
        className,
      )}
    >
      {initials}
    </span>
  );
}

/** Which edge leans. "scoreboard-home" leans at the end when stacked, at the start side by side. */
export type Slant = "end" | "start" | "scoreboard-home";

const SLANT_CLASSES: Record<Slant, { clip: string; ground: string }> = {
  end: { clip: "[clip-path:var(--board-slant-end)]", ground: "start-0 end-1.5" },
  start: { clip: "[clip-path:var(--board-slant-start)]", ground: "start-1.5 end-0" },
  "scoreboard-home": {
    clip: "[clip-path:var(--board-slant-end)] @[40rem]/score:[clip-path:var(--board-slant-start)]",
    ground: "start-0 end-1.5 @[40rem]/score:start-1.5 @[40rem]/score:end-0",
  },
};

export interface SlantBlockProps {
  paint: TeamPaint;
  slant?: Slant;
  /** Classes of the content box, which is a flex row. */
  className?: string;
  children: ReactNode;
}

/**
 * A slanted block in a team's color. A logo that is lost on that color gets a neutral ground, and
 * the color stays along the leaning edge. Text inside inherits a readable color.
 */
export function SlantBlock({ paint, slant = "end", className, children }: SlantBlockProps) {
  const { clip, ground } = SLANT_CLASSES[slant];
  return (
    <span
      style={{ backgroundColor: paint.slab, color: paint.onGround }}
      className={cn("relative flex min-w-0 flex-1", clip)}
    >
      {paint.ground !== paint.slab ? (
        <span
          aria-hidden="true"
          style={{ backgroundColor: paint.ground }}
          className={cn("absolute inset-y-0", clip, ground)}
        />
      ) : null}
      <span className={cn("relative flex min-w-0 flex-1 items-center", className)}>{children}</span>
    </span>
  );
}

export interface TeamLogoSlabProps {
  league: string;
  team: BoardTeam;
  size?: number;
}

/** The slanted logo block at the start of a team tile. Its parent is a flex row. */
export function TeamLogoSlab({ league, team, size = 52 }: TeamLogoSlabProps) {
  const paint = teamPaint(league, team);
  return (
    <span className="flex shrink-0">
      <SlantBlock paint={paint} className="justify-center py-2 ps-3 pe-6">
        <TeamLogo team={team} size={size} ground={paint.ground} />
      </SlantBlock>
    </span>
  );
}

export interface TeamSlabProps {
  league: string;
  team: BoardTeam;
  /** A small line under the name, such as the record. */
  detail?: string | null;
  slant?: Slant;
  logoSize?: number;
  /** Makes the block a link to this route. Not inside a button. */
  to?: string | null;
  onFollowLink?: () => void;
}

/** A team as a solid slanted block: logo, short name, and an optional detail line. */
export function TeamSlab({
  league,
  team,
  detail,
  slant = "end",
  logoSize = 56,
  to,
  onFollowLink,
}: TeamSlabProps) {
  const paint = teamPaint(league, team);
  return (
    <SlantBlock
      paint={paint}
      slant={slant}
      className={cn(
        "@container/slab gap-3 py-2.5 ps-3 pe-7 @max-[18rem]/score:flex-col @max-[18rem]/score:items-start @max-[18rem]/score:gap-1.5 @max-[18rem]/score:ps-2 @max-[18rem]/score:pe-3",
        slant === "start" && "flex-row-reverse ps-7 pe-3 text-end",
        // Side by side but tight, the logo goes above the name so that the name keeps its width.
        slant !== "start" &&
          "@[40rem]/score:flex-col @[40rem]/score:items-start @[40rem]/score:justify-center @[40rem]/score:gap-2 @[40rem]/score:py-4 @[54rem]/score:flex-row @[54rem]/score:items-center @[54rem]/score:justify-start @[54rem]/score:gap-4",
        slant === "scoreboard-home" &&
          "@[40rem]/score:items-end @[40rem]/score:ps-7 @[40rem]/score:pe-3 @[40rem]/score:text-end @[54rem]/score:flex-row-reverse",
      )}
    >
      <TeamLogo team={team} size={logoSize} ground={paint.ground} />
      <span className="min-w-0">
        <span
          style={fitWord(teamShortName(team), to ? 1.25 : 0)}
          className={cn(
            "board-fit block leading-[1.1] font-bold tracking-wide wrap-anywhere uppercase",
            // The room for the name: all of the block, or what the logo next to it leaves.
            "[--fit-max:1.5rem] [--fit-room:calc(100cqi-4.25rem)] @max-[18rem]/score:[--fit-room:100cqi]",
            "@[40rem]/score:[--fit-max:1.25rem] @[40rem]/score:[--fit-room:100cqi] @[54rem]/score:[--fit-max:1.75rem] @[54rem]/score:[--fit-room:calc(100cqi-4.5rem)]",
          )}
        >
          {to ? (
            <Link
              to={to}
              onClick={onFollowLink}
              // The link covers the whole block; the outline has the color of the text on it.
              className="block outline-current after:absolute after:inset-0 hover:underline focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-solid"
            >
              {teamShortName(team)}
              <ChevronRight
                className="ms-1 inline size-[min(1.25rem,1em)] align-[-0.1em] rtl:rotate-180"
                aria-hidden="true"
              />
            </Link>
          ) : (
            teamShortName(team)
          )}
        </span>
        {detail ? <span className="block text-base leading-snug">{detail}</span> : null}
      </span>
    </SlantBlock>
  );
}

export interface TeamUnderlineProps {
  league: string;
  team: BoardTeam;
  className?: string;
}

/** The team's color as a bar along the bottom of its parent, which has to be `relative`. */
export function TeamUnderline({ league, team, className }: TeamUnderlineProps) {
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: teamPaint(league, team).slab }}
      className={cn("absolute inset-x-0 bottom-0 h-1", className)}
    />
  );
}

export interface ScoreProps {
  /** Null renders nothing, which is also what a hidden score is; see `shownScore`. */
  value: string | null;
  behind?: boolean;
  className?: string;
}

export function Score({ value, behind = false, className }: ScoreProps) {
  if (value === null) {
    return null;
  }
  return (
    <span
      className={cn(
        "shrink-0 leading-none font-bold tabular-nums",
        behind ? "text-muted-foreground" : "text-foreground",
        className,
      )}
    >
      {value}
    </span>
  );
}

export interface TeamStripProps {
  league: string;
  team: BoardTeam;
  score?: string | null;
  behind?: boolean;
  underline?: boolean;
  /**
   * "code" swaps the name for the abbreviation while the `@container/card` around it is narrow.
   * "short" moves the name to a line of its own while the `@container/main` around it is narrow.
   */
  names?: "short" | "code";
  logoSize?: number;
  className?: string;
}

/** A team on one line: logo, name, score at the end, and its color as an underline. */
export function TeamStrip({
  league,
  team,
  score = null,
  behind = false,
  underline = true,
  names = "short",
  logoSize = 32,
  className,
}: TeamStripProps) {
  return (
    <span
      className={cn(
        "relative flex min-w-0 items-center gap-2.5 py-1.5",
        underline && "pb-2.5",
        names === "short" && "@max-[15rem]/main:flex-wrap @max-[15rem]/main:gap-y-1",
        className,
      )}
    >
      <TeamLogo team={team} size={logoSize} />
      <span
        className={cn(
          "min-w-0 flex-1 text-lg leading-tight font-bold tracking-wide wrap-anywhere uppercase",
          names === "short" && "@max-[15rem]/main:order-last @max-[15rem]/main:basis-full",
          behind && "text-muted-foreground",
        )}
      >
        {names === "code" ? (
          <>
            <span className="@[13rem]/card:hidden">{teamCode(team)}</span>
            <span className="hidden @[13rem]/card:inline">{teamShortName(team)}</span>
          </>
        ) : (
          teamShortName(team)
        )}
      </span>
      <Score value={score} behind={behind} className="ms-auto text-2xl leading-none" />
      {underline ? <TeamUnderline league={league} team={team} /> : null}
    </span>
  );
}
