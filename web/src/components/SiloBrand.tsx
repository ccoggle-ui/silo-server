import { cn } from "@/lib/utils";
import { useBranding } from "@/hooks/useBranding";

/** Light-ink wordmark; Grainwave only paints dark surfaces. */
const GRAINWAVE_WORDMARK_SRC = "/grainwave-wordmark-sidebar.png";
const GRAINWAVE_MARK_SRC = "/grainwave-icon-1024.png";

export type SiloBrandVariant = "wordmark" | "mark";

interface SiloBrandProps {
  className?: string;
  imageClassName?: string;
  variant?: SiloBrandVariant;
}

export function SiloBrand({ className, imageClassName, variant = "wordmark" }: SiloBrandProps) {
  const isMark = variant === "mark";
  const { serverName, wordmarkUrl, markUrl } = useBranding();
  const src = isMark ? (markUrl ?? GRAINWAVE_MARK_SRC) : (wordmarkUrl ?? GRAINWAVE_WORDMARK_SRC);

  return (
    <span
      className={cn(
        "block shrink-0",
        !isMark && "overflow-hidden",
        className,
        !isMark && !wordmarkUrl && "w-[144px] sm:w-[156px]",
      )}
    >
      <img
        src={src}
        alt={serverName}
        className={cn("h-full w-full object-contain", isMark && "rounded-lg", imageClassName)}
      />
    </span>
  );
}
