// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GatewayProblemError } from "../api/gatewayClient";
import type { RecordingDto } from "../api/types";

const { fetchRecordings, stopRecording, toastSuccess, toastError } = vi.hoisted(() => ({
  fetchRecordings: vi.fn(),
  stopRecording: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

let features: string[] = [];

vi.mock("sonner", () => ({ toast: { success: toastSuccess, error: toastError } }));
vi.mock("../api/gatewayClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/gatewayClient")>()),
  fetchChannels: () => Promise.resolve({ etag: "1", groups: [], channels: [] }),
  fetchRecordings,
  stopRecording,
}));
vi.mock("../api/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/queries")>()),
  useLiveTvAccess: () => ({ baseUrl: "https://tv.example.com/livetv", me: { features } }),
}));

import { RecordingsPage } from "../pages/RecordingsPage";

const running: RecordingDto = {
  id: "r1",
  channelId: 7,
  start: "2026-12-26T20:00:00Z",
  end: "2026-12-26T21:00:00Z",
  recordStart: "2026-12-26T19:59:00Z",
  recordEnd: "2026-12-26T21:05:00Z",
  status: "in_progress",
  title: "Evening News",
  playable: true,
};

function clock(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(
    Date.parse(iso),
  );
}

async function renderPage(...recordings: RecordingDto[]) {
  fetchRecordings.mockResolvedValue({ recordings });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <RecordingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByRole("list", { name: "Recordings" });
}

function confirmStop() {
  fireEvent.click(screen.getByRole("button", { name: "Stop and keep Evening News" }));
  fireEvent.click(screen.getByRole("button", { name: "Stop and keep" }));
}

describe("RecordingsPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    features = ["dvr", "dvr.padding", "dvr.stop"];
  });

  it("notes the recorded time when it differs from the programme's", async () => {
    await renderPage(running);
    expect(
      screen.getByText(`Records ${clock(running.recordStart!)} - ${clock(running.recordEnd!)}`),
    ).toBeInTheDocument();
  });

  it.each<[string, Partial<RecordingDto>]>([
    ["a finished recording", { status: "completed" }],
    ["a difference of a minute", { recordEnd: running.end }],
    ["an older gateway", { recordStart: undefined, recordEnd: undefined }],
  ])("shows no such note for %s", async (_label, changes) => {
    await renderPage({ ...running, ...changes });
    expect(screen.queryByText(/^Records /)).toBeNull();
  });

  it("offers only to cancel and delete a running recording on an older gateway", async () => {
    features = ["dvr"];
    await renderPage(running);
    expect(
      screen.getByRole("button", { name: "Cancel and delete Evening News" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Stop and keep/ })).toBeNull();
  });

  it("stops a running recording and leaves it in the list", async () => {
    await renderPage(running);
    const stopped = { ...running, status: "stopped" };
    stopRecording.mockImplementation(async () => {
      fetchRecordings.mockResolvedValue({ recordings: [stopped] });
      return stopped;
    });
    confirmStop();

    const deleteButton = await screen.findByRole("button", { name: "Delete Evening News" });
    expect(deleteButton).toHaveFocus();
    expect(stopRecording).toHaveBeenCalledWith("https://tv.example.com/livetv", "r1");
    expect(toastSuccess.mock.lastCall?.[0]).toBe("Stopped. What was recorded is kept.");
    expect(screen.queryByRole("button", { name: /Stop and keep/ })).toBeNull();
  });

  it("explains a recording that had already ended and refreshes the list", async () => {
    await renderPage(running);
    stopRecording.mockImplementation(async () => {
      fetchRecordings.mockResolvedValue({ recordings: [{ ...running, status: "completed" }] });
      throw new GatewayProblemError({ status: 409, code: "recording_not_active" });
    });
    confirmStop();

    await waitFor(() =>
      expect(toastError).toHaveBeenCalledWith(expect.stringMatching(/no longer running/)),
    );
    expect(await screen.findByRole("button", { name: "Delete Evening News" })).toHaveFocus();
  });

  it("returns the focus to Stop and keep when the recording continues", async () => {
    await renderPage(running);
    fireEvent.click(screen.getByRole("button", { name: "Stop and keep Evening News" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue recording" }));
    expect(screen.getByRole("button", { name: "Stop and keep Evening News" })).toHaveFocus();
    expect(stopRecording).not.toHaveBeenCalled();
  });
});
