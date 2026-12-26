// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  bootstrapAccessToken,
  captureSessionIdentity,
  getAccessToken,
  isSessionIdentityCurrent,
  refreshAuthentication,
} from "@/api/client";
import { isAllowedGatewayUrlForOrigin, normalizeGatewayBaseUrl } from "./discovery";
import type {
  ChannelOrderResponse,
  ChannelsResponse,
  FavoritesResponse,
  FollowedTeamDto,
  FollowsResponse,
  GatewayProblemBody,
  GuideChunkParams,
  GuideResponse,
  MeResponse,
  NowResponse,
  RecordingDto,
  RecordingPlayResponse,
  RecordingsResponse,
  RecordingVariant,
  RemindersResponse,
  ScheduleRecordingInput,
  SearchResponse,
  SportsCalendarParams,
  SportsCalendarResponse,
  SportsGameDetailResponse,
  SportsGameEnrichmentResponse,
  SportsLiveResponse,
  SportsScheduleParams,
  SportsScheduleResponse,
  SportsTeamPageResponse,
  SportsTeamsResponse,
  StreamIssuanceResponse,
  StreamVariant,
  UserReminderDto,
} from "./types";

const MAX_GUIDE_CHUNK_CHANNELS = 400;
const MAX_ETAG_CACHE_ENTRIES = 32;

interface CachedEtagEntry {
  etag: string;
  data: unknown;
}

const etagCache = new Map<string, CachedEtagEntry>();

function setCachedEtag(key: string, entry: CachedEtagEntry): void {
  if (etagCache.has(key)) {
    etagCache.delete(key);
  } else if (etagCache.size >= MAX_ETAG_CACHE_ENTRIES) {
    const oldestKey = etagCache.keys().next().value;
    if (oldestKey !== undefined) {
      etagCache.delete(oldestKey);
    }
  }
  etagCache.set(key, entry);
}

export function clearGatewayEtagCache(): void {
  etagCache.clear();
}

export class GatewayProblemError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly reason?: string;
  readonly detail?: string;
  readonly retryAfterMs?: number;

  constructor(init: {
    status: number;
    message?: string;
    code?: string;
    reason?: string;
    detail?: string;
    retryAfterMs?: number;
  }) {
    const message =
      init.message ??
      init.detail ??
      init.reason ??
      init.code ??
      `Live TV gateway returned HTTP ${init.status}`;
    super(message);
    this.name = "GatewayProblemError";
    this.status = init.status;
    this.code = init.code;
    this.reason = init.reason;
    this.detail = init.detail;
    this.retryAfterMs = init.retryAfterMs;
  }
}

export class GatewayUnreachableError extends Error {
  override readonly cause?: unknown;

  constructor(message = "Live TV gateway is unreachable", cause?: unknown) {
    super(message);
    this.name = "GatewayUnreachableError";
    this.cause = cause;
  }
}

function requireNormalizedBaseUrl(baseUrl: string): string {
  const normalized = normalizeGatewayBaseUrl(baseUrl);
  if (!normalized) {
    throw new GatewayUnreachableError("Invalid Live TV gateway URL");
  }
  if (
    typeof window !== "undefined" &&
    !isAllowedGatewayUrlForOrigin(normalized, window.location.protocol)
  ) {
    throw new GatewayUnreachableError(
      "Insecure HTTP Live TV gateway URL is blocked from an HTTPS page",
    );
  }
  return normalized;
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  const raw = headerValue?.trim();
  if (!raw) {
    return undefined;
  }
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return undefined;
  }
  return Math.round(seconds * 1_000);
}

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) {
    return true;
  }
  return error instanceof DOMException && error.name === "AbortError";
}

function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

async function parseProblemError(res: Response): Promise<GatewayProblemError> {
  const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
  let body: GatewayProblemBody | null = null;
  try {
    const contentType = res.headers.get("content-type")?.toLowerCase() ?? "";
    if (contentType.includes("json")) {
      const parsed: unknown = await res.json();
      if (isJsonRecord(parsed)) {
        body = {
          type: typeof parsed.type === "string" ? parsed.type : undefined,
          title: typeof parsed.title === "string" ? parsed.title : undefined,
          status: typeof parsed.status === "number" ? parsed.status : undefined,
          detail: typeof parsed.detail === "string" ? parsed.detail : undefined,
          code: typeof parsed.code === "string" ? parsed.code : undefined,
          reason: typeof parsed.reason === "string" ? parsed.reason : undefined,
        };
      }
    }
  } catch {
    body = null;
  }

  return new GatewayProblemError({
    status: res.status,
    message: body?.detail ?? body?.title ?? body?.reason ?? body?.code,
    code: body?.code,
    reason: body?.reason,
    detail: body?.detail,
    retryAfterMs,
  });
}

