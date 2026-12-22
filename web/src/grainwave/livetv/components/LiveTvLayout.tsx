// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { NavLink, Outlet } from "react-router";
import { Bell, CalendarDays, CircleDot, Radio, Settings, Trophy, Tv } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useLiveTvAccess } from "../api/queries";

const NAV_ITEMS = [
  { to: "/tv", label: "Channels", icon: Tv, end: true },
  { to: "/tv/guide", label: "TV Guide", icon: CalendarDays, end: false },
  { to: "/tv/sports", label: "Sports", icon: Trophy, end: false },
  { to: "/tv/recordings", label: "Recordings", icon: CircleDot, end: false },
  { to: "/tv/reminders", label: "Reminders", icon: Bell, end: false },
  { to: "/tv/settings", label: "Settings", icon: Settings, end: false },
] as const;

export function LiveTvLayout() {
  const { me } = useLiveTvAccess();

  return (
    <div className="flex w-full min-w-0 flex-col gap-5">
      <header className="border-border/70 bg-background/90 sticky top-0 z-20 -mt-1 border-b pt-1 pb-3 backdrop-blur-md">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 sm:justify-start sm:gap-x-5">
          <div className="order-1 flex items-center gap-2">
            <span className="bg-primary/12 text-foreground flex size-8 shrink-0 items-center justify-center rounded-lg">
              <Radio className="size-4" aria-hidden="true" />
            </span>
            <h1 className="text-foreground text-lg font-semibold tracking-tight sm:text-xl">
              Live TV
            </h1>
          </div>

          {me ? (
            <Badge
              variant="secondary"
              className="border-border/70 bg-card text-muted-foreground order-2 border px-2.5 py-1 text-xs font-medium tabular-nums sm:order-3 sm:ms-auto"
            >
              {me.streamLimit} streams
            </Badge>
          ) : null}

          <nav
            aria-label="Live TV sections"
            className="border-border/70 bg-muted/80 order-3 flex w-full items-center gap-1 overflow-x-auto rounded-xl border p-1 sm:order-2 sm:inline-flex sm:w-auto"
          >
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                className={({ isActive }) =>
                  cn(
                    "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors sm:px-3 sm:text-sm",
                    "focus-visible:ring-ring/50 focus-visible:ring-[3px] focus-visible:outline-none",
                    isActive
                      ? "bg-primary text-primary-foreground shadow-xs"
                      : "text-muted-foreground hover:bg-accent/70 hover:text-foreground",
                  )
                }
              >
                <Icon className="size-3.5 shrink-0 sm:size-4" aria-hidden="true" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>
      </header>

      <div className="w-full min-w-0 flex-1">
        <Outlet />
      </div>
    </div>
  );
}

export default LiveTvLayout;
