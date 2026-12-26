// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { GuideProgrammeDto, RecordingDto } from "../api/types";

const { fetchRecordings, scheduleRecording, toastSuccess } = vi.hoisted(() => ({
  fetchRecordings: vi.fn(),
  scheduleRecording: vi.fn(),
  toastSuccess: vi.fn(),
}));

let features: string[] = [];

vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: vi.fn() } }));
vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: { id: "alice" } }),
}));
vi.mock("../api/gatewayClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/gatewayClient")>()),
  fetchRecordings,
  scheduleRecording,
}));
vi.mock("../api/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/queries")>()),
  useLiveTvAccess: () => ({ baseUrl, me: { features } }),
}));

import { ProgrammeSheet } from "../components/ProgrammeSheet";
import { parseRecordingPreferences, recordingPreferencesKey } from "../prefs/recordingPreferences";

const baseUrl = "https://tv.example.com/livetv";
const MINUTE = 60_000;

function programme(startsInMinutes: number): GuideProgrammeDto {
  const start = Date.now() + startsInMinutes * MINUTE;
  return {
    id: "p1",
    title: "Evening News",
    start: new Date(start).toISOString(),
    end: new Date(start + 60 * MINUTE).toISOString(),
  };
}

function recordingOf({ start, end, title }: GuideProgrammeDto): RecordingDto {
  return { id: "r1", channelId: 7, start, end, title, status: "scheduled", playable: false };
}

async function renderSheet(item: GuideProgrammeDto) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ProgrammeSheet
        open
        onOpenChange={() => {}}
        baseUrl={baseUrl}
        channel={{ id: 7, number: 7, name: "Channel Seven", groupId: 1 }}
        programme={item}
        reminders={[]}
        onWatchChannel={() => {}}
      />
    </QueryClientProvider>,
  );
  await waitFor(() => expect(fetchRecordings).toHaveBeenCalled());
}

const startEarly = () => screen.queryByRole("combobox", { name: "Start early" });
const endLate = () => screen.queryByRole("combobox", { name: "End late" });

async function record() {
  fireEvent.click(screen.getByRole("button", { name: "Record" }));
  await waitFor(() => expect(toastSuccess).toHaveBeenCalled());
  return scheduleRecording.mock.lastCall?.[1];
}

describe("ProgrammeSheet recording padding", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    features = ["dvr", "dvr.padding"];
    fetchRecordings.mockResolvedValue({ recordings: [] });
    scheduleRecording.mockImplementation(async () => recordingOf(programme(60)));
  });

  it("offers and sends no padding on an older gateway", async () => {
    features = ["dvr"];
    await renderSheet(programme(60));
    expect(startEarly()).toBeNull();
    expect(endLate()).toBeNull();

    const body = await record();
    expect(body).not.toHaveProperty("padStartMinutes");
    expect(body).not.toHaveProperty("padEndMinutes");
  });

  it("starts from the saved settings and does not change them", async () => {
    const saved = JSON.stringify({ padStartMinutes: 2, padEndMinutes: 10 });
    window.localStorage.setItem(recordingPreferencesKey("alice"), saved);
    await renderSheet(programme(60));

    fireEvent.keyDown(endLate()!, { key: "Enter" });
    fireEvent.keyDown(screen.getByRole("option", { name: "30 minutes" }), { key: "Enter" });

    expect(await record()).toMatchObject({ padStartMinutes: 2, padEndMinutes: 30 });
    expect(
      parseRecordingPreferences(window.localStorage.getItem(recordingPreferencesKey("alice"))),
    ).toEqual({ padStartMinutes: 2, padEndMinutes: 10 });
  });

  it("does not offer or ask for an early start once the program is on", async () => {
    await renderSheet(programme(-10));
    expect(startEarly()).toBeNull();
    expect(endLate()).toBeInTheDocument();
    expect(await record()).toMatchObject({ padStartMinutes: 0, padEndMinutes: 5 });
  });

  it("hides the choices for a program that is already scheduled", async () => {
    const item = programme(60);
    fetchRecordings.mockResolvedValue({ recordings: [recordingOf(item)] });
    await renderSheet(item);
    expect(await screen.findByRole("button", { name: "Scheduled" })).toBeDisabled();
    expect(startEarly()).toBeNull();
    expect(endLate()).toBeNull();
  });

  it("adds the gateway's notice to the success message", async () => {
    scheduleRecording.mockResolvedValue({
      ...recordingOf(programme(60)),
      notice: "padding_shortened",
    });
    await renderSheet(programme(60));
    await record();
    expect(toastSuccess).toHaveBeenCalledWith("Recording scheduled for Evening News", {
      description: "The extra time was shortened to fit another recording.",
    });
  });
});
