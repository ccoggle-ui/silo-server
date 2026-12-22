// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { Bell, CalendarDays, CircleDot, Keyboard, Radio, Settings, Trophy, Tv } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useLiveTvAccess } from "../api/queries";
import { LiveTvShortcutsDialog } from "./LiveTvShortcutsDialog";

const NAV_ITEMS = [
  { to: "/tv", label: "Channels", icon: Tv, end: true },
  { to: "/tv/guide", label: "TV Guide", icon: CalendarDays, end: false },
  { to: "/tv/sports", label: "Sports", icon: Trophy, end: false },
  { to: "/tv/recordings", label: "Recordings", icon: CircleDot, end: false },
  { to: "/tv/reminders", label: "Reminders", icon: Bell, end: false },
  { to: "/tv/settings", label: "Settings", icon: Settings, end: false },
] as const;

function revealActiveTab(nav: HTMLElement | null) {
  nav
    ?.querySelector('[aria-current="page"]')
    ?.scrollIntoView({ behavior: "auto", inline: "center", block: "nearest" });
}

/** Keeps the active tab in view and reports which edges hide more tabs. */
function useTabScroll() {
  const navRef = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const [hidden, setHidden] = useState({ left: false, right: false });

  useLayoutEffect(() => revealActiveTab(navRef.current), [pathname]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) {
      return;
    }
    const update = () => {
      const range = nav.scrollWidth - nav.clientWidth;
      // Right-to-left scrolling counts down from zero.
      const isRtl = getComputedStyle(nav).direction === "rtl";
      const offset = isRtl ? range + nav.scrollLeft : nav.scrollLeft;
      const left = offset > 1;
      const right = offset < range - 1;
      setHidden((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
    };
    // Also runs once when observation starts.
    const observer = new ResizeObserver(() => {
      revealActiveTab(nav);
      update();
    });
    observer.observe(nav);
    nav.addEventListener("scroll", update, { passive: true });
    return () => {
      observer.disconnect();
      nav.removeEventListener("scroll", update);
    };
  }, []);

  return { navRef, hidden };
}

const TEXT_ENTRY_SELECTOR =
  'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';

/** Calls `onOpen` when `?` is pressed outside text fields and open dialogs or menus. */
function useShortcutsHotkey(onOpen: () => void) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "?" ||
        event.defaultPrevented ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      ) {
        return;
      }
      if (event.target instanceof Element && event.target.closest(TEXT_ENTRY_SELECTOR)) {
        return;
      }
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="listbox"]')) {
        return;
      }
      event.preventDefault();
      onOpen();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onOpen]);
}

export function LiveTvLayout() {
  const { me } = useLiveTvAccess();
  const { navRef, hidden } = useTabScroll();
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const openShortcuts = useCallback(() => setShortcutsOpen(true), []);
  useShortcutsHotkey(openShortcuts);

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

          <div className="order-2 flex items-center gap-1.5 sm:order-3 sm:ms-auto">
            {me ? (
              <Badge
                variant="secondary"
                className="border-border/70 bg-card text-muted-foreground border px-2.5 py-1 text-xs font-medium tabular-nums"
              >
                {me.streamLimit} streams
              </Badge>
            ) : null}
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Keyboard shortcuts"
              title="Keyboard shortcuts (?)"
              onClick={openShortcuts}
            >
              <Keyboard className="size-4" aria-hidden="true" />
            </Button>
          </div>

          {/* The frame stays outside the scroller so the edge fade covers only the tabs. */}
          <div className="border-border/70 bg-muted/80 order-3 w-full min-w-0 overflow-hidden rounded-xl border sm:order-2 sm:w-auto">
            <nav
              ref={navRef}
              aria-label="Live TV sections"
              className={cn(
                "flex items-center gap-1 overflow-x-auto p-1 [scrollbar-width:none]",
                hidden.left && "mask-l-from-[calc(100%-2rem)]",
                hidden.right && "mask-r-from-[calc(100%-2rem)]",
              )}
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
        </div>
      </header>

      <div className="w-full min-w-0 flex-1">
        <Outlet />
      </div>

      <LiveTvShortcutsDialog open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
    </div>
  );
}

export default LiveTvLayout;
