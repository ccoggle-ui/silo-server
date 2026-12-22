// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useLayoutEffect, useRef } from "react";
import { Eye, EyeOff, Users } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { SportsCalendarDayDto } from "../../api/types";
import { BOARD_FOCUS_INSET } from "../ui/boardClasses";
import { BoardButton, LiveDot } from "../ui/BoardKit";

export type LeagueFilter = "all" | "following" | (string & {});

/** Keeps the pressed button of a sideways list on screen. */
function useRevealPressed(selected: string) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const reveal = () => {
      const list = ref.current;
      const pressed = list?.querySelector<HTMLElement>('[aria-pressed="true"]');
      if (list && pressed) {
        list.scrollLeft = pressed.offsetLeft - (list.clientWidth - pressed.offsetWidth) / 2;
      }
    };
    reveal();
    window.addEventListener("resize", reveal);
    return () => window.removeEventListener("resize", reveal);
  }, [selected]);
  return ref;
}

const CHOICE = cn("shrink-0 font-bold uppercase transition-colors", BOARD_FOCUS_INSET);
const CHOICE_ON = "bg-primary text-primary-foreground focus-visible:outline-primary-foreground";
const CHOICE_OFF = "bg-card text-foreground hover:bg-accent";

export interface HubToolbarProps {
  leagues: { id: string; label: string }[];
  league: LeagueFilter;
  onLeagueChange: (league: LeagueFilter) => void;
  isLoading: boolean;
  followCount: number;
  /** The team browser's route; without it the button calls `onManageTeams`. */
  teamsPath: string | null;
  onManageTeams: () => void;
  hideScores: boolean;
  onHideScoresChange: (hideScores: boolean) => void;
}

/** The league filter, the way to the teams, and the hide-scores switch. */
export function HubToolbar({
  leagues,
  league,
  onLeagueChange,
  isLoading,
  followCount,
  teamsPath,
  onManageTeams,
  hideScores,
  onHideScoresChange,
}: HubToolbarProps) {
  const listRef = useRevealPressed(league);
  const options = [
    { id: "all", label: "All" },
    ...(followCount > 0 || league === "following" ? [{ id: "following", label: "Following" }] : []),
    ...leagues,
  ];

  return (
    <div className="flex min-w-0 flex-col gap-2 @5xl/board:flex-row @5xl/board:items-center @5xl/board:gap-6">
      <div
        ref={listRef}
        role="group"
        aria-label="Filter by league"
        className="relative flex min-w-0 flex-1 gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
      >
        {options.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={league === id}
            onClick={() => onLeagueChange(id)}
            className={cn(
              CHOICE,
              "min-h-11 min-w-11 px-4 py-2 text-base tracking-wider whitespace-nowrap",
              league === id ? CHOICE_ON : CHOICE_OFF,
            )}
          >
            {label}
          </button>
        ))}
        {isLoading
          ? [0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-11 w-16 shrink-0 rounded-none" />
            ))
          : null}
      </div>
      <div className="order-first flex flex-wrap gap-2 @5xl/board:order-none">
        <BoardButton
          {...(teamsPath ? { to: teamsPath } : { onClick: onManageTeams })}
          className="flex-1 @2xl/board:flex-none"
        >
          <Users aria-hidden="true" />
          Teams
        </BoardButton>
        <BoardButton
          tone={hideScores ? "solid" : "raised"}
          aria-pressed={hideScores}
          onClick={() => onHideScoresChange(!hideScores)}
          className="flex-1 @2xl/board:flex-none"
        >
          {hideScores ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
          Hide scores
        </BoardButton>
      </div>
    </div>
  );
}

export interface CalendarStripDay {
  date: string;
  /** "Today" or a short weekday. */
  label: string;
  isToday: boolean;
  /** The gateway's counts, once they are known. */
  counts?: SportsCalendarDayDto;
}

export interface CalendarStripProps {
  days: CalendarStripDay[];
  selectedDate: string;
  onSelect: (date: string) => void;
}

/** A row of days; the ones with games in progress have the live dot. */
export function CalendarStrip({ days, selectedDate, onSelect }: CalendarStripProps) {
  const listRef = useRevealPressed(selectedDate);
  return (
    <div
      ref={listRef}
      role="group"
      aria-label="Choose a day"
      className="relative flex gap-1 overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
    >
      {days.map(({ date, label, isToday, counts }) => {
        const isSelected = date === selectedDate;
        const liveGames = counts?.liveGames ?? 0;
        return (
          <button
            key={date}
            type="button"
            aria-pressed={isSelected}
            aria-current={isToday ? "date" : undefined}
            onClick={() => onSelect(date)}
            className={cn(
              CHOICE,
              "flex min-w-17 flex-1 flex-col items-center px-2 py-1.5",
              isSelected ? CHOICE_ON : CHOICE_OFF,
            )}
          >
            <span className="flex items-center gap-1.5 text-sm tracking-wider whitespace-nowrap">
              {liveGames > 0 ? <LiveDot /> : null}
              {label}
            </span>
            <span className="text-2xl leading-tight">{Number(date.slice(8))}</span>
            <span
              className={cn(
                "text-sm leading-tight whitespace-nowrap normal-case",
                !isSelected && "text-muted-foreground",
              )}
            >
              {/* The gateway counts only games on the user's channels. */}
              {counts ? (
                <>
                  {counts.games} on TV
                  {liveGames > 0 ? <span className="sr-only">, {liveGames} live now</span> : null}
                </>
              ) : (
                <span aria-hidden="true">&nbsp;</span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