async function resolveBearerToken(): Promise<string | null> {
  const existing = getAccessToken();
  if (existing) {
    return existing;
  }
  const restored = await bootstrapAccessToken();
  if (!restored) {
    return null;
  }
  return getAccessToken();
}

interface GatewayRequestOptions {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  useEtagCache?: boolean;
}

async function executeGatewayRequest<T>(
  baseUrl: string,
  path: string,
  options: GatewayRequestOptions = {},
): Promise<T> {
  const normalizedBase = requireNormalizedBaseUrl(baseUrl);
  const url = `${normalizedBase}${path}`;
  const method = options.method ?? "GET";

  const initialToken = await resolveBearerToken();
  if (!initialToken) {
    throw new GatewayProblemError({
      status: 401,
      code: "authentication_required",
      message: "Sign in to Silo before accessing Live TV.",
    });
  }

  const snapshot = captureSessionIdentity();
  const cacheKey = options.useEtagCache
    ? `${snapshot.authContextVersion}|${normalizedBase}|${path}`
    : null;
  const cached = cacheKey ? etagCache.get(cacheKey) : undefined;

  const send = async (token: string): Promise<Response> => {
    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      ...options.headers,
    };
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (cached) {
      headers["If-None-Match"] = cached.etag;
    }

    try {
      return await fetch(url, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: options.signal,
      });
    } catch (error: unknown) {
      if (isAbortError(error, options.signal)) {
        throw error;
      }
      throw new GatewayUnreachableError(undefined, error);
    }
  };

  let res = await send(initialToken);

  if (res.status === 401 && isSessionIdentityCurrent(snapshot)) {
    const refreshed = await refreshAuthentication();
    const refreshedToken = getAccessToken();
    if (refreshed && refreshedToken && isSessionIdentityCurrent(snapshot)) {
      res = await send(refreshedToken);
    }
  }

  if (res.status === 304 && cached) {
    return cached.data as T;
  }

  if (!res.ok) {
    throw await parseProblemError(res);
  }

  if (res.status === 204) {
    return undefined as T;
  }

  const data: T = await res.json();

  if (cacheKey && isSessionIdentityCurrent(snapshot)) {
    const headerEtag = res.headers.get("etag")?.trim();
    const bodyEtag = isJsonRecord(data) && typeof data.etag === "string" ? data.etag.trim() : "";
    const etag = headerEtag || bodyEtag;
    if (etag) {
      setCachedEtag(cacheKey, { etag, data });
    }
  }

  return data;
}

function buildQuerySuffix(params: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") {
      query.set(key, String(value));
    }
  }
  return query.size > 0 ? `?${query.toString()}` : "";
}

export function fetchMe(baseUrl: string, signal?: AbortSignal): Promise<MeResponse> {
  return executeGatewayRequest<MeResponse>(baseUrl, "/api/v1/me", { signal });
}

export function fetchChannels(baseUrl: string, signal?: AbortSignal): Promise<ChannelsResponse> {
  return executeGatewayRequest<ChannelsResponse>(baseUrl, "/api/v1/channels", {
    signal,
    useEtagCache: true,
  });
}

export function fetchGuideChunk(
  baseUrl: string,
  params: GuideChunkParams,
  signal?: AbortSignal,
): Promise<GuideResponse> {
  if (params.channelIds.length > MAX_GUIDE_CHUNK_CHANNELS) {
    return Promise.reject(
      new Error(`Guide chunk requests are limited to ${MAX_GUIDE_CHUNK_CHANNELS} channels.`),
    );
  }

  const query = new URLSearchParams({
    start: params.start,
    end: params.end,
  });
  if (params.channelIds.length > 0) {
    query.set("channelIds", params.channelIds.join(","));
  }

  return executeGatewayRequest<GuideResponse>(baseUrl, `/api/v1/guide?${query.toString()}`, {
    signal,
    useEtagCache: true,
  });
}

export function fetchNow(
  baseUrl: string,
  channelIds?: number[],
  signal?: AbortSignal,
): Promise<NowResponse> {
  const query = new URLSearchParams();
  if (channelIds && channelIds.length > 0) {
    query.set("channelIds", channelIds.join(","));
  }
  const suffix = query.size > 0 ? `?${query.toString()}` : "";
  return executeGatewayRequest<NowResponse>(baseUrl, `/api/v1/now${suffix}`, { signal });
}

