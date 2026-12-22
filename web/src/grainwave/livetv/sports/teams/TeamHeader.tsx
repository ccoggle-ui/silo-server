// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import type { SportsTeamDto } from "../../api/types";
import { teamBand, teamPaint } from "../ui/boardPaint";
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
            className="absolute inset-y-0 end-0 w-6 [clip-path:var(--board-slant-band)]"
          />
        ) : null}
        <span className={cn("flex min-w-0 flex-1", band && "me-3.5")}>
          <SlantBlock
            paint={paint}
            className="min-h-32 flex-col items-start gap-3 py-4 ps-4 pe-8 @md/board:flex-row @md/board:items-center @md/board:gap-6"
          >
            <TeamLogo team={team} size={96} ground={paint.ground} />
            <span className="min-w-0">
              <span className="block text-3xl leading-[1.05] font-bold tracking-wide wrap-anywhere uppercase @2xl/board:text-5xl @2xl/board:leading-[1.05]">
                {team.name}
              </span>{" "}
              <span className="mt-1 block text-lg leading-snug tracking-wider uppercase">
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
