// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useState } from "react";
import { cn } from "@/lib/utils";
import { resolveGatewayMediaUrl } from "../api/discovery";
import type { ChannelDto } from "../api/types";

export interface ChannelLogoProps {
  baseUrl: string | null;
  channel: Pick<ChannelDto, "name" | "number" | "logoUrl">;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES: Record<NonNullable<ChannelLogoProps["size"]>, string> = {
  sm: "h-8 w-10 rounded-md p-1 text-[0.6875rem]",
  md: "h-10 w-14 rounded-lg p-1.5 text-xs",
  lg: "h-12 w-16 rounded-xl p-2 text-sm",
};

function getChannelMonogram(name: string): string {
  const cleaned = name
    .replace(/^\s*\[[^\]]+\]\s*/g, "")
    .replace(/^\s*(?:US|USA|UK|CA)\s*[:|]\s*/i, "")
    .trim();
  const source = cleaned || name.trim();
  const words = source
    .split(/[\s\-_/|]+/)
    .map((part) => part.replace(/[^a-zA-Z0-9]/g, ""))
    .filter(Boolean);

  if (words.length >= 2) {
    const first = words[0]?.[0] ?? "";
    const second = words[1]?.[0] ?? "";
    const pair = `${first}${second}`.toUpperCase();
    if (pair.length > 0) {
      return pair;
    }
  }

  const compact = source.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  if (compact.length >= 2) {
    return compact.slice(0, 2);
  }
  if (compact.length === 1) {
    return compact;
  }
  return "TV";
}

export function ChannelLogo({ baseUrl, channel, size = "md", className }: ChannelLogoProps) {
  const resolvedSrc = baseUrl ? resolveGatewayMediaUrl(baseUrl, channel.logoUrl) : null;
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  const showImage = Boolean(resolvedSrc) && failedSrc !== resolvedSrc;
  const fallbackLabel = getChannelMonogram(channel.name);

  return (
    <div
      className={cn(
        "border-border/70 bg-muted/60 ring-foreground/8 relative flex shrink-0 items-center justify-center overflow-hidden border shadow-inner ring-1 ring-inset",
        SIZE_CLASSES[size],
        className,
      )}
    >
      {showImage && resolvedSrc ? (
        <img
          src={resolvedSrc}
          alt={`${channel.name} logo`}
          loading="lazy"
          decoding="async"
          onError={() => setFailedSrc(resolvedSrc)}
          className="h-full w-full object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]"
        />
      ) : (
        <span
          aria-hidden="true"
          className="text-foreground/85 truncate font-semibold tracking-tight tabular-nums select-none"
        >
          {fallbackLabel}
        </span>
      )}
    </div>
  );
}

export default ChannelLogo;
