// SPDX-License-Identifier: AGPL-3.0-or-later
import { lazy, Suspense } from "react";
import { toast } from "sonner";
import { LocalErrorBoundary } from "@/components/LocalErrorBoundary";
import { useLiveTvPlayback } from "./LiveTvPlaybackContext";

const LiveTvPlaybackHost = lazy(() => import("./LiveTvPlaybackHost"));

function showErrorToast(message: string): void {
  toast.error(message);
}

/** Downloads the player only once a channel is tuned, and unmounts it when playback stops. */
export function LiveTvPlaybackHostLoader() {
  const { status, stopPlayback } = useLiveTvPlayback();
  if (status === "idle") {
    return null;
  }
  return (
    <LocalErrorBoundary
      onError={() => {
        // Without a player nothing would use the stream, or offer a way to stop it.
        void stopPlayback();
        showErrorToast("The Live TV player couldn't load. Reload the page to try again.");
      }}
    >
      <Suspense fallback={null}>
        <LiveTvPlaybackHost />
      </Suspense>
    </LocalErrorBoundary>
  );
}
