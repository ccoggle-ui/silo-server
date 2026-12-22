// SPDX-License-Identifier: AGPL-3.0-or-later
import { useEffect } from "react";
import { GatewayProblemError } from "../../api/gatewayClient";

const NOT_READY_RETRY_MS = 8_000;

interface SportsQuery {
  data: unknown;
  error: Error | null;
  failureReason?: Error | null;
  isPending?: boolean;
  errorUpdateCount?: number;
  errorUpdatedAt?: number;
}

function isSportsNotReady(error: unknown): error is GatewayProblemError {
  return (
    error instanceof GatewayProblemError &&
    error.status === 503 &&
    (error.code ?? error.reason) === "sports_not_ready"
  );
}

/**
 * True while there is nothing to show because the gateway is still reading its sports data. A retry
 * clears the error while it runs; this stays true, so the notice does not flash.
 */
export function isWaitingForSports(query: SportsQuery): boolean {
  return (
    query.data === undefined &&
    (isSportsNotReady(query.error) ||
      isSportsNotReady(query.failureReason) ||
      (Boolean(query.isPending) && (query.errorUpdateCount ?? 0) > 0))
  );
}

/** Calls `retry` (a stable function) when the gateway said its sports data is not ready yet. */
export function useNotReadyRetry(query: SportsQuery, retry: () => void): void {
  const delayMs = isSportsNotReady(query.error)
    ? (query.error.retryAfterMs ?? NOT_READY_RETRY_MS)
    : null;
  const { errorUpdatedAt } = query;
  useEffect(() => {
    if (delayMs === null) {
      return;
    }
    const timer = window.setTimeout(retry, delayMs);
    return () => window.clearTimeout(timer);
  }, [delayMs, errorUpdatedAt, retry]);
}
