// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, type InitialEntry } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GatewayProblemError } from "../api/gatewayClient";
import type { ChannelDto } from "../api/types";
import type { SportsTuneTarget } from "../sports/tuneOrder";

const { gateway, hlsInstances, FakeHls } = vi.hoisted(() => {
  const instances: InstanceType<typeof Hls>[] = [];
  class Hls {
    static Events = { MANIFEST_PARSED: "manifestParsed", ERROR: "hlsError" };
    static ErrorTypes = { MEDIA_ERROR: "mediaError", NETWORK_ERROR: "networkError" };
    static isSupported = () => true;
    readonly handlers = new Map<string, (event: string, data?: unknown) => void>();
    loadSource = vi.fn();
    destroy = vi.fn();
    constructor() {
      instances.push(this);
    }
    on(event: string, handler: (event: string, data?: unknown) => void) {
      this.handlers.set(event, handler);
    }
    attachMedia() {
      this.handlers.get("manifestParsed")?.("manifestParsed");
    }
  }
  return {
    gateway: {
      issueHlsStream: vi.fn(),
      deleteHlsSession: vi.fn(),
      fetchMe: vi.fn(),
      fetchChannels: vi.fn(),
      fetchNow: vi.fn(),
      fetchFavorites: vi.fn(),
      fetchChannelOrder: vi.fn(),
    },
    hlsInstances: instances,
    FakeHls: Hls,
  };
});

vi.mock("hls.js", () => ({ default: FakeHls }));
vi.mock("../api/gatewayClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/gatewayClient")>()),
  ...gateway,
}));
vi.mock("../api/discovery", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/discovery")>()),
  discoverGatewayBaseUrl: () =>
    Promise.resolve({ baseUrl: "https://tv.example.com/livetv", source: "same-origin" }),
}));
vi.mock("@/playback/watchPlaybackContext", () => ({
  useWatchPlaybackController: () => ({ state: { request: null }, stopPlayback: vi.fn() }),
}));
vi.mock("@/pages/audiobooks/player/audiobookPlaybackContext", () => ({
  useAudiobookPlaybackController: () => ({ activeRequest: null, stopPlayback: vi.fn() }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useOptionalAuth: () => ({ user: { id: 1 }, isImpersonating: false }),
}));
vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({
    profile: { id: "adult", is_child: false },
    hasSelectedProfile: true,
    isLoading: false,
  }),
}));

import { LiveTvWatchPage } from "../pages/LiveTvWatchPage";
import { LiveTvPlaybackProvider } from "../player/LiveTvPlaybackContext";
import { LiveTvPlaybackHostLoader } from "../player/LiveTvPlaybackHostLoader";
import { sportsWatchState } from "../player/sportsWatch";
import { watchGroupState } from "../player/watchGroup";

const CHANNELS: ChannelDto[] = [
  { id: 1, number: 201, name: "NHL 01", groupId: 10 },
  { id: 2, number: 202, name: "ESPN", groupId: 10 },
  { id: 3, number: 203, name: "MSG", groupId: 10 },
];

const TARGETS: SportsTuneTarget[] = [
  {
    channelId: "boxd:1",
    streamId: 1,
    name: "NHL 01",
    teamarr: true,
    source: "teamarr",
    confirmed: true,
  },
  {
    channelId: "boxd:2",
    streamId: 2,
    name: "ESPN",
    teamarr: false,
    source: "linear",
    confirmed: true,
  },
  {
    channelId: "boxd:3",
    streamId: 3,
    name: "MSG",
    teamarr: false,
    source: "team",
    confirmed: false,
  },
];

