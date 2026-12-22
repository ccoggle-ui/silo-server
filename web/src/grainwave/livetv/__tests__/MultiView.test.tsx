// SPDX-License-Identifier: AGPL-3.0-or-later
import { StrictMode } from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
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
    source = "";
    destroyed = false;
    constructor() {
      instances.push(this);
    }
    on(event: string, handler: (event: string, data?: unknown) => void) {
      this.handlers.set(event, handler);
    }
    loadSource(url: string) {
      this.source = url;
    }
    attachMedia() {
      this.handlers.get("manifestParsed")?.("manifestParsed");
    }
    recoverMediaError() {}
    destroy() {
      this.destroyed = true;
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
      fetchReminders: vi.fn(),
    },
    hlsInstances: instances,
    FakeHls: Hls,
  };
});

let watchRequest: object | null = null;
let audiobookRequest: object | null = null;
let isImpersonating = false;
let profileState: object;
const stopWatch = vi.fn();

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
  useWatchPlaybackController: () => ({ state: { request: watchRequest }, stopPlayback: stopWatch }),
}));
vi.mock("@/pages/audiobooks/player/audiobookPlaybackContext", () => ({
  useAudiobookPlaybackController: () => ({
    activeRequest: audiobookRequest,
    stopPlayback: vi.fn(),
  }),
}));
vi.mock("@/hooks/useAuth", () => ({
  useOptionalAuth: () => ({ user: { id: 1 }, isImpersonating }),
}));
vi.mock("@/hooks/useCurrentProfile", () => ({ useCurrentProfile: () => profileState }));

import { GatewayProblemError } from "../api/gatewayClient";
import { LiveTvRoutes } from "../LiveTvRoutes";
import { writeMultiViewChannelIds } from "../multiview/multiViewLayout";
import { LiveTvPlaybackHostLoader } from "../player/LiveTvPlaybackHostLoader";
import { LiveTvPlaybackProvider } from "../player/LiveTvPlaybackContext";
import { setPreferredVariant } from "../player/preferredVariant";

const CHANNELS: ChannelDto[] = [
  { id: 1, number: 201, name: "News", groupId: 10 },
  { id: 2, number: 202, name: "Sport", groupId: 10 },
  { id: 3, number: 203, name: "Movies", groupId: 20 },
  { id: 4, number: 204, name: "Kids", groupId: 20 },
  { id: 5, number: 205, name: "Music", groupId: 20 },
];

function profile(id: string, isChild = false) {
  return { profile: { id, is_child: isChild }, hasSelectedProfile: true, isLoading: false };
}

/** Holds back every DELETE until `finish`. */
function holdDeletes() {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  gateway.deleteHlsSession.mockImplementation(async (url: string) => {
    events.push(`delete:${channelOf(url)}`);
    await gate;
    held.delete(url);
    return true;
  });
  return finish;
}

let events: string[];
/** Sessions the fake gateway counts as streams, and the most it ever had at once. */
let held: Set<string>;
let mostHeld: number;

