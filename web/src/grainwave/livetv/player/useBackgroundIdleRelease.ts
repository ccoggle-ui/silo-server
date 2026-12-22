// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useRef, useSyncExternalStore } from "react";

/** How long nobody may be watching before background playback gives its stream slot back. */
export const BACKGROUND_IDLE_LIMIT_MS = 30_000;

function subscribeToVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

export function useIsDocumentHidden(): boolean {
  return useSyncExternalStore(subscribeToVisibility, () => document.visibilityState === "hidden");
}

export interface BackgroundIdleReleaseOptions {
  /** Turning this off forgets the time counted so far. */
  enabled: boolean;
  isPaused: boolean;
  isHidden: boolean;
  onRelease: () => void;
}

/**
 * Calls `onRelease` once playback has been paused, or hidden, for the whole limit. Each is timed on
 * its own, so playing again in a hidden tab does not inherit the time it spent paused.
 */
export function useBackgroundIdleRelease({
  enabled,
  isPaused,
  isHidden,
  onRelease,
}: BackgroundIdleReleaseOptions): void {
  const pausedSinceRef = useRef<number | null>(null);
  const hiddenSinceRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled) {
      pausedSinceRef.current = null;
      hiddenSinceRef.current = null;
      return;
    }

    const now = Date.now();
    const hasExpired = (since: number | null) =>
      since !== null && now - since >= BACKGROUND_IDLE_LIMIT_MS;
    // A hidden or sleeping tab can run its timers late. If the limit passed anyway, the gateway has
    // dropped the stream, so coming back must not count as cancelling in time.
    const isOverdue = hasExpired(pausedSinceRef.current) || hasExpired(hiddenSinceRef.current);

    pausedSinceRef.current = isPaused ? (pausedSinceRef.current ?? now) : null;
    hiddenSinceRef.current = isHidden ? (hiddenSinceRef.current ?? now) : null;
    if (isOverdue) {
      onRelease();
      return;
    }

    const starts = [pausedSinceRef.current, hiddenSinceRef.current].filter(
      (since) => since !== null,
    );
    if (starts.length === 0) {
      return;
    }
    const deadline = Math.min(...starts) + BACKGROUND_IDLE_LIMIT_MS;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        onRelease();
      } else {
        timer = setTimeout(check, remainingMs);
      }
    };
    timer = setTimeout(check, deadline - now);
    return () => clearTimeout(timer);
  }, [enabled, isHidden, isPaused, onRelease]);
}
