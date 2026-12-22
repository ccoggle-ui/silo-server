// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { Tv } from "lucide-react";
import { Link } from "react-router";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { SportsTeamDto } from "../../api/types";
import { sportsTeamPath } from "../hub/followedTeams";
import { BOARD_FOCUS_INSET } from "../ui/boardClasses";
import type { BoardTeam } from "../ui/boardPaint";
import { FollowButton, type FollowButtonProps } from "../ui/FollowButton";
import { channelCountLabel } from "../ui/gameText";
import { fitWord } from "../ui/fitWord";
import { TeamLogoSlab } from "../ui/TeamParts";

export const TEAM_GRID =
  "grid grid-cols-[repeat(auto-fill,minmax(min(100%,18.5rem),1fr))] gap-2 @[100rem]/board:grid-cols-[repeat(auto-fill,minmax(22rem,1fr))]";

/** Stacked in a narrow tile, so that large text keeps the width it needs. */
const ROW_WHEN_WIDE = "flex-col @[17.5rem]/tile:flex-row";

/** A team's logo, name and one more line, with a control next to it. For the `<li>`s of `TEAM_GRID`. */
export function TeamTileFrame({
  league,
  team,
  detail,
  to,
  children,
}: {
  league: string;
  team: BoardTeam;
  detail: ReactNode;
  /** The team's page. The control stays outside the link. */
  to?: string;
  children: ReactNode;
}) {
  const classes = cn("flex min-w-0 flex-1 text-start", ROW_WHEN_WIDE);
  const content = (
    <>
      <TeamLogoSlab league={league} team={team} />
      <span className="min-w-0 flex-1 px-3 py-2.5 @[17.5rem]/tile:self-center @[17.5rem]/tile:ps-2">
        <span
          style={fitWord(team.name)}
          className="board-fit block leading-tight font-bold tracking-wide wrap-anywhere uppercase [--fit-max:1.125rem] [--fit-room:calc(100cqi-1.5rem)] @[17.5rem]/tile:[--fit-max:1.25rem] @[17.5rem]/tile:[--fit-room:calc(100cqi-10.25rem)]"
        >
          {team.name}
        </span>
        <span className="text-muted-foreground flex items-center gap-1.5 text-base leading-snug">
          {detail}
        </span>
      </span>
    </>
  );
  return (
    <div className="@container/tile h-full">
      <div className={cn("bg-card flex h-full min-h-24", ROW_WHEN_WIDE)}>
        {to ? (
          <Link
            to={to}
            className={cn(classes, "hover:bg-accent transition-colors", BOARD_FOCUS_INSET)}
          >
            {content}
          </Link>
        ) : (
          <div className={classes}>{content}</div>
        )}
        {children}
      </div>
    </div>
  );
}

/** A catalogue team: a link to its page, and a star to follow it. */
export function TeamTile({
  team,
  follow,
}: {
  team: SportsTeamDto;
  follow: Omit<FollowButtonProps, "variant" | "className">;
}) {
  return (
    <TeamTileFrame
      league={team.league}
      team={team}
      to={sportsTeamPath(team)}
      detail={
        <>
          <Tv className="size-4 shrink-0" aria-hidden="true" />
          {team.channelCount > 0 ? channelCountLabel(team.channelCount) : "No team channel"}
        </>
      }
    >
      <FollowButton
        {...follow}
        variant="icon"
        className="focus-visible:-outline-offset-3 @[17.5rem]/tile:w-14"
      />
    </TeamTileFrame>
  );
}

export function TeamGridSkeleton({ label }: { label: string }) {
  return (
    <div role="status" aria-label={label} className={TEAM_GRID}>
      {Array.from({ length: 12 }, (_, index) => (
        <Skeleton key={index} className="h-24 rounded-none" />
      ))}
    </div>
  );
}