export function searchLiveTv(
  baseUrl: string,
  queryText: string,
  limit?: number,
  signal?: AbortSignal,
): Promise<SearchResponse> {
  const query = new URLSearchParams({ q: queryText });
  if (limit !== undefined) {
    query.set("limit", String(limit));
  }
  return executeGatewayRequest<SearchResponse>(baseUrl, `/api/v1/search?${query.toString()}`, {
    signal,
  });
}

export function fetchFavorites(baseUrl: string, signal?: AbortSignal): Promise<FavoritesResponse> {
  return executeGatewayRequest<FavoritesResponse>(baseUrl, "/api/v1/me/favorites", { signal });
}

export function saveFavorites(
  baseUrl: string,
  channelIds: string[],
  etag?: string,
): Promise<FavoritesResponse> {
  return executeGatewayRequest<FavoritesResponse>(baseUrl, "/api/v1/me/favorites", {
    method: "PUT",
    headers: etag ? { "If-Match": etag } : undefined,
    body: { channelIds },
  });
}

export function fetchChannelOrder(
  baseUrl: string,
  signal?: AbortSignal,
): Promise<ChannelOrderResponse> {
  return executeGatewayRequest<ChannelOrderResponse>(baseUrl, "/api/v1/me/channel-order", {
    signal,
  });
}

export function saveChannelOrder(
  baseUrl: string,
  channelIds: string[],
  etag?: string,
): Promise<ChannelOrderResponse> {
  return executeGatewayRequest<ChannelOrderResponse>(baseUrl, "/api/v1/me/channel-order", {
    method: "PUT",
    headers: etag ? { "If-Match": etag } : undefined,
    body: { channelIds },
  });
}

export function fetchReminders(baseUrl: string, signal?: AbortSignal): Promise<RemindersResponse> {
  return executeGatewayRequest<RemindersResponse>(baseUrl, "/api/v1/me/reminders", { signal });
}

export function createReminder(
  baseUrl: string,
  input: UserReminderDto,
  etag?: string,
): Promise<RemindersResponse> {
  return executeGatewayRequest<RemindersResponse>(baseUrl, "/api/v1/me/reminders", {
    method: "POST",
    headers: etag ? { "If-Match": etag } : undefined,
    body: input,
  });
}

export function deleteReminder(
  baseUrl: string,
  kind: string,
  refId: string,
): Promise<RemindersResponse> {
  const query = new URLSearchParams({ kind, refId });
  return executeGatewayRequest<RemindersResponse>(
    baseUrl,
    `/api/v1/me/reminders?${query.toString()}`,
    { method: "DELETE" },
  );
}

export function fetchFollows(baseUrl: string, signal?: AbortSignal): Promise<FollowsResponse> {
  return executeGatewayRequest<FollowsResponse>(baseUrl, "/api/v1/me/follows", { signal });
}

export function addFollow(
  baseUrl: string,
  follow: FollowedTeamDto,
  etag?: string,
): Promise<FollowsResponse> {
  return executeGatewayRequest<FollowsResponse>(baseUrl, "/api/v1/me/follows", {
    method: "POST",
    headers: etag ? { "If-Match": etag } : undefined,
    body: { teamKey: follow.teamKey, league: follow.league },
  });
}

export function removeFollow(
  baseUrl: string,
  follow: FollowedTeamDto,
  etag?: string,
): Promise<FollowsResponse> {
  const query = new URLSearchParams({ teamKey: follow.teamKey, league: follow.league });
  return executeGatewayRequest<FollowsResponse>(baseUrl, `/api/v1/me/follows?${query.toString()}`, {
    method: "DELETE",
    headers: etag ? { "If-Match": etag } : undefined,
  });
}

export function fetchSportsSchedule(
  baseUrl: string,
  params: SportsScheduleParams,
  signal?: AbortSignal,
): Promise<SportsScheduleResponse> {
  return executeGatewayRequest<SportsScheduleResponse>(
    baseUrl,
    `/api/v1/sports/schedule${buildQuerySuffix({
      date: params.date,
      from: params.from,
      days: params.days,
      tz: params.tz,
      league: params.league,
    })}`,
    { signal },
  );
}

export function fetchSportsLive(
  baseUrl: string,
  tz?: string,
  signal?: AbortSignal,
): Promise<SportsLiveResponse> {
  return executeGatewayRequest<SportsLiveResponse>(
    baseUrl,
    `/api/v1/sports/live${buildQuerySuffix({ tz })}`,
    { signal },
  );
}

