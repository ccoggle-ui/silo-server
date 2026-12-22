// SPDX-License-Identifier: AGPL-3.0-or-later
import { type ReactNode } from "react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Profile, User } from "@/api/types";
import type { ChannelDto, StreamIssuanceResponse } from "../api/types";
import { liveTvKeys } from "../api/queries";

const mockIssueHlsStream =
  vi.fn<
    (baseUrl: string, channelId: number, variant?: string) => Promise<StreamIssuanceResponse>
  >();
const mockDeleteHlsSession =
  vi.fn<(hlsUrl: string, options?: { keepalive?: boolean }) => Promise<boolean>>();
const mockClearGatewayEtagCache = vi.fn<() => void>();

const mockWatchStopPlayback = vi.fn<() => void>();
const mockAudiobookStopPlayback = vi.fn<() => void>();

let mockWatchRequest: unknown = null;
let mockAudiobookRequest: unknown = null;
let mockAuthState: { user: User | null; isImpersonating: boolean } = {
  user: null,
  isImpersonating: false,
};
let mockProfileState: { profile: Profile | null } = {
  profile: null,
};

vi.mock("../api/gatewayClient", async () => {
  const actual =
    await vi.importActual<typeof import("../api/gatewayClient")>("../api/gatewayClient");
  return {
    ...actual,
    issueHlsStream: (...args: Parameters<typeof mockIssueHlsStream>) => mockIssueHlsStream(...args),
    deleteHlsSession: (...args: Parameters<typeof mockDeleteHlsSession>) =>
      mockDeleteHlsSession(...args),
    clearGatewayEtagCache: () => mockClearGatewayEtagCache(),
  };
});

vi.mock("@/playback/watchPlaybackContext", () => ({
  useWatchPlaybackController: () => ({
    state: { request: mockWatchRequest },
    stopPlayback: mockWatchStopPlayback,
  }),
}));

vi.mock("@/pages/audiobooks/player/audiobookPlaybackContext", () => ({
  useAudiobookPlaybackController: () => ({
    activeRequest: mockAudiobookRequest,
    stopPlayback: mockAudiobookStopPlayback,
  }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useOptionalAuth: () => mockAuthState,
}));

vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => mockProfileState,
}));

import { LiveTvPlaybackProvider, useLiveTvPlayback } from "../player/LiveTvPlaybackContext";

const BASE_URL = "https://tv.example.com/livetv";

const CHANNEL_1: ChannelDto = {
  id: 1,
  number: 201,
  name: "Channel One",
  groupId: 10,
};

const CHANNEL_2: ChannelDto = {
  id: 2,
  number: 202,
  name: "Channel Two",
  groupId: 10,
};

function makeUser(id = 1): User {
  return {
    id,
    username: "viewer",
    email: "viewer@example.com",
    role: "user",
    permissions: [],
    download_allowed: false,
  };
}

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: "profile-adult",
    name: "Adult",
    avatar: "",
    has_pin: false,
    is_child: false,
    is_primary: true,
    max_content_rating: "",
    max_advisory_age: null,
    require_advisory_age: false,
    quality_preference: "auto",
    language: "en",
    subtitle_language: "en",
    subtitle_mode: "off",
    auto_skip_intro: false,
    auto_skip_credits: false,
    library_restrictions_enabled: false,
    allowed_library_ids: null,
    max_playback_quality: "original",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function futureIso(hoursAhead: number): string {
  return new Date(Date.now() + hoursAhead * 3_600_000).toISOString();
}

function createWrapper(queryClient: QueryClient) {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={queryClient}>
        <LiveTvPlaybackProvider>{children}</LiveTvPlaybackProvider>
      </QueryClientProvider>
    );
  };
}

