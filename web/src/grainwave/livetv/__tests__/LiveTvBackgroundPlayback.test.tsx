// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Link, MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelDto } from "../api/types";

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
    },
    hlsInstances: instances,
    FakeHls: Hls,
  };
});

let watchRequest: object | null = null;
let audiobookRequest: object | null = null;
let profileState: object;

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
  useWatchPlaybackController: () => ({ state: { request: watchRequest }, stopPlayback: vi.fn() }),
}));
vi.mock("@/pages/audiobooks/player/audiobookPlaybackContext", () => ({
  useAudiobookPlaybackController: () => ({
    activeRequest: audiobookRequest,
    stopPlayback: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useOptionalAuth: () => ({ user: { id: 1 }, isImpersonating: false }),
}));
vi.mock("@/hooks/useCurrentProfile", () => ({ useCurrentProfile: () => profileState }));

import { LiveTvWatchPage } from "../pages/LiveTvWatchPage";
import { LiveTvPlaybackHostLoader } from "../player/LiveTvPlaybackHostLoader";
import { LiveTvPlaybackProvider } from "../player/LiveTvPlaybackContext";

const CHANNELS: ChannelDto[] = [
  { id: 1, number: 201, name: "Channel One", groupId: 10 },
  { id: 2, number: 202, name: "Channel Two", groupId: 10 },
];

function profile(id: string, isChild = false) {
  return { profile: { id, is_child: isChild }, hasSelectedProfile: true, isLoading: false };
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe("Live TV background playback", () => {
  let queryClient: QueryClient;
  let events: string[];
  let visibility: DocumentVisibilityState;

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse("2026-12-21T20:00:00Z") });
    vi.resetAllMocks();
    hlsInstances.length = 0;
    events = [];
    visibility = "visible";
    watchRequest = null;
    audiobookRequest = null;
    profileState = profile("adult");
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    let tokens = 0;
    gateway.issueHlsStream.mockImplementation(async (_baseUrl: string, channelId: number) => {
      tokens += 1;
      events.push(`post:${channelId}`);
      return {
        url: `https://tv.example.com/hls/${tokens}`,
        expiresAt: new Date(Date.now() + 8 * 3_600_000).toISOString(),
        variant: "source",
      };
    });
    gateway.deleteHlsSession.mockImplementation(async (url: string) => {
      events.push(`delete:${url.split("/").pop()}`);
      return true;
    });
    gateway.fetchMe.mockResolvedValue({ enabled: true, streamLimit: 2 });
    gateway.fetchChannels.mockResolvedValue({ groups: [], channels: CHANNELS });
    gateway.fetchFavorites.mockResolvedValue({ channelIds: [] });
    gateway.fetchNow.mockResolvedValue({
      channels: {
        "1": {
          current: {
            title: "Evening News",
            start: "2026-12-21T20:00:00Z",
            end: "2026-12-21T21:00:00Z",
          },
        },
      },
    });

    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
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
    vi.useRealTimers();
  });

  function app(path = "/tv/watch/1") {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <LiveTvPlaybackProvider>
            <Link to="/catalog">Leave</Link>
            <Link to="/tv/watch/2">Open Channel Two</Link>
            <Routes>
              <Route path="/tv/watch/:channelId" element={<LiveTvWatchPage />} />
              <Route path="*" element={null} />
            </Routes>
            <LiveTvPlaybackHostLoader />
          </LiveTvPlaybackProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );
  }

  const bar = () => screen.queryByRole("region", { name: "Live TV background playback" });
  const button = (name: string) => screen.getByRole("button", { name });
  const video = () => document.querySelector("video")!;

  async function click(element: HTMLElement) {
    fireEvent.click(element);
    await flush();
  }

  async function setVisibility(next: DocumentVisibilityState) {
    visibility = next;
    fireEvent(document, new Event("visibilitychange"));
    await flush();
  }

  /** Loads the queries that lead up to the tune, then the player. */
  async function openWatchPage() {
    const view = render(app());
    for (let step = 0; step < 5; step += 1) {
      await flush(1);
    }
    return view;
  }

  /** Plays channel 1 on the watch page, then leaves it. */
  async function playInBackground() {
    const view = await openWatchPage();
    expect(events).toEqual(["post:1"]);
    await click(screen.getByText("Leave"));
    expect(bar()).toBeInTheDocument();
    return view;
  }

  /** A stream limit ends playback without a retry. */
  async function failStream() {
    act(() => {
      hlsInstances[0]?.handlers.get("hlsError")?.("hlsError", { response: { code: 429 } });
    });
    await flush();
  }

  it("keeps one video and one session through the background and back", async () => {
    await openWatchPage();
    const element = video();
    expect(bar()).toBeNull();
    expect(screen.getByRole("button", { name: "Mini Guide" })).toBeInTheDocument();

    await click(screen.getByText("Leave"));
    await flush(1);
    expect(bar()).toHaveTextContent("Channel One");
    expect(bar()).toHaveTextContent("Evening News");
    expect(video()).toBe(element);
    expect(screen.queryByRole("button", { name: "Mini Guide" })).toBeNull();

    await click(button("Watch"));
    expect(bar()).toBeNull();
    expect(screen.getByRole("button", { name: "Mini Guide" })).toBeInTheDocument();
    expect(video()).toBe(element);

    expect(events).toEqual(["post:1"]);
    expect(hlsInstances).toHaveLength(1);
    expect(hlsInstances[0]?.destroy).not.toHaveBeenCalled();
  });

  it("moves lost focus to the background bar, but leaves focus the viewer moved", async () => {
    await openWatchPage();
    button("Back to Channels").focus();
    await click(button("Back to Channels"));
    expect(bar()).toContainElement(document.activeElement as HTMLElement);

    await click(button("Watch"));
    const link = screen.getByText("Leave");
    link.focus();
    await click(link);
    expect(bar()).toBeInTheDocument();
    expect(link).toHaveFocus();
  });

  it("keeps a stream request that is still in flight when the viewer leaves", async () => {
    let answer!: (response: object) => void;
    gateway.issueHlsStream.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await openWatchPage();
    await click(screen.getByText("Leave"));
    expect(bar()).toHaveTextContent("Tuning");

    answer({
      url: "https://tv.example.com/hls/late",
      expiresAt: "2026-12-22T04:00:00Z",
      variant: "source",
    });
    await flush();
    expect(hlsInstances[0]?.loadSource).toHaveBeenCalledWith("https://tv.example.com/hls/late");
    expect(gateway.issueHlsStream).toHaveBeenCalledTimes(1);
    expect(events).toEqual([]);
  });

  it("returns to the watch page without the channel lineup", async () => {
    await playInBackground();
    queryClient.removeQueries({ queryKey: ["grainwave", "livetv", "channels"] });
    gateway.fetchChannels.mockRejectedValue(new Error("offline"));

    await click(button("Watch"));
    expect(screen.getByRole("button", { name: "Mini Guide" })).toBeInTheDocument();
    expect(events).toEqual(["post:1"]);
  });

  it("retunes when a different channel is opened from the background", async () => {
    await playInBackground();
    await click(screen.getByText("Open Channel Two"));
    expect(events).toEqual(["post:1", "delete:1", "post:2"]);
    expect(bar()).toBeNull();
  });

  it("ignores player shortcuts in the background", async () => {
    await playInBackground();
    for (const key of ["k", "2", "0", "2", "ArrowUp"]) {
      fireEvent.keyDown(window, { key });
    }
    await flush(5_000);
    expect(button("Pause")).toBeInTheDocument();
    expect(events).toEqual(["post:1"]);
  });

  it("gives the slot back after 30 s paused, and resumes on request", async () => {
    await playInBackground();
    await click(button("Pause"));
    await flush(29_000);
    expect(events).toEqual(["post:1"]);

    await flush(1_000);
    expect(events).toEqual(["post:1", "delete:1"]);
    expect(bar()).toBeInTheDocument();
    // Nothing brings it back, or deletes it again, until the viewer asks.
    await flush(120_000);
    expect(events).toEqual(["post:1", "delete:1"]);

    await click(button("Resume"));
    expect(events).toEqual(["post:1", "delete:1", "post:1"]);
    expect(button("Pause")).toBeEnabled();
  });

  it("does not count a slow resume as time spent paused", async () => {
    await playInBackground();
    await click(button("Pause"));
    await flush(30_000);
    gateway.issueHlsStream.mockImplementationOnce(() => new Promise(() => {}));

    await click(button("Resume"));
    await flush(40_000);
    expect(bar()).toHaveTextContent("Tuning");
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  });

  it("stops counting paused time when Play is pressed during a reconnect", async () => {
    await playInBackground();
    await click(button("Pause"));
    await flush(10_000);
    gateway.issueHlsStream.mockImplementationOnce(() => new Promise(() => {}));
    act(() => {
      hlsInstances[0]?.handlers.get("hlsError")?.("hlsError", { response: { code: 401 } });
    });
    await flush(1_000);

    await click(button("Play"));
    await flush(40_000);
    expect(screen.queryByRole("button", { name: "Resume" })).toBeNull();
  });

  it("still renews a stream that recovered from a 503", async () => {
    await openWatchPage();
    act(() => {
      hlsInstances[0]?.handlers.get("hlsError")?.("hlsError", { response: { code: 503 } });
    });
    await flush(60_000);
    expect(events).toEqual(["post:1", "delete:1", "post:1"]);

    await flush(8 * 3_600_000 - 120_000);
    expect(events).toEqual(["post:1", "delete:1", "post:1", "delete:2", "post:1"]);
  });

  it("stays paused when the stream reconnects", async () => {
    await openWatchPage();
    await click(button("Pause"));
    const play = vi.mocked(HTMLMediaElement.prototype.play);
    play.mockClear();

    act(() => {
      hlsInstances[0]?.handlers.get("hlsError")?.("hlsError", { response: { code: 401 } });
    });
    await flush(20_000);
    expect(events).toEqual(["post:1", "delete:1", "post:1"]);
    expect(play).not.toHaveBeenCalled();

    await click(button("Play"));
    expect(play).toHaveBeenCalledTimes(1);
    expect(button("Pause")).toBeInTheDocument();
  });

  it("tunes again when a stopped channel is opened on the watch page", async () => {
    await playInBackground();
    await click(button("Pause"));
    await flush(30_000);
    await click(button("Watch"));
    expect(events).toEqual(["post:1", "delete:1", "post:1"]);
  });

  it("gives the slot back after 30 s in a hidden tab", async () => {
    await playInBackground();
    await setVisibility("hidden");
    await flush(29_000);
    expect(events).toEqual(["post:1"]);
    await flush(1_000);
    expect(events).toEqual(["post:1", "delete:1"]);
  });

  it("does not count a late timer in a hidden tab as coming back in time", async () => {
    await playInBackground();
    await setVisibility("hidden");
    // The clock moves on but the browser has not run the timer.
    vi.setSystemTime(Date.now() + 600_000);
    await setVisibility("visible");
    expect(events).toEqual(["post:1", "delete:1"]);
    expect(button("Resume")).toBeInTheDocument();
  });

  it("starts the 30 s again after playing or showing the tab in time", async () => {
    await playInBackground();
    await click(button("Pause"));
    await flush(20_000);
    await click(button("Play"));
    await flush(20_000);

    await setVisibility("hidden");
    await flush(20_000);
    await setVisibility("visible");
    await flush(20_000);
    expect(events).toEqual(["post:1"]);
  });

  it("does not count a hidden tab while picture-in-picture shows the channel", async () => {
    await playInBackground();
    fireEvent(video(), new Event("enterpictureinpicture"));
    await setVisibility("hidden");
    await flush(120_000);
    expect(events).toEqual(["post:1"]);

    fireEvent(video(), new Event("leavepictureinpicture"));
    await flush(30_000);
    expect(events).toEqual(["post:1", "delete:1"]);
  });

  it("lets playback stay paused on the watch page", async () => {
    await openWatchPage();
    await click(button("Pause"));
    await setVisibility("hidden");
    await flush(120_000);
    expect(events).toEqual(["post:1"]);

    // Time spent on the page does not count once playback moves to the background.
    await setVisibility("visible");
    await click(screen.getByText("Leave"));
    await flush(29_000);
    expect(events).toEqual(["post:1"]);
    await flush(1_000);
    expect(events).toEqual(["post:1", "delete:1"]);
  });

  it("ends the session once and removes the bar on Stop", async () => {
    await playInBackground();
    await click(button("Stop Live TV"));
    expect(bar()).toBeNull();
    expect(video()).toBeNull();
    window.dispatchEvent(new Event("pagehide"));
    await flush(60_000);
    expect(events).toEqual(["post:1", "delete:1"]);
  });

  it.each([
    ["the profile changes", () => (profileState = profile("other"))],
    ["Live TV becomes restricted", () => (profileState = profile("adult", true))],
    ["VOD starts", () => (watchRequest = { contentId: "movie" })],
    ["an audiobook starts", () => (audiobookRequest = { contentId: "book" })],
  ])("removes the bar when %s", async (_name, change) => {
    const { rerender } = await playInBackground();
    change();
    rerender(app());
    await flush();
    expect(events).toEqual(["post:1", "delete:1"]);
    expect(bar()).toBeNull();
  });

  it("removes a stopped bar when the profile changes", async () => {
    const { rerender } = await playInBackground();
    await click(button("Pause"));
    await flush(30_000);
    profileState = profile("other");
    rerender(app());
    await flush();
    expect(bar()).toBeNull();
    expect(events).toEqual(["post:1", "delete:1"]);
  });

  it("stops instead of moving to the background when the channel has failed", async () => {
    await openWatchPage();
    await failStream();
    expect(screen.getByText("Unable to start stream")).toBeInTheDocument();

    await click(screen.getByText("Leave"));
    expect(bar()).toBeNull();
    expect(events).toEqual(["post:1", "delete:1"]);
  });

  it("offers to resume when the channel fails in the background", async () => {
    await playInBackground();
    await failStream();
    expect(bar()).toHaveTextContent("Unable to start stream");
    await click(button("Resume"));
    expect(events).toEqual(["post:1", "delete:1", "post:1"]);
  });
});