function channelOf(url: string): string {
  return url.split("/").at(-2) ?? "";
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.dynamicImportSettled();
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function settle() {
  for (let step = 0; step < 8; step += 1) {
    await flush(1);
  }
}

describe("multi-view", () => {
  let queryClient: QueryClient;
  let visibility: DocumentVisibilityState;

  beforeEach(() => {
    vi.useFakeTimers({ now: Date.parse("2026-12-21T20:00:00Z") });
    vi.resetAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    hlsInstances.length = 0;
    events = [];
    held = new Set();
    mostHeld = 0;
    visibility = "visible";
    watchRequest = null;
    audiobookRequest = null;
    isImpersonating = false;
    profileState = profile("adult");
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    let tokens = 0;
    gateway.issueHlsStream.mockImplementation(
      async (_baseUrl: string, channelId: number, variant: string) => {
        tokens += 1;
        events.push(`post:${channelId}`);
        const url = `https://tv.example.com/hls/${channelId}/${tokens}`;
        held.add(url);
        mostHeld = Math.max(mostHeld, held.size);
        return { url, expiresAt: new Date(Date.now() + 8 * 3_600_000).toISOString(), variant };
      },
    );
    gateway.deleteHlsSession.mockImplementation(async (url: string) => {
      events.push(`delete:${channelOf(url)}`);
      held.delete(url);
      return true;
    });
    gateway.fetchMe.mockResolvedValue({ enabled: true, streamLimit: 4 });
    gateway.fetchChannels.mockResolvedValue({
      groups: [
        { id: 10, name: "General", order: 0 },
        { id: 20, name: "Leisure", order: 1 },
      ],
      channels: CHANNELS,
    });
    gateway.fetchFavorites.mockResolvedValue({ channelIds: [] });
    gateway.fetchChannelOrder.mockResolvedValue({ channelIds: [] });
    gateway.fetchReminders.mockResolvedValue({ reminders: [] });
    gateway.fetchNow.mockResolvedValue({ channels: {} });

    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(async function (
      this: HTMLMediaElement,
    ) {
      fireEvent(this, new Event("playing"));
    });
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
  });

  afterEach(() => {
    // Never more streams at once than the account's limit, whatever the test did.
    expect(mostHeld).toBeLessThanOrEqual(4);
    queryClient.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function app(path: string) {
    return (
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={[path]}>
          <LiveTvPlaybackProvider>
            <Link to="/catalog">Leave</Link>
            <Link to="/tv/multiview">Go to multi-view</Link>
            <Link to="/tv/watch/2" state={{ liveTvGroup: 10 }}>
              Watch Sport from General
            </Link>
            <Routes>
              <Route path="/tv/*" element={<LiveTvRoutes />} />
              <Route path="*" element={null} />
            </Routes>
            <LiveTvPlaybackHostLoader />
          </LiveTvPlaybackProvider>
        </MemoryRouter>
      </QueryClientProvider>
    );
  }

  async function open(path = "/tv/multiview") {
    const view = render(app(path));
    await settle();
    return {
      ...view,
      update: async () => {
        view.rerender(app(path));
        await settle();
      },
    };
  }

  /** Opens multi-view with these channels remembered from earlier. */
  async function openGrid(ids: number[]) {
    writeMultiViewChannelIds("adult", ids);
    const view = await open();
    expect(events).toEqual(ids.map((id) => `post:${id}`));
    events.length = 0;
    return view;
  }

  const button = (name: string | RegExp) => screen.getByRole("button", { name });
  const tile = (name: string) =>
    screen.getByRole("region", { name: new RegExp(`^Tile .*${name}`) });
  const tileNames = () =>
    screen.queryAllByRole("region", { name: /^Tile / }).map((item) => item.ariaLabel ?? "");
  const audible = () =>
    screen
      .getAllByRole("region", { name: /^Tile / })
      .filter((item) => !item.querySelector("video")!.muted)
      .map((item) => item.getAttribute("aria-label"));

  async function click(element: HTMLElement) {
    fireEvent.click(element);
    await settle();
  }

  async function pick(name: string) {
    await click(within(screen.getByRole("dialog")).getByRole("button", { name: new RegExp(name) }));
  }

  async function setVisibility(next: DocumentVisibilityState) {
    visibility = next;
    fireEvent(document, new Event("visibilitychange"));
    await flush();
  }

  /** Fails the stream that is currently playing `channelId`. */
  async function failStream(channelId: number, data: object) {
    const hls = [...hlsInstances]
      .reverse()
      .find((item) => !item.destroyed && channelOf(item.source) === String(channelId));
    act(() => hls?.handlers.get("hlsError")?.("hlsError", data));
    await flush(1_000);
  }

  const CODEC_ERROR = { details: "bufferAddCodecError" };

  it("never asks for a video conversion, whatever the device prefers", async () => {
    setPreferredVariant("p720_60");
    await openGrid([1]);
    await failStream(1, CODEC_ERROR);
    expect(events).toEqual(["delete:1", "post:1"]);

    await failStream(1, CODEC_ERROR);
    expect(within(tile("News")).getByRole("alert")).toHaveTextContent("Can't play this channel");
    await flush(120_000);
    await click(button("Retry News"));
    // A stream that keeps breaking on AAC reconnects instead of stepping down to 720p.
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await failStream(1, { fatal: true, type: "networkError" });
      await flush(10_000);
    }

    const variants = gateway.issueHlsStream.mock.calls.map((call) => call[2]);
    expect(variants.slice(0, 3)).toEqual(["source", "aac", "aac"]);
    expect(new Set(variants)).toEqual(new Set(["source", "aac"]));
  });

  it("takes over the playing channel once its slot is free", async () => {
    await open("/tv/watch/2");
    expect(events).toEqual(["post:2"]);
    writeMultiViewChannelIds("adult", [1, 2, 3, 4]);
    const finishDeletes = holdDeletes();
    watchRequest = { contentId: "movie" };

    await click(button("Multi-view"));
    expect(events).toEqual(["post:2", "delete:2"]);

    finishDeletes();
    await settle();
    expect(events).toEqual(["post:2", "delete:2", "post:2", "post:1", "post:3", "post:4"]);
    expect(tileNames()[0]).toBe("Tile 1: Sport");
    expect(screen.queryByRole("region", { name: "Live TV background playback" })).toBeNull();
  });

  it("stops VOD before the first stream", async () => {
    watchRequest = { contentId: "movie" };
    stopWatch.mockImplementation(() => events.push("stop VOD"));
    writeMultiViewChannelIds("adult", [1]);
    await open();
    expect(events).toEqual(["stop VOD", "post:1"]);
  });

  it("replaces a channel in its own tile, freeing the slot first", async () => {
    await openGrid([1, 2, 3, 4]);
    const video = tile("Movies").querySelector("video");
    const finishDeletes = holdDeletes();

    await click(button("Replace Movies"));
    expect(screen.getByRole("button", { name: /Kids.*In the grid/ })).toBeDisabled();
    await pick("Music");
    expect(events).toEqual(["delete:3"]);

    finishDeletes();
    await settle();
    expect(events).toEqual(["delete:3", "post:5"]);
    expect(tile("Music").querySelector("video")).toBe(video);
  });

  it("waits for a removed tile's slot before filling its place", async () => {
    await openGrid([1, 2, 3, 4]);
    const finishDeletes = holdDeletes();
    await click(button("Remove News"));
    fireEvent.keyDown(document.body, { key: "a" });
    fireEvent.change(screen.getByLabelText("Search channels"), { target: { value: "205" } });
    fireEvent.submit(screen.getByLabelText("Search channels"));
    await settle();
    expect(events).toEqual(["delete:1"]);

    finishDeletes();
    await settle();
    expect(events).toEqual(["delete:1", "post:5"]);
    expect(button("Add channel")).toBeDisabled();
  });

  it("deletes a stream that arrives after its tile moved on, before asking for the next", async () => {
    await openGrid([1]);
    let answer!: (response: object) => void;
    gateway.issueHlsStream.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    await click(button("Replace News"));
    await pick("Sport");
    await click(button("Replace Sport"));
    await pick("Movies");
    expect(events).toEqual(["delete:1"]);

    answer({ url: "https://tv.example.com/hls/2/late", expiresAt: "2026-12-22T04:00:00Z" });
    await settle();
    expect(events).toEqual(["delete:1", "delete:2", "post:3"]);
  });

  it("frees all four slots before playing a tile full size, and restores the grid", async () => {
    await openGrid([1, 2, 3, 4]);
    const finishDeletes = holdDeletes();
    await click(button("Open Movies full size"));
    expect(events).toEqual(["delete:1", "delete:2", "delete:3", "delete:4"]);

    finishDeletes();
    await settle();
    expect(events.slice(4)).toEqual(["post:3"]);
    expect(button("Mini Guide")).toBeInTheDocument();

    await click(button("Multi-view"));
    expect(tileNames()).toEqual([
      "Tile 1: Movies",
      "Tile 2: News",
      "Tile 3: Sport",
      "Tile 4: Kids",
    ]);
  });

  it("frees every slot on leaving, without a background bar", async () => {
    await openGrid([1, 2]);
    await click(screen.getByText("Leave"));
    window.dispatchEvent(new Event("pagehide"));
    await flush(60_000);
    expect(events).toEqual(["delete:1", "delete:2"]);
    expect(document.querySelector("video")).toBeNull();
  });

  it("keeps the other tiles playing when one fails", async () => {
    await openGrid([1, 2, 3]);
    const others = hlsInstances.filter((item) => channelOf(item.source) !== "2");
    gateway.issueHlsStream.mockRejectedValueOnce(
      new GatewayProblemError({ status: 429, reason: "user_limit_reached" }),
    );
    await failStream(2, { response: { code: 401 } });

    expect(within(tile("Sport")).getByRole("alert")).toHaveTextContent("Stream limit reached");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(events).toEqual(["delete:2"]);
    expect(others.some((item) => item.destroyed)).toBe(false);

    await click(button("Retry Sport"));
    expect(events).toEqual(["delete:2", "post:2"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens a new stream when the TV server has dropped the old one", async () => {
    await openGrid([1, 2]);
    await failStream(2, { response: { code: 503 } });
    await flush(3_000);

    expect(events).toEqual(["delete:2", "post:2"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("reconnects after a decoding error on AAC, and gives up only if it keeps failing", async () => {
    const decodeError = { fatal: true, type: "mediaError", details: "bufferAppendError" };
    await openGrid([1]);
    await failStream(1, CODEC_ERROR);
    events.length = 0;

    // The first error is recovered inside the player, the second needs a new stream.
    await failStream(1, decodeError);
    await failStream(1, decodeError);
    expect(events).toEqual(["delete:1", "post:1"]);
    expect(screen.queryByRole("alert")).toBeNull();

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await failStream(1, decodeError);
      await failStream(1, decodeError);
      await flush(8_000);
    }
    expect(within(tile("News")).getByRole("alert")).toHaveTextContent("Can't play this channel");
    expect(held.size).toBe(0);
  });

  it("renews each stream before its URL expires", async () => {
    await openGrid([1, 2]);
    await flush(7.5 * 3_600_000);
    expect(events).toHaveLength(4);
    expect(events.indexOf("delete:1")).toBeLessThan(events.indexOf("post:1"));
    expect(events.indexOf("delete:2")).toBeLessThan(events.indexOf("post:2"));
    expect(held.size).toBe(2);
  });

  it("plays sound from exactly one tile", async () => {
    await openGrid([1, 2, 3]);
    expect(audible()).toEqual(["Tile 1: News"]);
    await click(button("Sound from Movies"));
    expect(audible()).toEqual(["Tile 3: Movies"]);
    fireEvent.keyDown(document.body, { key: "2" });
    expect(audible()).toEqual(["Tile 2: Sport"]);
    fireEvent.keyDown(document.body, { key: "4" });
    expect(audible()).toEqual(["Tile 2: Sport"]);

    await click(button("Remove Sport"));
    expect(audible()).toEqual(["Tile 1: News"]);
    await click(button("Replace News"));
    await pick("Music");
    expect(audible()).toEqual(["Tile 1: Music"]);
    expect(events).toEqual(["delete:2", "delete:1", "post:5"]);
  });

  it("frees all slots after 30 s in a hidden tab, and resumes on request", async () => {
    await openGrid([1, 2, 3, 4]);
    await setVisibility("hidden");
    await flush(20_000);
    await setVisibility("visible");
    await setVisibility("hidden");
    await flush(29_000);
    expect(events).toEqual([]);
    await flush(1_000);
    expect(events).toEqual(["delete:1", "delete:2", "delete:3", "delete:4"]);

    await setVisibility("visible");
    await flush(120_000);
    expect(events).toHaveLength(4);
    await click(button("Resume all"));
    expect(events.slice(4)).toEqual(["post:1", "post:2", "post:3", "post:4"]);
    expect(screen.queryByRole("button", { name: "Resume all" })).toBeNull();
  });

  it.each([
    ["the profile changes", () => (profileState = profile("other"))],
    ["Live TV becomes restricted", () => (profileState = profile("adult", true))],
    ["impersonation starts", () => (isImpersonating = true)],
    ["VOD starts", () => (watchRequest = { contentId: "movie" })],
    ["an audiobook starts", () => (audiobookRequest = { contentId: "book" })],
  ])("frees every slot once when %s", async (_name, change) => {
    const { update } = await openGrid([1, 2, 3, 4]);
    change();
    await update();
    await flush(120_000);
    expect([...events].sort()).toEqual(["delete:1", "delete:2", "delete:3", "delete:4"]);
    expect(held.size).toBe(0);
  });

  it("sends one keepalive DELETE per tile on pagehide", async () => {
    await openGrid([1, 2]);
    window.dispatchEvent(new Event("pagehide"));
    window.dispatchEvent(new Event("pagehide"));
    await flush();
    expect(gateway.deleteHlsSession.mock.calls.map((call) => call[1])).toEqual([
      { keepalive: true },
      { keepalive: true },
    ]);
    expect(button("Resume all")).toBeInTheDocument();
  });

  it("opens each stream once under StrictMode", async () => {
    writeMultiViewChannelIds("adult", [1, 2]);
    const { unmount } = render(<StrictMode>{app("/tv/multiview")}</StrictMode>);
    await settle();
    expect(events).toEqual(["post:1", "post:2"]);
    unmount();
    await flush();
    expect(events).toEqual(["post:1", "post:2", "delete:1", "delete:2"]);
  });

  it("does not restore channels that left the lineup", async () => {
    writeMultiViewChannelIds("adult", [99, 2]);
    writeMultiViewChannelIds("other", [1]);
    await open();
    expect(events).toEqual(["post:2"]);
  });

  it("explains itself and starts nothing below four streams", async () => {
    gateway.fetchMe.mockResolvedValue({ enabled: true, streamLimit: 3 });
    writeMultiViewChannelIds("adult", [1]);
    await open();
    expect(screen.getByRole("heading")).toHaveTextContent("Multi-view needs four streams");
    expect(events).toEqual([]);

    await click(screen.getByText("Back to Channels"));
    expect(screen.getByText("3 streams")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Multi-view" })).toBeNull();

    await click(screen.getByText("Watch Sport from General"));
    expect(button("Mini Guide")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Multi-view" })).toBeNull();
  });

  it("is offered on the Live TV pages with four streams", async () => {
    await open("/tv");
    expect(screen.getByRole("link", { name: "Multi-view" })).toHaveAttribute(
      "href",
      "/tv/multiview",
    );
  });

  describe("full player", () => {
    async function press(key: string) {
      fireEvent.keyDown(document.body, { key });
      await settle();
    }

    it("moves through the group's own order, up to the previous channel", async () => {
      gateway.fetchChannels.mockResolvedValue({
        groups: [{ id: 10, name: "General", order: 0 }],
        channels: CHANNELS.map((channel) =>
          channel.id === 5 ? channel : { ...channel, groupId: 10 },
        ),
      });
      gateway.fetchChannelOrder.mockResolvedValue({ channelIds: ["4", "2", "1"] });
      await open("/catalog");
      await click(screen.getByText("Watch Sport from General"));
      // The group's order is 4, 2, 1, then 3, which the custom order leaves out.
      for (const key of ["ArrowUp", "ArrowUp", "PageDown", "ArrowDown", "ArrowDown"]) {
        await press(key);
      }
      expect(events.filter((event) => event.startsWith("post"))).toEqual(
        [2, 4, 3, 4, 2, 1].map((id) => `post:${id}`),
      );
    });

    it("opens the shortcut list, which then keeps the player's keys from working", async () => {
      await open("/tv/watch/1");
      await press("?");
      expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
      await press("ArrowDown");
      expect(events).toEqual(["post:1"]);

      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
      await settle();
      expect(screen.queryByRole("dialog")).toBeNull();
      await press("ArrowDown");
      expect(events).toEqual(["post:1", "delete:1", "post:2"]);
    });
  });
});
