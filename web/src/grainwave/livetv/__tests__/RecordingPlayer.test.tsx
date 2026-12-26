// SPDX-License-Identifier: AGPL-3.0-or-later
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RecordingDto, RecordingPlayResponse } from "../api/types";

const {
  playRecording,
  deleteSession,
  registerPendingSlotRelease,
  stopLiveTv,
  stopWatch,
  stopAudiobook,
  hlsInstances,
  FakeHls,
} = vi.hoisted(() => {
  const instances: InstanceType<typeof Hls>[] = [];
  class Hls {
    static Events = { MANIFEST_PARSED: "manifestParsed", ERROR: "hlsError" };
    static ErrorTypes = { MEDIA_ERROR: "mediaError" };
    static isSupported = () => true;
    readonly config: { startPosition: number };
    readonly handlers = new Map<string, (event: string, data?: unknown) => void>();
    loadSource = vi.fn();
    attachMedia = vi.fn();
    destroy = vi.fn();
    recoverMediaError = vi.fn();
    constructor(config: { startPosition: number }) {
      this.config = config;
      instances.push(this);
    }
    on(event: string, handler: (event: string, data?: unknown) => void) {
      this.handlers.set(event, handler);
    }
  }
  return {
    playRecording: vi.fn(),
    deleteSession: vi.fn(),
    registerPendingSlotRelease: vi.fn(),
    stopLiveTv: vi.fn(),
    stopWatch: vi.fn(),
    stopAudiobook: vi.fn(),
    hlsInstances: instances,
    FakeHls: Hls,
  };
});

let watchRequest: object | null = null;
let audiobookRequest: object | null = null;

vi.mock("hls.js", () => ({ default: FakeHls }));
vi.mock("../api/gatewayClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/gatewayClient")>()),
  playRecording,
  deleteRecordingHlsSession: deleteSession,
}));
vi.mock("../player/LiveTvPlaybackContext", () => ({
  useLiveTvPlayback: () => ({ stopPlayback: stopLiveTv, registerPendingSlotRelease }),
}));
vi.mock("@/playback/watchPlaybackContext", () => ({
  useWatchPlaybackController: () => ({
    state: { request: watchRequest },
    stopPlayback: stopWatch,
  }),
}));
vi.mock("@/pages/audiobooks/player/audiobookPlaybackContext", () => ({
  useAudiobookPlaybackController: () => ({
    activeRequest: audiobookRequest,
    stopPlayback: stopAudiobook,
  }),
}));

import { RecordingPlayer } from "../player/RecordingPlayer";

const REFRESH_MS = 240_000;

const recording: RecordingDto = {
  id: "rec-1",
  channelId: 7,
  start: "2026-12-21T18:00:00Z",
  end: "2026-12-21T19:00:00Z",
  status: "completed",
  title: "Evening News",
  playable: true,
};

