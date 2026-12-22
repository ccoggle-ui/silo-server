// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { Skeleton } from "@/components/ui/skeleton";
import { MAX_MULTI_VIEW_TILES } from "./multiViewAccess";

/** Shown while the page and the channel lineup load. */
export function MultiViewSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading multi-view"
      className="grid w-full grid-cols-1 gap-3 md:h-[calc(100dvh-2rem)] md:grid-cols-2 md:grid-rows-2 lg:h-[calc(100dvh-4rem)]"
    >
      {Array.from({ length: MAX_MULTI_VIEW_TILES }, (_, index) => (
        <Skeleton key={index} className="aspect-video rounded-xl md:aspect-auto" />
      ))}
    </div>
  );
}
