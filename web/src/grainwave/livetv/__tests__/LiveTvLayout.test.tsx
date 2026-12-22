// SPDX-License-Identifier: AGPL-3.0-or-later
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LiveTvLayout } from "../components/LiveTvLayout";

vi.mock("../api/queries", () => ({ useLiveTvAccess: () => ({ me: null }) }));

function renderLayout() {
  render(
    <MemoryRouter initialEntries={["/tv"]}>
      <Routes>
        <Route path="/tv" element={<LiveTvLayout />}>
          <Route index element={<input aria-label="Search" />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("LiveTvLayout shortcuts", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    Element.prototype.scrollIntoView = vi.fn();
  });

  it("opens the shortcut list with ? but not while typing", () => {
    renderLayout();
    fireEvent.keyDown(screen.getByLabelText("Search"), { key: "?" });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(document.body, { key: "?" });
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("opens the shortcut list from the header button", () => {
    renderLayout();
    fireEvent.click(screen.getByRole("button", { name: "Keyboard shortcuts" }));
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeInTheDocument();
  });

  it("returns focus to the control that opened the list", async () => {
    renderLayout();
    const opener = screen.getByRole("button", { name: "Keyboard shortcuts" });
    opener.focus();
    fireEvent.click(opener);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    await waitFor(() => expect(opener).toHaveFocus());
  });
});
