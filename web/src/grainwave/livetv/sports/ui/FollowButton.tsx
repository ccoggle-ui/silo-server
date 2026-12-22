// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { Loader2, Star } from "lucide-react";
import { cn } from "@/lib/utils";
import { BoardButton } from "./BoardKit";

export interface FollowButtonProps {
  /** The full name, for screen readers. */
  teamName: string;
  isFollowed: boolean;
  isPending: boolean;
  onToggle: () => void;
  /**
   * "icon" is a star alone, "short" adds "Follow", and "named" also says `shownName`, for buttons of
   * two teams next to each other.
   */
  variant?: "icon" | "short" | "named";
  shownName?: string;
  className?: string;
}

/** Follows or unfollows a team. It stays enabled while the change is saved, so it keeps focus. */
export function FollowButton({
  teamName,
  isFollowed,
  isPending,
  onToggle,
  variant = "short",
  shownName = teamName,
  className,
}: FollowButtonProps) {
  const verb = isFollowed ? "Following" : "Follow";
  return (
    <BoardButton
      tone={isFollowed ? "solid" : "raised"}
      aria-pressed={isFollowed}
      aria-busy={isPending}
      aria-label={variant === "named" ? undefined : `${verb} ${teamName}`}
      onClick={onToggle}
      className={cn("[&_svg:not([class*='size-'])]:size-5", className)}
    >
      {isPending ? (
        <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
      ) : (
        <Star className={cn(isFollowed && "fill-current")} aria-hidden="true" />
      )}
      {variant === "icon" ? null : (
        <span className="min-w-0 wrap-anywhere">
          {variant === "named" ? `${verb} ${shownName}` : verb}
        </span>
      )}
    </BoardButton>
  );
}
