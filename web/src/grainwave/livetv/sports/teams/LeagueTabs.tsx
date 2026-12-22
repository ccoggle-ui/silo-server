// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { Tabs as TabsPrimitive } from "radix-ui";
import { cn } from "@/lib/utils";
import { BOARD_FOCUS_INSET } from "../ui/boardClasses";
import { useRevealSelected } from "../ui/useRevealSelected";

export interface LeagueTabsProps {
  leagues: readonly { id: string; label: string }[];
  /** The id of the selected league. */
  selected: string;
}

/** The leagues as a sideways row of tabs. Needs `Tabs` around it. */
export function LeagueTabs({ leagues, selected }: LeagueTabsProps) {
  const listRef = useRevealSelected(selected);
  return (
    <TabsPrimitive.List
      ref={listRef}
      aria-label="Leagues"
      className="relative flex min-w-0 overflow-x-auto overscroll-x-contain [scrollbar-width:none]"
    >
      {leagues.map(({ id, label }) => (
        <TabsPrimitive.Trigger
          key={id}
          value={id}
          className={cn(
            "text-muted-foreground hover:text-foreground min-h-12 min-w-11 shrink-0 border-b-4 border-white/20 px-4 py-2 text-lg leading-tight font-bold tracking-wider whitespace-nowrap uppercase transition-colors",
            "data-[state=active]:border-foreground data-[state=active]:text-foreground",
            BOARD_FOCUS_INSET,
          )}
        >
          {label}
        </TabsPrimitive.Trigger>
      ))}
    </TabsPrimitive.List>
  );
}
