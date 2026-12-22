// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect, useState } from "react";

const CLOCK_TICK_MS = 30_000;

export const LOCAL_TIME_ZONE =
  Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";

/** The current time for a sports screen, updated twice a minute. */
export function useBoardClock(): number {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const interval = window.setInterval(() => setNowMs(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(interval);
  }, []);
  return nowMs;
}
