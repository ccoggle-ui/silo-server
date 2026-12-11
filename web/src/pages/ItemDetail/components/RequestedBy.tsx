import { type ReactNode, useRef, useState } from "react";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { type CatalogItemRequester, useCatalogItemRequesters } from "@/hooks/queries/useRequests";
import { useT } from "@/i18n";
import { joinList } from "@/lib/appLocale";
import { parseProfileAvatarPresetRef, resolveProfileAvatarPreset } from "@/lib/profile-avatars";
import { getInitial } from "@/lib/text";
import { cn } from "@/lib/utils";

const MAX_VISIBLE_REQUESTERS = 4;

const CHIP_BASE_CLASS =
  "bg-foreground/[0.08] border-border/60 hover:bg-foreground/[0.12] focus-visible:ring-ring/60 relative inline-flex items-center rounded-full border py-0.5 text-xs font-medium backdrop-blur-sm transition-colors focus-visible:ring-2 focus-visible:outline-none pointer-coarse:before:absolute pointer-coarse:before:inset-[calc(50%-1.375rem)_min(0px,calc(50%-1.375rem))]";

interface ChipTooltipProps {
  label: string;
  className: string;
  children: ReactNode;
}

/**
 * Chip button whose tooltip opens on hover/focus and also toggles on tap/click
 * so coarse-pointer users can inspect requester/follower roles.
 */
function ChipTooltip({ label, className, children }: ChipTooltipProps) {
  const [open, setOpen] = useState(false);
  const pointerDownSeenRef = useRef(false);
  const wasOpenOnPointerDownRef = useRef(false);

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={label}
          className={className}
          onPointerDown={() => {
            pointerDownSeenRef.current = true;
            wasOpenOnPointerDownRef.current = open;
          }}
          onClick={(event) => {
            const hadPointerDown = pointerDownSeenRef.current;
            const wasOpen = wasOpenOnPointerDownRef.current;
            pointerDownSeenRef.current = false;
            wasOpenOnPointerDownRef.current = false;

            if (hadPointerDown ? !wasOpen : !open) {
              event.preventDefault();
              setOpen(true);
            }
          }}
        >
          {children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="right">{label}</TooltipContent>
    </Tooltip>
  );
}

interface RequestedByProps {
  contentId: string;
  itemType: string;
  libraryId?: number;
}

function requesterAvatarSrc(entry: CatalogItemRequester): string | undefined {
  if (entry.avatar_url) return entry.avatar_url;
  const presetId = parseProfileAvatarPresetRef(entry.avatar);
  return resolveProfileAvatarPreset(presetId)?.previewUrl;
}

/**
 * Compact one-line attribution on movie and series detail pages showing who
 * requested or followed the title. Renders nothing while loading, on error, or
 * when there are no visible entries.
 */
export default function RequestedBy({ contentId, itemType, libraryId }: RequestedByProps) {
  const t = useT();
  const { data: items, isError } = useCatalogItemRequesters(contentId, {
    itemType,
    libraryId,
  });

  if (isError || !items || items.length === 0) return null;

  const visible = items.slice(0, MAX_VISIBLE_REQUESTERS);
  const overflow = items.slice(MAX_VISIBLE_REQUESTERS);
  const displayName = (entry: CatalogItemRequester) =>
    entry.is_viewer ? t("web.item.requesters.you") : entry.profile_name;
  const overflowNames = joinList(overflow.map(displayName));

  return (
    <TooltipProvider delayDuration={150}>
      <div className="text-muted-foreground mt-3 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-[0.8125rem]">
        <span className="text-muted-foreground shrink-0">{t("web.item.requesters.label")}</span>
        <div
          className="flex flex-wrap items-center gap-2 sm:gap-1.5"
          style={{ textShadow: "none" }}
        >
          {visible.map((entry, index) => {
            const name = displayName(entry);
            const avatarSrc = requesterAvatarSrc(entry);
            const initial = getInitial(entry.profile_name || name) || "?";
            const tooltipText =
              entry.role === "follower"
                ? t("web.item.requesters.followed", { name })
                : t("web.item.requesters.requested", { name });

            return (
              <ChipTooltip
                key={`${entry.is_viewer ? "viewer" : "other"}-${entry.role}-${entry.profile_name}-${entry.at}-${index}`}
                label={tooltipText}
                className={cn(CHIP_BASE_CLASS, "text-foreground/85 max-w-full gap-1.5 ps-0.5 pe-2")}
              >
                <Avatar className="size-5 shrink-0">
                  {avatarSrc ? <AvatarImage src={avatarSrc} alt="" /> : null}
                  <AvatarFallback className="bg-primary/15 text-foreground/80 text-[0.625rem] font-semibold">
                    {initial}
                  </AvatarFallback>
                </Avatar>
                <span dir={entry.is_viewer ? undefined : "auto"} className="max-w-28 truncate">
                  {name}
                </span>
              </ChipTooltip>
            );
          })}
          {overflow.length > 0 && (
            <ChipTooltip
              label={overflowNames}
              className={cn(CHIP_BASE_CLASS, "text-foreground/75 px-2")}
            >
              {t("web.item.requesters.more", { count: overflow.length })}
            </ChipTooltip>
          )}
        </div>
      </div>
    </TooltipProvider>
  );
}
