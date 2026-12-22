// SPDX-License-Identifier: AGPL-3.0-or-later
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchChannelOrder,
  fetchFavorites,
  GatewayProblemError,
  saveChannelOrder,
  saveFavorites,
} from "../api/gatewayClient";
import { ChannelOrderDialog } from "../components/ChannelOrderDialog";
import type { GroupFilter } from "../prefs/channelOrder";

vi.mock("../api/gatewayClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/gatewayClient")>()),
  fetchChannelOrder: vi.fn(),
  fetchFavorites: vi.fn(),
  saveChannelOrder: vi.fn(),
  saveFavorites: vi.fn(),
}));

const baseUrl = "http://silo.lan:8996/livetv";
const channels = [
  { id: 1, number: 1, name: "One", groupId: 10 },
  { id: 2, number: 2, name: "Two", groupId: 10 },
  { id: 3, number: 3, name: "Three", groupId: 10 },
  { id: 4, number: 4, name: "Four", groupId: 20 },
];
const groups = [
  { id: 10, name: "News", order: 0 },
  { id: 20, name: "Sports", order: 1 },
];
const conflictError = () => new GatewayProblemError({ status: 412 });

function open(initialFilter: GroupFilter) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <ChannelOrderDialog
        onClose={onClose}
        baseUrl={baseUrl}
        channels={channels}
        groups={groups}
        hiddenGroupIds={[]}
        initialFilter={initialFilter}
      />
    </QueryClientProvider>,
  );
  return { onClose };
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const rowNames = () =>
  within(screen.getByRole("list"))
    .getAllByRole("listitem")
    .map((row) => row.querySelector("[title]")?.textContent);

describe("ChannelOrderDialog", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    // Gives the virtualised list a viewport; jsdom has no layout.
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(300);
    Element.prototype.scrollTo = vi.fn();
    vi.mocked(fetchFavorites)
      .mockReset()
      .mockResolvedValue({ etag: "f1", channelIds: ["1", "2", "3"] });
    vi.mocked(fetchChannelOrder)
      .mockReset()
      .mockResolvedValue({ etag: "o1", channelIds: ["4"] });
    vi.mocked(saveFavorites).mockReset();
    vi.mocked(saveChannelOrder).mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("saves moved and removed favorites with the loaded etag", async () => {
    const { onClose } = open("all");
    vi.mocked(saveFavorites).mockResolvedValue({ etag: "f2", channelIds: ["3", "1"] });
    fireEvent.click(await screen.findByRole("button", { name: "Move Three to top" }));
    press("Remove Two from favorites");
    expect(rowNames()).toEqual(["Three", "One"]);
    press("Save");

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(saveFavorites).toHaveBeenCalledWith(baseUrl, ["3", "1"], "f1");
    expect(saveChannelOrder).not.toHaveBeenCalled();
  });

  it("moves a row with the keys on its handle and keeps focus on it", async () => {
    open("all");
    const handle = await screen.findByRole("button", { name: "Move One" });
    handle.focus();
    fireEvent.keyDown(handle, { key: "End" });
    expect(rowNames()).toEqual(["Two", "Three", "One"]);
    fireEvent.keyDown(screen.getByRole("button", { name: "Move One" }), { key: "ArrowUp" });
    expect(rowNames()).toEqual(["Two", "One", "Three"]);
    expect(screen.getByRole("button", { name: "Move One" })).toHaveFocus();
  });

  it("keeps the edits after a 412 and saves over the newer list only when asked", async () => {
    const { onClose } = open("all");
    fireEvent.click(await screen.findByRole("button", { name: "Move Three to top" }));
    vi.mocked(fetchFavorites).mockResolvedValue({ etag: "f9", channelIds: ["4", "1", "2", "3"] });
    vi.mocked(saveFavorites).mockRejectedValueOnce(conflictError());
    press("Save");

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("changed on another device");
    expect(alert).toHaveTextContent("1 favorite in the other version would be removed");
    expect(rowNames()).toEqual(["Three", "One", "Two"]);
    expect(saveFavorites).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    expect(onClose).not.toHaveBeenCalled();

    vi.mocked(saveFavorites).mockResolvedValue({ etag: "f10", channelIds: ["3", "1", "2"] });
    press("Save mine");
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(saveFavorites).toHaveBeenLastCalledWith(baseUrl, ["3", "1", "2"], "f9");
  });

  it("loads the other device's list after a 412 when asked", async () => {
    open("all");
    fireEvent.click(await screen.findByRole("button", { name: "Move Three to top" }));
    vi.mocked(fetchFavorites).mockResolvedValue({ etag: "f9", channelIds: ["4", "2"] });
    vi.mocked(saveFavorites).mockRejectedValueOnce(conflictError());
    press("Save");
    fireEvent.click(await screen.findByRole("button", { name: "Discard mine and load theirs" }));

    expect(rowNames()).toEqual(["Four", "Two"]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps the edits when the newer list cannot be loaded", async () => {
    open("all");
    fireEvent.click(await screen.findByRole("button", { name: "Move Three to top" }));
    vi.mocked(fetchFavorites).mockRejectedValue(new Error("offline"));
    vi.mocked(saveFavorites).mockRejectedValueOnce(conflictError());
    press("Save");

    expect(await screen.findByRole("button", { name: "Try again" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Save mine" })).toBeNull();
    expect(rowNames()).toEqual(["Three", "One", "Two"]);
  });

  it("keeps other groups' newer order when saving a group over a conflict", async () => {
    const { onClose } = open(10);
    fireEvent.click(await screen.findByRole("button", { name: "Move Three to top" }));
    vi.mocked(fetchChannelOrder).mockResolvedValue({ etag: "o9", channelIds: ["999", "2", "4"] });
    vi.mocked(saveChannelOrder)
      .mockRejectedValueOnce(conflictError())
      .mockResolvedValue({ etag: "o10", channelIds: [] });
    press("Save");
    fireEvent.click(await screen.findByRole("button", { name: "Save mine" }));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(vi.mocked(saveChannelOrder).mock.calls).toEqual([
      [baseUrl, ["4", "3", "1", "2"], "o1"],
      [baseUrl, ["999", "4", "3", "1", "2"], "o9"],
    ]);
  });

  it("offers nothing to edit or save until the current list has loaded", async () => {
    vi.mocked(fetchFavorites).mockRejectedValue(new Error("offline"));
    open("all");
    expect(await screen.findByText(/could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByRole("list")).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  it("asks before Escape discards unsaved edits", async () => {
    const { onClose } = open("all");
    fireEvent.click(await screen.findByRole("button", { name: "Move Three to top" }));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