function playResponse(kind: RecordingPlayResponse["kind"], name: string): RecordingPlayResponse {
  return {
    kind,
    url: `https://tv.example.com/rec/${name}`,
    token: name,
    expiresAt: new Date(Date.now() + 300_000).toISOString(),
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function playerElement(hasDvrAac = false, item = recording) {
  return (
    <RecordingPlayer
      baseUrl="https://tv.example.com/livetv"
      recording={item}
      channel={{ name: "Channel Seven", number: 7 }}
      hasDvrAac={hasDvrAac}
      onBack={() => {}}
    />
  );
}

function getVideo(): HTMLVideoElement {
  return screen.getByLabelText<HTMLVideoElement>("Evening News");
}

describe("RecordingPlayer", () => {
  let events: string[];

  beforeEach(async () => {
    vi.useFakeTimers({ now: Date.parse("2026-12-21T20:00:00Z") });
    vi.resetAllMocks();
    events = [];
    hlsInstances.length = 0;
    watchRequest = null;
    audiobookRequest = null;
    stopLiveTv.mockResolvedValue(undefined);
    deleteSession.mockImplementation(async (url: string) => {
      events.push(`delete:${url.split("/").pop()}`);
      return true;
    });
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  /** Answers play requests in order and records when each one was sent. */
  function queuePlays(
    ...responses: (RecordingPlayResponse | Promise<RecordingPlayResponse> | Error)[]
  ) {
    playRecording.mockImplementation((_baseUrl: string, _id: string, variant?: string) => {
      events.push(`play:${variant ?? "source"}`);
      const next = responses.shift();
      if (next instanceof Error) {
        return Promise.reject(next);
      }
      return next ? Promise.resolve(next) : new Promise(() => {});
    });
  }

  it("frees the HLS slot before a proactive refresh and resumes at the same position", async () => {
    const release = deferred<boolean>();
    queuePlays(playResponse("hls", "one"), playResponse("hls", "two"));
    deleteSession.mockImplementationOnce((url: string) => {
      events.push(`delete:${url.split("/").pop()}`);
      return release.promise;
    });
    render(playerElement());
    await flush();

    const video = getVideo();
    fireEvent(video, new Event("loadedmetadata"));
    video.currentTime = 42;
    fireEvent(video, new Event("timeupdate"));

    await flush(REFRESH_MS);
    expect(hlsInstances[0]?.destroy).toHaveBeenCalled();
    expect(events).toEqual(["play:source", "delete:one"]);

    release.resolve(true);
    await flush();
    expect(events).toEqual(["play:source", "delete:one", "play:source"]);
    expect(hlsInstances).toHaveLength(2);
    expect(hlsInstances[1]?.config.startPosition).toBe(42);
  });

  it("reconnects when a refresh fails after the HLS slot was given up", async () => {
    queuePlays(playResponse("hls", "one"), new Error("offline"), playResponse("hls", "two"));
    render(playerElement());
    await flush();
    await flush(REFRESH_MS);
    expect(hlsInstances).toHaveLength(1);

    await flush(5_000);
    expect(hlsInstances).toHaveLength(2);
  });

  it("deletes a source HLS session before it switches to AAC", async () => {
    queuePlays(playResponse("hls", "source"), playResponse("hls", "aac"));
    render(playerElement(true));
    await flush();

    expect(events).toEqual(["play:source", "delete:source", "play:aac"]);
    expect(hlsInstances).toHaveLength(1);
  });

  it("deletes an HLS session issued after unmount, before the slot counts as released", async () => {
    const play = deferred<RecordingPlayResponse>();
    queuePlays(play.promise);
    const { unmount } = render(playerElement());
    await flush();
    unmount();

    const released = vi.fn();
    void (registerPendingSlotRelease.mock.lastCall?.[0] as Promise<unknown>).then(released);
    await flush();
    expect(released).not.toHaveBeenCalled();

    play.resolve(playResponse("hls", "late"));
    await flush();
    expect(deleteSession).toHaveBeenCalledWith("https://tv.example.com/rec/late", {
      keepalive: true,
    });
    expect(released).toHaveBeenCalled();
  });

  it("leaves media errors to hls.js so one failure recovers in place", async () => {
    queuePlays(playResponse("hls", "one"));
    render(playerElement());
    await flush();
    const hls = hlsInstances[0]!;
    const video = getVideo();
    Object.defineProperty(video, "error", { configurable: true, value: { code: 3 } });

    act(() => {
      fireEvent(video, new Event("error"));
      hls.handlers.get("hlsError")?.("hlsError", { fatal: true, type: "mediaError" });
    });

    expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
    expect(hls.destroy).not.toHaveBeenCalled();
  });

  it.each(["VOD", "audiobook"])("stops for new %s playback and resumes on play", async (kind) => {
    queuePlays(playResponse("hls", "one"), playResponse("hls", "two"));
    const { rerender } = render(playerElement());
    await flush();

    if (kind === "VOD") {
      watchRequest = { contentId: "movie" };
    } else {
      audiobookRequest = { contentId: "book" };
    }
    rerender(playerElement());
    await flush(REFRESH_MS);
    expect(events).toEqual(["play:source", "delete:one"]);

    fireEvent.click(screen.getByRole("button", { name: "Play" }));
    await flush();
    expect(kind === "VOD" ? stopWatch : stopAudiobook).toHaveBeenCalledTimes(1);
    expect(events).toEqual(["play:source", "delete:one", "play:source"]);
  });

  it.each(["pointerup", "pointercancel", "blur"])(
    "follows playback again when a scrub ends with %s and no change",
    async (eventName) => {
      queuePlays(playResponse("file", "file"));
      render(playerElement());
      await flush();
      const seekBar = screen.getByRole<HTMLInputElement>("slider", { name: "Seek" });
      fireEvent.input(seekBar, { target: { value: "90" } });
      expect(seekBar.value).toBe("90");

      fireEvent(seekBar, new Event(eventName));
      await flush();
      expect(seekBar.value).toBe("0");
    },
  );

  it.each([
    ["the programme's own time", {}, 3_600],
    [
      "the padded window",
      { recordStart: "2026-12-21T17:59:00Z", recordEnd: "2026-12-21T19:05:00Z" },
      3_960,
    ],
  ])("uses %s as the length until the media reports one", async (_label, times, seconds) => {
    queuePlays(playResponse("fmp4", "fmp4"));
    render(playerElement(false, { ...recording, ...times }));
    await flush();
    expect(screen.getByRole("slider", { name: "Seek" })).toHaveAttribute("max", String(seconds));
  });

  it("still seeks when change follows pointerup", async () => {
    queuePlays(playResponse("file", "file"));
    render(playerElement());
    await flush();
    const seekBar = screen.getByRole<HTMLInputElement>("slider", { name: "Seek" });
    fireEvent.input(seekBar, { target: { value: "90" } });

    fireEvent(seekBar, new Event("pointerup"));
    fireEvent(seekBar, new Event("change", { bubbles: true }));
    await flush();
    expect(seekBar.value).toBe("90");
  });
});