export function fetchSportsCalendar(
  baseUrl: string,
  params: SportsCalendarParams,
  signal?: AbortSignal,
): Promise<SportsCalendarResponse> {
  return executeGatewayRequest<SportsCalendarResponse>(
    baseUrl,
    `/api/v1/sports/calendar${buildQuerySuffix({
      from: params.from,
      to: params.to,
      tz: params.tz,
    })}`,
    { signal },
  );
}

export function fetchSportsGameDetail(
  baseUrl: string,
  gameId: string,
  tz?: string,
  signal?: AbortSignal,
): Promise<SportsGameDetailResponse> {
  return executeGatewayRequest<SportsGameDetailResponse>(
    baseUrl,
    `/api/v1/sports/games/${encodeURIComponent(gameId)}${buildQuerySuffix({ tz })}`,
    { signal },
  );
}

export function fetchSportsGameEnrichment(
  baseUrl: string,
  gameId: string,
  signal?: AbortSignal,
): Promise<SportsGameEnrichmentResponse> {
  return executeGatewayRequest<SportsGameEnrichmentResponse>(
    baseUrl,
    `/api/v1/sports/games/${encodeURIComponent(gameId)}/enrichment`,
    { signal },
  );
}

export function fetchSportsTeams(
  baseUrl: string,
  signal?: AbortSignal,
): Promise<SportsTeamsResponse> {
  return executeGatewayRequest<SportsTeamsResponse>(baseUrl, "/api/v1/sports/teams", { signal });
}

export function fetchSportsTeam(
  baseUrl: string,
  league: string,
  teamId: string,
  tz?: string,
  signal?: AbortSignal,
): Promise<SportsTeamPageResponse> {
  return executeGatewayRequest<SportsTeamPageResponse>(
    baseUrl,
    `/api/v1/sports/teams/${encodeURIComponent(league)}/${encodeURIComponent(teamId)}${buildQuerySuffix({ tz })}`,
    { signal },
  );
}

export function fetchRecordings(
  baseUrl: string,
  signal?: AbortSignal,
): Promise<RecordingsResponse> {
  return executeGatewayRequest<RecordingsResponse>(baseUrl, "/api/v1/recordings", { signal });
}

export function deleteRecording(baseUrl: string, recordingId: string): Promise<void> {
  return executeGatewayRequest<void>(
    baseUrl,
    `/api/v1/recordings/${encodeURIComponent(recordingId)}`,
    { method: "DELETE" },
  );
}

/** Ends a running recording and keeps what was captured. */
export function stopRecording(baseUrl: string, recordingId: string): Promise<RecordingDto> {
  return executeGatewayRequest<RecordingDto>(
    baseUrl,
    `/api/v1/recordings/${encodeURIComponent(recordingId)}/stop`,
    { method: "POST" },
  );
}

export function playRecording(
  baseUrl: string,
  recordingId: string,
  variant?: RecordingVariant,
): Promise<RecordingPlayResponse> {
  return executeGatewayRequest<RecordingPlayResponse>(
    baseUrl,
    `/api/v1/recordings/${encodeURIComponent(recordingId)}/play${buildQuerySuffix({ variant })}`,
    { method: "POST" },
  );
}

export function scheduleRecording(
  baseUrl: string,
  input: ScheduleRecordingInput,
): Promise<RecordingDto> {
  return executeGatewayRequest<RecordingDto>(baseUrl, "/api/v1/recordings", {
    method: "POST",
    body: input,
  });
}

export function issueHlsStream(
  baseUrl: string,
  channelId: number,
  variant?: StreamVariant,
): Promise<StreamIssuanceResponse> {
  const query = new URLSearchParams({ format: "hls" });
  if (variant && variant !== "source") {
    query.set("variant", variant);
  }
  return executeGatewayRequest<StreamIssuanceResponse>(
    baseUrl,
    `/api/v1/streams/${channelId}?${query.toString()}`,
    { method: "POST" },
  );
}

/**
 * Deletes an active HLS session directly using its self-authenticating token
 * URL (without an Authorization header). Swallows errors so unload cleanup
 * never throws.
 */
export async function deleteHlsSession(
  hlsUrl: string,
  options: { keepalive?: boolean } = {},
): Promise<boolean> {
  try {
    const res = await fetch(hlsUrl, {
      method: "DELETE",
      keepalive: Boolean(options.keepalive),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Releases a DVR HLS session's stream slot through its self-authenticating
 * playlist URL. Swallows errors like `deleteHlsSession`.
 */
export function deleteRecordingHlsSession(
  playlistUrl: string,
  options: { keepalive?: boolean } = {},
): Promise<boolean> {
  return deleteHlsSession(playlistUrl, options);
}
