// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChannelDto, ChannelGroupDto } from "../api/types";
import { ChannelGroupEditor, EditGroupsDialog } from "../components/EditGroupsDialog";
import { guidePreferencesKey, parseGuidePreferences } from "../prefs/guidePreferences";

let profileId = "alice";

vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: { id: profileId } }),
}));

const GROUPS: ChannelGroupDto[] = [
  { id: 10, name: "News", order: 0 },
  { id: -2, name: "Merged", order: 1 },
  { id: 99, name: "NFL Games", order: 2, sportsOnly: true },
  { id: 30, name: "Empty", order: 3 },
];

const CHANNELS: ChannelDto[] = [
  { id: 1, number: 1, name: "News 1", groupId: 10 },
  { id: 2, number: 2, name: "Merged 1", groupId: -2 },
  { id: 50, number: 500, name: "Game 1", groupId: 99 },
];

function Harness({ baseUrl = "https://tv.example.com" }: { baseUrl?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Edit groups
      </button>
      <EditGroupsDialog
        open={open}
        onOpenChange={setOpen}
        groups={GROUPS}
        channels={CHANNELS}
        baseUrl={baseUrl}
      />
    </>
  );
}

describe("EditGroupsDialog", () => {
  beforeEach(() => {
    profileId = "alice";
    window.localStorage.clear();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(400);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
    Element.prototype.scrollTo = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("renames groups, cancels edit on Escape without closing, resets names, and returns focus to the opener", async () => {
    render(<Harness />);

    const opener = screen.getByRole("button", { name: "Edit groups" });
    opener.focus();
    fireEvent.click(opener);

    const dialog = screen.getByRole("dialog", { name: "Edit groups" });
    const rows = within(dialog).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(dialog).queryByText("NFL Games")).toBeNull();
    expect(within(dialog).queryByText("Empty")).toBeNull();

    // Start renaming and press Escape: cancels the edit without closing the dialog.
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename News" }));
    const cancelInput = within(dialog).getByLabelText("Group name for News");
    fireEvent.change(cancelInput, { target: { value: "Temporary" } });
    fireEvent.keyDown(cancelInput, { key: "Escape" });

    expect(screen.getByRole("dialog", { name: "Edit groups" })).toBeInTheDocument();
    expect(within(dialog).queryByLabelText("Group name for News")).toBeNull();
    expect(within(dialog).getByText("News")).toBeInTheDocument();

    // Rename with Enter: saves override while keeping group id intact.
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename News" }));
    const input = within(dialog).getByLabelText("Group name for News");
    fireEvent.change(input, { target: { value: "  Local News  " } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(within(dialog).getByText("Local News")).toBeInTheDocument();
    expect(
      parseGuidePreferences(window.localStorage.getItem(guidePreferencesKey("alice"))).groupNames,
    ).toEqual({ 10: "Local News" });

    // Per-group Reset name removes the override.
    fireEvent.click(within(dialog).getByRole("button", { name: "Reset name for Local News" }));
    expect(within(dialog).getByText("News")).toBeInTheDocument();
    expect(
      parseGuidePreferences(window.localStorage.getItem(guidePreferencesKey("alice"))).groupNames,
    ).toEqual({});

    // Rename again, then use Reset groups to clear all overrides.
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename Merged" }));
    const mergedInput = within(dialog).getByLabelText("Group name for Merged");
    fireEvent.change(mergedInput, { target: { value: "Combo" } });
    fireEvent.keyDown(mergedInput, { key: "Enter" });
    expect(within(dialog).getByText("Combo")).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole("button", { name: "Reset groups" }));
    expect(within(dialog).getByText("Merged")).toBeInTheDocument();
    expect(
      parseGuidePreferences(window.localStorage.getItem(guidePreferencesKey("alice"))).groupNames,
    ).toEqual({});

    // Closing the dialog returns focus to the opener button.
    fireEvent.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it.each(["Save name for News", "Cancel renaming News"])(
    "cancels rename on Escape when focus is on %s, focuses Rename, and closes on second Escape",
    async (buttonName) => {
      render(<Harness />);
      const opener = screen.getByRole("button", { name: "Edit groups" });
      opener.focus();
      fireEvent.click(opener);

      const dialog = screen.getByRole("dialog", { name: "Edit groups" });
      fireEvent.click(within(dialog).getByRole("button", { name: "Rename News" }));
      const actionButton = within(dialog).getByRole("button", { name: buttonName });
      actionButton.focus();
      fireEvent.keyDown(actionButton, { key: "Escape" });

      expect(screen.getByRole("dialog", { name: "Edit groups" })).toBeInTheDocument();
      expect(within(dialog).queryByLabelText("Group name for News")).toBeNull();
      const renameButton = within(dialog).getByRole("button", { name: "Rename News" });
      await waitFor(() => expect(renameButton).toHaveFocus());

      fireEvent.keyDown(renameButton, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(opener).toHaveFocus());
    },
  );

  it("resets an active rename when the profile or gateway changes", () => {
    const { rerender } = render(
      <ChannelGroupEditor rawGroups={GROUPS} channels={CHANNELS} baseUrl="https://tv-a.example" />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Rename News" }));
    expect(screen.getByLabelText("Group name for News")).toBeInTheDocument();

    profileId = "bob";
    rerender(
      <ChannelGroupEditor rawGroups={GROUPS} channels={CHANNELS} baseUrl="https://tv-a.example" />,
    );
    expect(screen.queryByLabelText("Group name for News")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Rename News" }));
    expect(screen.getByLabelText("Group name for News")).toBeInTheDocument();

    rerender(
      <ChannelGroupEditor rawGroups={GROUPS} channels={CHANNELS} baseUrl="https://tv-b.example" />,
    );
    expect(screen.queryByLabelText("Group name for News")).toBeNull();
  });
});
