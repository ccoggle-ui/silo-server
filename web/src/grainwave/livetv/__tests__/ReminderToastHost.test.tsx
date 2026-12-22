// SPDX-License-Identifier: AGPL-3.0-or-later
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { UserReminderDto } from "../api/types";

let scope = { userId: 1, profileId: "adult", baseUrl: "https://a.example.com", allowed: true };
let reminders: UserReminderDto[] = [];

vi.mock("@/hooks/useAuth", () => ({
  useOptionalAuth: () => ({ user: { id: scope.userId } }),
}));
vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: { id: scope.profileId } }),
}));
vi.mock("../api/queries", () => ({
  useLiveTvAccess: () => ({ allowed: scope.allowed, baseUrl: scope.baseUrl }),
  useLiveTvReminders: () => ({ data: { reminders }, refetch: vi.fn() }),
  useLiveTvChannels: () => ({ data: undefined }),
}));

import { ReminderToastHost } from "../reminders/ReminderToastHost";

function host() {
  return (
    <MemoryRouter>
      <ReminderToastHost />
    </MemoryRouter>
  );
}

describe("ReminderToastHost", () => {
  beforeEach(() => {
    scope = { userId: 1, profileId: "adult", baseUrl: "https://a.example.com", allowed: true };
    reminders = [
      {
        kind: "game",
        refId: "g1",
        channelId: "7",
        startUtc: new Date().toISOString(),
        title: "Penguins at Flyers",
      },
    ];
  });

  it.each([{ userId: 2 }, { profileId: "teen" }, { baseUrl: "https://b.example.com" }])(
    "forgets dismissals when the scope changes to %j",
    (change) => {
      const { rerender } = render(host());
      fireEvent.click(screen.getByRole("button", { name: /^Dismiss/ }));
      rerender(host());
      expect(screen.queryByText("Penguins at Flyers")).toBeNull();

      scope = { ...scope, ...change };
      rerender(host());
      expect(screen.getByText("Penguins at Flyers")).toBeTruthy();
    },
  );
});
