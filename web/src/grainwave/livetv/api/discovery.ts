// SPDX-License-Identifier: AGPL-3.0-or-later
import type { HealthResponse } from "./types";

export const GATEWAY_URL_STORAGE_KEY = "grainwave.livetv.gatewayUrl";
const HEALTH_TIMEOUT_MS = 3_000;

export type GatewayDiscoverySource = "same-origin" | "lan-port" | "saved";

export interface DiscoveredGateway {
  baseUrl: string;
  source: GatewayDiscoverySource;
}

export function normalizeGatewayBaseUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return null;
  }
  if (parsed.username || parsed.password || parsed.search || parsed.hash) {
    return null;
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, "");
  return `${parsed.origin}${normalizedPath}`;
}

/**
 * Prevents mixed-content requests by refusing `http:` gateway URLs when the
 * web app itself is loaded over `https:`.
 */
export function isAllowedGatewayUrlForOrigin(url: string, pageProtocol: string): boolean {
  const normalized = normalizeGatewayBaseUrl(url);
  if (!normalized) {
    return false;
  }
  const parsed = new URL(normalized);
  if (pageProtocol === "https:" && parsed.protocol === "http:") {
    return false;
  }
  return true;
}

export function getSavedGatewayUrl(): string | null {
  try {
    const raw = window.localStorage.getItem(GATEWAY_URL_STORAGE_KEY);
    return raw ? normalizeGatewayBaseUrl(raw) : null;
  } catch {
    return null;
  }
}

export function setSavedGatewayUrl(url: string | null): void {
  try {
    if (!url) {
      window.localStorage.removeItem(GATEWAY_URL_STORAGE_KEY);
      return;
    }
    const normalized = normalizeGatewayBaseUrl(url);
    if (!normalized) {
      window.localStorage.removeItem(GATEWAY_URL_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(GATEWAY_URL_STORAGE_KEY, normalized);
  } catch {
    // Ignore storage failures (for example restricted browsing contexts).
  }
}

function createTimeoutSignal(outerSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => {
    controller.abort(new DOMException("Gateway health probe timed out", "TimeoutError"));
  }, HEALTH_TIMEOUT_MS);

  const onOuterAbort = () => {
    controller.abort(outerSignal?.reason);
  };

  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason);
    } else {
      outerSignal.addEventListener("abort", onOuterAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      globalThis.clearTimeout(timeoutId);
      outerSignal?.removeEventListener("abort", onOuterAbort);
    },
  };
}

/**
 * Probes `{baseUrl}/healthz`. Requires `2xx`, a JSON content-type, and
 * `status === "ok"` so an SPA `text/html` fallback is rejected cleanly.
 */
export async function probeGatewayHealth(
  baseUrl: string,
  signal?: AbortSignal,
): Promise<HealthResponse | null> {
  const normalized = normalizeGatewayBaseUrl(baseUrl);
  if (!normalized || signal?.aborted) {
    return null;
  }
  if (
    typeof window !== "undefined" &&
    !isAllowedGatewayUrlForOrigin(normalized, window.location.protocol)
  ) {
    return null;
  }

  const { signal: probeSignal, cleanup } = createTimeoutSignal(signal);
  try {
    const res = await fetch(`${normalized}/healthz`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: probeSignal,
    });
    if (!res.ok) {
      return null;
    }
    const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
    if (!contentType.includes("application/json")) {
      return null;
    }
    const body: unknown = await res.json();
    if (typeof body !== "object" || body === null) {
      return null;
    }
    const status = "status" in body ? body.status : undefined;
    if (status !== "ok") {
      return null;
    }
    const guideParseErrors =
      "guideParseErrors" in body && typeof body.guideParseErrors === "number"
        ? body.guideParseErrors
        : undefined;
    return guideParseErrors === undefined ? { status: "ok" } : { status: "ok", guideParseErrors };
  } catch {
    return null;
  } finally {
    cleanup();
  }
}

/**
 * Discovers a reachable Live TV gateway in priority order:
 * 1. Same-origin `/livetv`
 * 2. Plain HTTP LAN port `http://<hostname>:8996/livetv` (only on `http:` pages)
 * 3. Saved device-local override (only if protocol-allowed)
 */
export async function discoverGatewayBaseUrl(
  signal?: AbortSignal,
): Promise<DiscoveredGateway | null> {
  if (typeof window === "undefined") {
    return null;
  }

  const candidates: DiscoveredGateway[] = [];
  const seen = new Set<string>();
  const addCandidate = (rawUrl: string | null, source: GatewayDiscoverySource) => {
    if (!rawUrl) {
      return;
    }
    const normalized = normalizeGatewayBaseUrl(rawUrl);
    if (!normalized || seen.has(normalized)) {
      return;
    }
    if (!isAllowedGatewayUrlForOrigin(normalized, window.location.protocol)) {
      return;
    }
    seen.add(normalized);
    candidates.push({ baseUrl: normalized, source });
  };

  addCandidate(`${window.location.origin}/livetv`, "same-origin");

  if (window.location.protocol === "http:") {
    addCandidate(`http://${window.location.hostname}:8996/livetv`, "lan-port");
  }

  addCandidate(getSavedGatewayUrl(), "saved");

  for (const candidate of candidates) {
    if (signal?.aborted) {
      return null;
    }
    const health = await probeGatewayHealth(candidate.baseUrl, signal);
    if (health) {
      return candidate;
    }
  }

  return null;
}

/**
 * Resolves a channel logo or media URL returned by the gateway against
 * `baseUrl` without duplicating the gateway's path prefix (such as `/livetv`).
 */
export function resolveGatewayMediaUrl(
  baseUrl: string,
  rawPathOrUrl: string | null | undefined,
): string | null {
  const trimmed = rawPathOrUrl?.trim();
  if (!trimmed) {
    return null;
  }

  const normalizedBase = normalizeGatewayBaseUrl(baseUrl);
  if (!normalizedBase) {
    return null;
  }

  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  }

  const base = new URL(normalizedBase);
  const basePath = base.pathname.replace(/\/+$/, "");

  if (trimmed.startsWith("/")) {
    if (basePath && (trimmed === basePath || trimmed.startsWith(`${basePath}/`))) {
      return `${base.origin}${trimmed}`;
    }
    if (trimmed.startsWith("/api/")) {
      return `${base.origin}${basePath}${trimmed}`;
    }
    return `${base.origin}${trimmed}`;
  }

  return `${base.origin}${basePath}/${trimmed}`;
}