async function flush(ms = 0) {
  await act(async () => {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("LiveTvPlayer sports fallback and transcode limit suggestions", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse("2026-12-21T20:00:00Z") });
    vi.resetAllMocks();
    window.localStorage.clear();
    hlsInstances.length = 0;
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    let tokens = 0;
    gateway.issueHlsStream.mockImplementation(
      async (_baseUrl: string, _channelId: number, variant = "source") => {
        tokens += 1;
        return {
          url: `https://tv.example.com/hls/${tokens}`,
          expiresAt: new Date(Date.now() + 8 * 3_600_000).toISOString(),
          variant,
        };
      },
    );
    gateway.deleteHlsSession.mockResolvedValue(true);
    gateway.fetchMe.mockResolvedValue({ enabled: true, streamLimit: 2, features: [] });
    gateway.fetchChannels.mockResolvedValue({
      groups: [{ id: 10, name: "Sports", order: 0 }],
      channels: CHANNELS,
    });
    gateway.fetchFavorites.mockResolvedValue({ channelIds: [] });
    gateway.fetchChannelOrder.mockResolvedValue({ etag: "1", channelIds: [] });
    gateway.fetchNow.mockResolvedValue({ channels: {} });

    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
    Element.prototype.scrollTo = vi.fn();

    const playing = new WeakSet<HTMLMediaElement>();
    vi.spyOn(HTMLMediaElement.prototype, "paused", "get").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      return !playing.has(this);
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (
      this: HTMLMediaElement,
    ) {
      playing.add(this);
      fireEvent(this, new Event("playing"));
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(function (
      this: HTMLMediaElement,
    ) {
      playing.delete(this);
      fireEvent(this, new Event("pause"));
    });
  });

  afterEach(() => {
    queryClient.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  async function openWatch(entry: InitialEntry) {
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[entry]}>
          <LiveTvPlaybackProvider>
            <Routes>
              <Route path="/tv/watch/:channelId" element={<LiveTvWatchPage />} />
              <Route path="*" element={null} />
            </Routes>
            <LiveTvPlaybackHostLoader />
          </LiveTvPlaybackProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    for (let step = 0; step < 5; step += 1) {
      await flush(1);
    }
  }

  it("advances twice across game channels (503 -> 429 -> timeout) and offers nothing on the last channel", async () => {
    gateway.issueHlsStream.mockImplementation(async (_baseUrl: string, channelId: number) => {
      if (channelId === 1) {
        throw new GatewayProblemError({
          status: 503,
          message: "Unavailable",
          reason: "backend_unavailable",
        });
      }
      if (channelId === 2) {
        throw new GatewayProblemError({
          status: 429,
          message: "Limit",
          reason: "user_limit_reached",
        });
      }
      return {
        url: `https://tv.example.com/hls/ch-${channelId}`,
        expiresAt: new Date(Date.now() + 8 * 3_600_000).toISOString(),
        variant: "source",
      };
    });

    await openWatch({
      pathname: "/tv/watch/1",
      state: {
        ...watchGroupState(10),
        ...sportsWatchState("Rangers @ Devils", TARGETS, "boxd:1"),
      },
    });

    // 503 still runs its 3 automatic retries before giving up.
    expect(screen.queryByRole("button", { name: "Try ESPN" })).toBeNull();
    await flush(3_000);
    await flush(3_000);
    await flush(3_000);
    expect(gateway.issueHlsStream).toHaveBeenCalledTimes(4);

    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
    expect(screen.getByText("Back to Channels")).toBeInTheDocument();
    const tryEspn = screen.getByRole("button", { name: "Try ESPN" });

    // First advance: channel 1 -> channel 2 (which hits 429 immediately).
    fireEvent.click(tryEspn);
    await flush(10);

    expect(gateway.issueHlsStream).toHaveBeenLastCalledWith(
      "https://tv.example.com/livetv",
      2,
      "source",
    );
    const tryMsg = screen.getByRole("button", { name: "Try MSG" });
    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();

    // Second advance: channel 2 -> channel 3 (last channel), then exhaust IO/timeout retries.
    fireEvent.click(tryMsg);
    await flush(10);
    expect(gateway.issueHlsStream).toHaveBeenLastCalledWith(
      "https://tv.example.com/livetv",
      3,
      "source",
    );

    const ioBackoffs = [0, 1_000, 2_000, 4_000, 8_000, 0];
    for (const delay of ioBackoffs) {
      const latest = hlsInstances[hlsInstances.length - 1];
      act(() => {
        latest?.handlers.get("hlsError")?.("hlsError", {
          fatal: true,
          type: FakeHls.ErrorTypes.NETWORK_ERROR,
          details: "manifestLoadTimeOut",
        });
      });
      await flush(delay + 10);
    }

    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Try (?!Again)/ })).toBeNull();
  });

  it.each([
    [
      "403 forbidden",
      new GatewayProblemError({ status: 403, message: "Forbidden", code: "forbidden" }),
      1,
    ],
    [
      "403 not enabled",
      new GatewayProblemError({ status: 403, message: "Disabled", code: "livetv_not_enabled" }),
      0,
    ],
    [
      "404 not found",
      new GatewayProblemError({ status: 404, message: "Not found", code: "not_found" }),
      0,
    ],
  ])("offers no next channel on %s", async (_label, problem, retries) => {
    gateway.issueHlsStream.mockRejectedValue(problem);

    await openWatch({
      pathname: "/tv/watch/1",
      state: sportsWatchState("Rangers @ Devils", TARGETS, "boxd:1"),
    });
    for (let i = 0; i < retries; i += 1) {
      await flush(10);
    }

    expect(screen.getByRole("button", { name: "Try Again" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try ESPN" })).toBeNull();
  });

  it.each([
    [
      "zapping",
      async () => {
        fireEvent.keyDown(window, { key: "ArrowDown" });
      },
    ],
    [
      "channel number entry",
      async () => {
        fireEvent.keyDown(window, { key: "2" });
        fireEvent.keyDown(window, { key: "0" });
        fireEvent.keyDown(window, { key: "2" });
        fireEvent.keyDown(window, { key: "Enter" });
      },
    ],
    [
      "mini guide",
      async () => {
        fireEvent.click(screen.getByRole("button", { name: "Mini Guide" }));
        await flush();
        fireEvent.click(screen.getByRole("button", { name: /ESPN/ }));
      },
    ],
  ])("drops game state when switching channels via %s", async (_via, switchToChannel2) => {
    let failChannel2 = false;
    gateway.issueHlsStream.mockImplementation(async (_baseUrl: string, channelId: number) => {
      if (channelId === 2 && failChannel2) {
        throw new GatewayProblemError({
          status: 429,
          message: "Limit",
          reason: "user_limit_reached",
        });
      }
      return {
        url: `https://tv.example.com/hls/ch-${channelId}`,
        expiresAt: new Date(Date.now() + 8 * 3_600_000).toISOString(),
        variant: "source",
      };
    });

    await openWatch({
      pathname: "/tv/watch/1",
      state: sportsWatchState("Rangers @ Devils", TARGETS, "boxd:1"),
    });

    failChannel2 = true;
    await switchToChannel2();
    await flush(10);

    expect(screen.getByText("Stream limit reached")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try MSG" })).toBeNull();
  });

  it("does not offer Switch to AAC Audio when audio_transcode_limit_reached happens on source", async () => {
    gateway.issueHlsStream.mockRejectedValue(
      new GatewayProblemError({
        status: 429,
        message: "Limit",
        reason: "audio_transcode_limit_reached",
      }),
    );

    await openWatch("/tv/watch/1");

    expect(screen.getByText("Audio transcode limit reached")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Switch to AAC Audio/ })).toBeNull();
  });

  it("offers Switch to 720p 60fps (not AAC Audio) when audio_transcode_limit_reached happens on aac", async () => {
    window.localStorage.setItem("grainwave.livetv.preferredVariant", "aac");
    gateway.issueHlsStream.mockRejectedValue(
      new GatewayProblemError({
        status: 429,
        message: "Limit",
        reason: "audio_transcode_limit_reached",
      }),
    );

    await openWatch("/tv/watch/1");

    expect(screen.getByText("Audio transcode limit reached")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Switch to AAC Audio/ })).toBeNull();
    expect(screen.getByRole("button", { name: "Switch to 720p 60fps" })).toBeInTheDocument();
  });

  it("does not offer Switch to 720p 30fps when transcode_limit_reached happens on p720_60", async () => {
    window.localStorage.setItem("grainwave.livetv.preferredVariant", "p720_60");
    gateway.issueHlsStream.mockRejectedValue(
      new GatewayProblemError({
        status: 429,
        message: "Limit",
        reason: "transcode_limit_reached",
      }),
    );

    await openWatch("/tv/watch/1");

    expect(screen.getByText("Video transcode limit reached")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Switch to 720p 30fps/ })).toBeNull();
  });
});