describe("LiveTvPlaybackContext", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    mockWatchRequest = null;
    mockAudiobookRequest = null;
    mockAuthState = { user: makeUser(), isImpersonating: false };
    mockProfileState = { profile: makeProfile() };
    mockDeleteHlsSession.mockResolvedValue(true);
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
  });

  afterEach(() => {
    queryClient.clear();
  });

  it("awaits DELETE of the previous HLS session before issuing POST for the next channel", async () => {
    const deleteDeferred = deferred<boolean>();
    const events: string[] = [];

    mockIssueHlsStream.mockImplementation(async (_baseUrl, channelId) => {
      events.push(`post:${channelId}`);
      return {
        url: `${BASE_URL}/hls/token-${channelId}/master.m3u8`,
        expiresAt: futureIso(8),
        variant: "source",
      };
    });

    mockDeleteHlsSession.mockImplementation(async (url) => {
      events.push(`delete:start:${url}`);
      const ok = await deleteDeferred.promise;
      events.push(`delete:done:${url}`);
      return ok;
    });

    const { result } = renderHook(() => useLiveTvPlayback(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await result.current.tuneChannel(BASE_URL, CHANNEL_1);
    });

    expect(result.current.hlsUrl).toBe(`${BASE_URL}/hls/token-1/master.m3u8`);
    expect(events).toEqual(["post:1"]);

    let switchPromise!: Promise<void>;
    act(() => {
      switchPromise = result.current.tuneChannel(BASE_URL, CHANNEL_2);
    });

    // DELETE has started, POST for channel 2 must NOT have fired yet.
    await waitFor(() => {
      expect(mockDeleteHlsSession).toHaveBeenCalledTimes(1);
    });
    expect(mockDeleteHlsSession).toHaveBeenCalledWith(
      `${BASE_URL}/hls/token-1/master.m3u8`,
      undefined,
    );
    expect(mockIssueHlsStream).toHaveBeenCalledTimes(1);

    await act(async () => {
      deleteDeferred.resolve(true);
      await switchPromise;
    });

    expect(events).toEqual([
      "post:1",
      `delete:start:${BASE_URL}/hls/token-1/master.m3u8`,
      `delete:done:${BASE_URL}/hls/token-1/master.m3u8`,
      "post:2",
    ]);
    expect(result.current.channel?.id).toBe(2);
    expect(result.current.lastChannelId).toBe(1);
    expect(result.current.hlsUrl).toBe(`${BASE_URL}/hls/token-2/master.m3u8`);
  });

  it("waits for the outgoing DELETE when playback stops right after a channel change", async () => {
    mockIssueHlsStream.mockResolvedValue({
      url: `${BASE_URL}/hls/token-1/master.m3u8`,
      expiresAt: futureIso(8),
      variant: "source",
    });
    const deleteDeferred = deferred<boolean>();
    mockDeleteHlsSession.mockReturnValue(deleteDeferred.promise);
    const { result } = renderHook(() => useLiveTvPlayback(), {
      wrapper: createWrapper(queryClient),
    });
    await act(async () => {
      await result.current.tuneChannel(BASE_URL, CHANNEL_1);
    });

    let stopped = false;
    await act(async () => {
      void result.current.tuneChannel(BASE_URL, CHANNEL_2);
      void result.current.stopPlayback().then(() => {
        stopped = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(mockDeleteHlsSession).toHaveBeenCalledTimes(1);
    expect(stopped).toBe(false);

    await act(async () => {
      deleteDeferred.resolve(true);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(stopped).toBe(true);
    expect(mockIssueHlsStream).toHaveBeenCalledTimes(1);
  });

  it("replaces the stream session after a 503, freeing the old slot first", async () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      mockIssueHlsStream.mockImplementation(async () => {
        calls.push("post");
        const token = calls.filter((call) => call === "post").length;
        return {
          url: `${BASE_URL}/hls/token-${token}/master.m3u8`,
          expiresAt: futureIso(8),
          variant: "source",
        };
      });
      mockDeleteHlsSession.mockImplementation(async (url: string) => {
        calls.push(`delete ${url}`);
        return true;
      });
      const { result } = renderHook(() => useLiveTvPlayback(), {
        wrapper: createWrapper(queryClient),
      });
      await act(async () => {
        await result.current.tuneChannel(BASE_URL, CHANNEL_1);
      });
      act(() => {
        result.current.reportPlaybackFailure({ kind: "UNAVAILABLE", status: 503 });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(3_000);
      });

      expect(calls).toEqual(["post", `delete ${BASE_URL}/hls/token-1/master.m3u8`, "post"]);
      expect(result.current.hlsUrl).toBe(`${BASE_URL}/hls/token-2/master.m3u8`);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(["resolves", "rejects"])(
    "waits to tune until a registered slot release %s",
    async (outcome) => {
      mockIssueHlsStream.mockResolvedValue({
        url: `${BASE_URL}/hls/token-1/master.m3u8`,
        expiresAt: futureIso(8),
        variant: "source",
      });
      const release = deferred<boolean>();
      const { result } = renderHook(() => useLiveTvPlayback(), {
        wrapper: createWrapper(queryClient),
      });

      let tunePromise!: Promise<void>;
      await act(async () => {
        result.current.registerPendingSlotRelease(release.promise);
        tunePromise = result.current.tuneChannel(BASE_URL, CHANNEL_1);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(mockIssueHlsStream).not.toHaveBeenCalled();

      await act(async () => {
        if (outcome === "resolves") {
          release.resolve(true);
        } else {
          release.reject(new Error("offline"));
        }
        await tunePromise;
      });
      expect(mockIssueHlsStream).toHaveBeenCalledTimes(1);
      expect(result.current.hlsUrl).toBe(`${BASE_URL}/hls/token-1/master.m3u8`);
    },
  );

  it("immediately deletes an orphaned stream URL when stopPlayback runs during in-flight issuance", async () => {
    const issueDeferred = deferred<StreamIssuanceResponse>();
    mockIssueHlsStream.mockReturnValue(issueDeferred.promise);

    const { result } = renderHook(() => useLiveTvPlayback(), {
      wrapper: createWrapper(queryClient),
    });

    let tunePromise!: Promise<void>;
    act(() => {
      tunePromise = result.current.tuneChannel(BASE_URL, CHANNEL_1);
    });

    await waitFor(() => {
      expect(mockIssueHlsStream).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      await result.current.stopPlayback();
    });

    expect(result.current.status).toBe("idle");
    expect(result.current.hlsUrl).toBeNull();

    await act(async () => {
      issueDeferred.resolve({
        url: `${BASE_URL}/hls/orphan/master.m3u8`,
        expiresAt: futureIso(8),
        variant: "source",
      });
      await tunePromise;
    });

    expect(mockDeleteHlsSession).toHaveBeenCalledWith(`${BASE_URL}/hls/orphan/master.m3u8`);
    expect(result.current.status).toBe("idle");
    expect(result.current.hlsUrl).toBeNull();
  });

  it("deletes a stream issued after the session was suspended, before resuming", async () => {
    const issueDeferred = deferred<StreamIssuanceResponse>();
    const events: string[] = [];
    mockIssueHlsStream.mockImplementationOnce(() => issueDeferred.promise);
    mockIssueHlsStream.mockImplementationOnce(async () => {
      events.push("post");
      return {
        url: `${BASE_URL}/hls/resumed/master.m3u8`,
        expiresAt: futureIso(8),
        variant: "p720_60",
      };
    });
    mockDeleteHlsSession.mockImplementation(async (url) => {
      events.push(`delete:${url}`);
      return true;
    });

    const { result } = renderHook(() => useLiveTvPlayback(), {
      wrapper: createWrapper(queryClient),
    });
    act(() => {
      void result.current.tuneChannel(BASE_URL, CHANNEL_1, { variantOverride: "p720_60" });
    });
    await waitFor(() => expect(mockIssueHlsStream).toHaveBeenCalledTimes(1));

    await act(async () => {
      await result.current.suspendPlayback();
    });
    expect(result.current.status).toBe("suspended");
    expect(result.current.channel?.id).toBe(1);

    let resumePromise!: Promise<void>;
    act(() => {
      resumePromise = result.current.ensureChannelTuned(BASE_URL, CHANNEL_1);
    });
    await act(async () => {
      issueDeferred.resolve({
        url: `${BASE_URL}/hls/orphan/master.m3u8`,
        expiresAt: futureIso(8),
        variant: "p720_60",
      });
      await resumePromise;
    });

    expect(events).toEqual([`delete:${BASE_URL}/hls/orphan/master.m3u8`, "post"]);
    expect(mockIssueHlsStream).toHaveBeenLastCalledWith(BASE_URL, 1, "p720_60");
    expect(result.current.hlsUrl).toBe(`${BASE_URL}/hls/resumed/master.m3u8`);
  });

  it("arbitrates mutually exclusively with VOD and audiobook playback", async () => {
    mockWatchRequest = { contentId: "existing-movie" };
    mockAudiobookRequest = { audiobookId: "existing-book" };
    mockIssueHlsStream.mockResolvedValue({
      url: `${BASE_URL}/hls/token-1/master.m3u8`,
      expiresAt: futureIso(8),
      variant: "source",
    });

    const { result, rerender } = renderHook(() => useLiveTvPlayback(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await result.current.tuneChannel(BASE_URL, CHANNEL_1);
      result.current.reportPlaybackPlaying();
    });

    expect(mockWatchStopPlayback).toHaveBeenCalledTimes(1);
    expect(mockAudiobookStopPlayback).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe("playing");

    // Simulate VOD playback starting while Live TV is active.
    mockWatchRequest = { contentId: "movie-42" };
    rerender();

    await waitFor(() => {
      expect(mockDeleteHlsSession).toHaveBeenCalledWith(
        `${BASE_URL}/hls/token-1/master.m3u8`,
        undefined,
      );
      expect(result.current.status).toBe("idle");
      expect(result.current.hlsUrl).toBeNull();
    });
  });

  it("does not stop watch or audiobook playback when neither is active during tune", async () => {
    mockWatchRequest = null;
    mockAudiobookRequest = null;
    mockIssueHlsStream.mockResolvedValue({
      url: `${BASE_URL}/hls/token-1/master.m3u8`,
      expiresAt: futureIso(8),
      variant: "source",
    });

    const { result } = renderHook(() => useLiveTvPlayback(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await result.current.tuneChannel(BASE_URL, CHANNEL_1);
    });

    expect(mockWatchStopPlayback).not.toHaveBeenCalled();
    expect(mockAudiobookStopPlayback).not.toHaveBeenCalled();
  });

  it("steps down source -> aac on AUDIO_CODEC_UNSUPPORTED, deletes old URL first, and resolves with status tuning", async () => {
    vi.useFakeTimers();
    const events: string[] = [];

    try {
      mockIssueHlsStream.mockImplementation(async (_baseUrl, channelId, variant) => {
        events.push(`post:${channelId}:${variant}`);
        return {
          url: `${BASE_URL}/hls/token-${variant}/master.m3u8`,
          expiresAt: futureIso(8),
          variant: variant ?? "source",
        };
      });

      mockDeleteHlsSession.mockImplementation(async (url) => {
        events.push(`delete:${url}`);
        return true;
      });

      const { result } = renderHook(() => useLiveTvPlayback(), {
        wrapper: createWrapper(queryClient),
      });

      await act(async () => {
        await result.current.tuneChannel(BASE_URL, CHANNEL_1);
        result.current.reportPlaybackPlaying();
      });

      expect(result.current.activeVariant).toBe("source");
      expect(result.current.status).toBe("playing");

      act(() => {
        result.current.reportPlaybackFailure({
          kind: "AUDIO_CODEC_UNSUPPORTED",
          reason: "bufferAddCodecError",
        });
      });

      expect(result.current.status).toBe("retrying");
      expect(result.current.retryInfo?.nextVariant).toBe("aac");

      await act(async () => {
        await vi.advanceTimersByTimeAsync(750);
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(events).toEqual([
        "post:1:source",
        `delete:${BASE_URL}/hls/token-source/master.m3u8`,
        "post:1:aac",
      ]);
      expect(result.current.status).toBe("tuning");
      expect(result.current.activeVariant).toBe("aac");
      expect(result.current.hlsUrl).toBe(`${BASE_URL}/hls/token-aac/master.m3u8`);
      expect(result.current.retryInfo?.nextVariant).toBe("aac");
    } finally {
      vi.useRealTimers();
    }
  });

  it("serializes rapid zapping so Channel 2 waits for Channel 1 POST and orphan DELETE", async () => {
    const post1Deferred = deferred<StreamIssuanceResponse>();
    const delete1Deferred = deferred<boolean>();
    const events: string[] = [];

    mockIssueHlsStream.mockImplementation((_baseUrl, channelId) => {
      events.push(`post:start:${channelId}`);
      if (channelId === 1) {
        return post1Deferred.promise;
      }
      return Promise.resolve({
        url: `${BASE_URL}/hls/token-2/master.m3u8`,
        expiresAt: futureIso(8),
        variant: "source",
      });
    });

    mockDeleteHlsSession.mockImplementation(async (url) => {
      events.push(`delete:start:${url}`);
      const ok = await delete1Deferred.promise;
      events.push(`delete:done:${url}`);
      return ok;
    });

    const { result } = renderHook(() => useLiveTvPlayback(), {
      wrapper: createWrapper(queryClient),
    });

    let tune1Promise!: Promise<void>;
    let tune2Promise!: Promise<void>;
    act(() => {
      tune1Promise = result.current.tuneChannel(BASE_URL, CHANNEL_1);
    });

    await waitFor(() => {
      expect(mockIssueHlsStream).toHaveBeenCalledTimes(1);
    });

    act(() => {
      tune2Promise = result.current.tuneChannel(BASE_URL, CHANNEL_2);
    });

    // POST 2 must not start while POST 1 is still in flight.
    await Promise.resolve();
    expect(mockIssueHlsStream).toHaveBeenCalledTimes(1);

    // Resolving POST 1 triggers orphan DELETE 1; POST 2 must still wait for DELETE 1.
    await act(async () => {
      post1Deferred.resolve({
        url: `${BASE_URL}/hls/token-1/master.m3u8`,
        expiresAt: futureIso(8),
        variant: "source",
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mockDeleteHlsSession).toHaveBeenCalledWith(`${BASE_URL}/hls/token-1/master.m3u8`);
    });
    expect(mockIssueHlsStream).toHaveBeenCalledTimes(1);

    await act(async () => {
      delete1Deferred.resolve(true);
      await Promise.all([tune1Promise, tune2Promise]);
    });

    expect(events).toEqual([
      "post:start:1",
      `delete:start:${BASE_URL}/hls/token-1/master.m3u8`,
      `delete:done:${BASE_URL}/hls/token-1/master.m3u8`,
      "post:start:2",
    ]);
    expect(result.current.channel?.id).toBe(2);
    expect(result.current.hlsUrl).toBe(`${BASE_URL}/hls/token-2/master.m3u8`);
  });

  it("deletes an orphaned stream URL if the provider unmounts while issuance is in flight", async () => {
    const issueDeferred = deferred<StreamIssuanceResponse>();
    mockIssueHlsStream.mockReturnValue(issueDeferred.promise);

    const { result, unmount } = renderHook(() => useLiveTvPlayback(), {
      wrapper: createWrapper(queryClient),
    });

    let tunePromise!: Promise<void>;
    act(() => {
      tunePromise = result.current.tuneChannel(BASE_URL, CHANNEL_1);
    });

    await waitFor(() => {
      expect(mockIssueHlsStream).toHaveBeenCalledTimes(1);
    });

    unmount();

    await act(async () => {
      issueDeferred.resolve({
        url: `${BASE_URL}/hls/unmount-orphan/master.m3u8`,
        expiresAt: futureIso(8),
        variant: "source",
      });
      await tunePromise;
    });

    expect(mockDeleteHlsSession).toHaveBeenCalledWith(`${BASE_URL}/hls/unmount-orphan/master.m3u8`);
  });

  it("tears down stream, liveTv queries, and gateway etag cache on profile switch or parental restriction", async () => {
    mockIssueHlsStream.mockResolvedValue({
      url: `${BASE_URL}/hls/token-1/master.m3u8`,
      expiresAt: futureIso(8),
      variant: "source",
    });

    queryClient.setQueryData(liveTvKeys.channels(BASE_URL), {
      etag: "etag-1",
      groups: [],
      channels: [CHANNEL_1],
    });
    expect(queryClient.getQueryData(liveTvKeys.channels(BASE_URL))).toBeDefined();

    const { result, rerender } = renderHook(() => useLiveTvPlayback(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await result.current.tuneChannel(BASE_URL, CHANNEL_1);
    });

    expect(result.current.hlsUrl).toBe(`${BASE_URL}/hls/token-1/master.m3u8`);

    // Switch to a child profile.
    mockProfileState = {
      profile: makeProfile({ id: "profile-child", name: "Kid", is_child: true }),
    };
    rerender();

    await waitFor(() => {
      expect(mockDeleteHlsSession).toHaveBeenCalledWith(
        `${BASE_URL}/hls/token-1/master.m3u8`,
        undefined,
      );
      expect(mockClearGatewayEtagCache).toHaveBeenCalledTimes(1);
      expect(queryClient.getQueryData(liveTvKeys.channels(BASE_URL))).toBeUndefined();
      expect(result.current.status).toBe("idle");
      expect(result.current.lastChannelId).toBeNull();
    });
  });

  it.each([
    [
      "impersonation",
      () => {
        mockAuthState = { user: makeUser(), isImpersonating: true };
      },
    ],
    [
      "sign-out",
      () => {
        mockAuthState = { user: null, isImpersonating: false };
      },
    ],
  ])("tears down stream and clears caches on %s", async (_label, applyTransition) => {
    mockIssueHlsStream.mockResolvedValue({
      url: `${BASE_URL}/hls/token-1/master.m3u8`,
      expiresAt: futureIso(8),
      variant: "source",
    });
    queryClient.setQueryData(liveTvKeys.channels(BASE_URL), {
      etag: "etag-1",
      groups: [],
      channels: [CHANNEL_1],
    });

    const { result, rerender } = renderHook(() => useLiveTvPlayback(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await result.current.tuneChannel(BASE_URL, CHANNEL_1);
    });

    applyTransition();
    rerender();

    await waitFor(() => {
      expect(mockDeleteHlsSession).toHaveBeenCalledWith(
        `${BASE_URL}/hls/token-1/master.m3u8`,
        undefined,
      );
      expect(mockClearGatewayEtagCache).toHaveBeenCalledTimes(1);
      expect(queryClient.getQueryData(liveTvKeys.channels(BASE_URL))).toBeUndefined();
      expect(result.current.status).toBe("idle");
      expect(result.current.lastChannelId).toBeNull();
    });
  });

  it("sends a keepalive DELETE on window pagehide during an active stream", async () => {
    mockIssueHlsStream.mockResolvedValue({
      url: `${BASE_URL}/hls/token-pagehide/master.m3u8`,
      expiresAt: futureIso(8),
      variant: "source",
    });

    const { result } = renderHook(() => useLiveTvPlayback(), {
      wrapper: createWrapper(queryClient),
    });

    await act(async () => {
      await result.current.tuneChannel(BASE_URL, CHANNEL_1);
    });

    act(() => {
      window.dispatchEvent(new Event("pagehide"));
    });

    expect(mockDeleteHlsSession).toHaveBeenCalledTimes(1);
    expect(mockDeleteHlsSession).toHaveBeenCalledWith(
      `${BASE_URL}/hls/token-pagehide/master.m3u8`,
      { keepalive: true },
    );
  });
});
