// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { SportsTeamDto } from "../../api/types";
import { teamBand, teamPaint } from "../ui/boardPaint";
import { fitWord } from "../ui/fitWord";
import { SlantBlock, TeamLogo } from "../ui/TeamParts";

export interface TeamHeaderProps {
  team: SportsTeamDto;
  leagueName: string;
  /** The follow button, at the end of the header or under it. */
  children: ReactNode;
}

/** A team as one big block in its color, with a band in its second color along the slanted edge. */
export function TeamHeader({ team, leagueName, children }: TeamHeaderProps) {
  const paint = teamPaint(team.league, team);
  const band = teamBand(team, paint);
  return (
    <div className="flex flex-col gap-2 @3xl/board:flex-row">
      <h2 className="relative flex min-w-0 flex-1">
        {band ? (
          <span
            aria-hidden="true"
            style={{ backgroundColor: band }}
            className="absolute inset-y-0 end-0 w-[calc(var(--board-slant)+0.625rem)] [clip-path:var(--board-slant-band)]"
          />
        ) : null}
        <span className={cn("flex min-w-0 flex-1", band && "me-(--board-slant)")}>
          <SlantBlock
            paint={paint}
            className="@container/slab min-h-32 flex-col items-start gap-3 py-4 ps-4 pe-8 @max-[17rem]/board:ps-2.5 @max-[17rem]/board:pe-3 @md/board:flex-row @md/board:items-center @md/board:gap-6"
          >
            <TeamLogo team={team} size={96} ground={paint.ground} />
            <span className="min-w-0">
              <span
                style={fitWord(team.name)}
                className="board-fit block leading-[1.05] font-bold tracking-wide wrap-anywhere uppercase [--fit-max:1.875rem] @md/board:[--fit-room:calc(100cqi-7.5rem)] @2xl/board:[--fit-max:3rem]"
              >
                {team.name}
              </span>{" "}
              <span className="mt-1 block text-lg leading-snug tracking-wider uppercase @max-[17rem]/board:text-sm">
                {leagueName}
              </span>
            </span>
          </SlantBlock>
        </span>
      </h2>
      {children}
    </div>
  );
}
