// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useId, type ComponentProps, type ReactNode } from "react";
import { ArrowLeft, X } from "lucide-react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { BOARD_FOCUS } from "./boardClasses";
import "./board.css";

/**
 * The dark slate a sports screen is drawn on, out to the edges of the page. Its content sizes
 * itself with `/board` container queries, which also follow the text size.
 */
export function BoardSurface({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        // The page header sits 1.25rem above, and the page adds its own padding below.
        "sports-board -mx-(--page-gutter,0px) -mt-5 -mb-4 min-h-[70dvh] px-[min(var(--page-gutter,1rem),5vw)] pt-4 pb-10 lg:-mb-8",
        className,
      )}
    >
      <div className="@container/board">{children}</div>
    </div>
  );
}

/** The pulsing dot of something live. Decorative: say "live" in text next to it. */
export function LiveDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("board-pulse size-2 shrink-0 rounded-full bg-(--board-live-dot)", className)}
    />
  );
}

/** The red badge. Its dot is still: white that fades on red turns pink. */
export function LiveBadge({ label = "Live" }: { label?: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-2 bg-(--board-live) px-2.5 py-0.5 text-sm font-bold tracking-[0.14em] text-white uppercase">
      <span aria-hidden="true" className="size-2 rounded-full bg-white" />
      {label}
    </span>
  );
}

export interface BoardSectionProps {
  title: string;
  /** Puts the live dot before the title. */
  live?: boolean;
  /** A control at the end of the header line. */
  action?: ReactNode;
  /** Keeps the header line at the top of the scrolling box while the section scrolls under it. */
  pinHeader?: boolean;
  className?: string;
  children: ReactNode;
}

/** A titled part of a board: a named region with a small uppercase header. */
export function BoardSection({
  title,
  live,
  action,
  pinHeader = false,
  className,
  children,
}: BoardSectionProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className={cn("min-w-0 space-y-2", className)}>
      <div
        className={cn(
          "flex flex-wrap items-center justify-between gap-x-3 gap-y-1",
          pinHeader && "bg-background sticky top-0 z-10",
        )}
      >
        <h3
          id={headingId}
          className="text-muted-foreground flex items-center gap-2 text-sm leading-6 font-bold tracking-[0.16em] uppercase"
        >
          {live ? <LiveDot /> : null}
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

export interface BoardButtonProps extends Omit<
  ComponentProps<typeof Button>,
  "variant" | "size" | "asChild"
> {
  /** "solid" is white: the one action a block is about, or a switch that is on. */
  tone?: "raised" | "solid";
  /** Makes it a link to this route. */
  to?: string;
}

/** A square uppercase button, at least 44 px in both directions. */
export function BoardButton({
  tone = "raised",
  to,
  className,
  children,
  ...props
}: BoardButtonProps) {
  const classes = cn(
    "h-auto min-h-11 max-w-full min-w-11 rounded-none px-3.5 py-2 text-[0.9375rem] leading-tight font-bold tracking-wider whitespace-normal uppercase focus-visible:ring-0",
    BOARD_FOCUS,
    tone === "raised" && "hover:bg-(--board-raised-hover)",
    className,
  );
  const variant = tone === "solid" ? "default" : "secondary";
  if (to !== undefined) {
    return (
      <Button asChild variant={variant} className={classes} {...props}>
        <Link to={to}>{children}</Link>
      </Button>
    );
  }
  return (
    <Button type="button" variant={variant} className={classes} {...props}>
      {children}
    </Button>
  );
}

/** The link at the top of a screen to the one it belongs to. */
export function BackLink({ to, label }: { to: string; label: string }) {
  return (
    <BoardButton to={to} aria-label={`Back to ${label}`}>
      <ArrowLeft className="rtl:rotate-180" aria-hidden="true" />
      {label}
    </BoardButton>
  );
}

/** The title and the close button on top of a sheet or dialog; `children` is its title element. */
export function BoardDialogHeader({ children }: { children: ReactNode }) {
  return (
    <div className="border-border flex items-start justify-between gap-3 border-b ps-4">
      <div className="@container/title min-w-0 flex-1 py-2.5">{children}</div>
      <DialogPrimitive.Close asChild>
        <BoardButton aria-label="Close" className="focus-visible:-outline-offset-3">
          <X className="size-5" aria-hidden="true" />
        </BoardButton>
      </DialogPrimitive.Close>
    </div>
  );
}

/** A line of text where a list would be. */
export function BoardNote({ children }: { children: ReactNode }) {
  return (
    <p className="bg-card text-muted-foreground px-4 py-4 text-base wrap-anywhere">{children}</p>
  );
}

/** What a board says when it has nothing to list. */
export function BoardNotice({
  icon,
  title,
  detail,
  action,
}: {
  icon: ReactNode;
  title: string;
  detail?: string;
  action?: ReactNode;
}) {
  return (
    <div role="status" className="bg-card flex flex-col items-center gap-4 px-6 py-12 text-center">
      <span aria-hidden="true" className="text-muted-foreground [&_svg]:size-8">
        {icon}
      </span>
      <div className="space-y-1">
        <p className="text-xl leading-snug font-bold wrap-anywhere">{title}</p>
        {detail ? (
          <p className="text-muted-foreground max-w-md text-base wrap-anywhere">{detail}</p>
        ) : null}
      </div>
      {action}
    </div>
  );
}
