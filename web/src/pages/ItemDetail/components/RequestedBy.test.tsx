// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import RequestedBy from "./RequestedBy";

const mocks = vi.hoisted(() => ({
  v2: vi.fn(),
  profile: { id: "profile-1", name: "Viewer" },
}));

vi.mock("@/api/v2/request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/v2/request")>();
  return {
    ...actual,
    v2: mocks.v2,
  };
});

vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: mocks.profile }),
}));

function renderWithClient(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

function mockEndpoints(options: {
  requestsEnabled?: boolean;
  requestersSupported?: boolean;
  requesters?: Array<{
    profile_name: string;
    avatar: string;
    avatar_url?: string;
    is_viewer: boolean;
    role: "requester" | "follower";
    at: string;
  }>;
  requestersError?: boolean;
}) {
  mocks.v2.mockImplementation((operation: string) => {
    if (operation === "GET /api/v2/requests/status") {
      return Promise.resolve({
        requests_enabled: options.requestsEnabled ?? true,
        allowed: true,
        state: "available",
        requesters_supported: options.requestersSupported ?? true,
      });
    }
    if (operation === "GET /api/v2/catalog/items/{id}/requesters") {
      if (options.requestersError) {
        return Promise.reject(new Error("boom"));
      }
      return Promise.resolve({ items: options.requesters ?? [] });
    }
    return Promise.reject(new Error(`Unexpected v2 call: ${operation}`));
  });
}

describe("RequestedBy", () => {
  beforeEach(() => {
    mocks.v2.mockReset();
  });

  afterEach(cleanup);

  it("renders nothing when the list is empty", async () => {
    mockEndpoints({ requesters: [] });
    const { container } = renderWithClient(<RequestedBy contentId="movie-1" itemType="movie" />);
    await waitFor(() => {
      expect(mocks.v2).toHaveBeenCalledWith(
        "GET /api/v2/catalog/items/{id}/requesters",
        expect.objectContaining({ path: { id: "movie-1" } }),
      );
    });
    expect(container.firstChild).toBeNull();
  });

  it("renders nothing on error", async () => {
    mockEndpoints({ requestersError: true });
    const { container } = renderWithClient(<RequestedBy contentId="movie-1" itemType="movie" />);
    await waitFor(() => {
      expect(mocks.v2).toHaveBeenCalledWith(
        "GET /api/v2/catalog/items/{id}/requesters",
        expect.anything(),
      );
    });
    expect(container.firstChild).toBeNull();
  });

  it("does not fetch when requesters_supported is false or item is not movie/series", async () => {
    mockEndpoints({ requestersSupported: false });
    renderWithClient(<RequestedBy contentId="movie-1" itemType="movie" />);
    await waitFor(() => {
      expect(mocks.v2).toHaveBeenCalledWith("GET /api/v2/requests/status");
    });
    expect(mocks.v2).not.toHaveBeenCalledWith(
      "GET /api/v2/catalog/items/{id}/requesters",
      expect.anything(),
    );

    mocks.v2.mockClear();
    mockEndpoints({ requestersSupported: true });
    renderWithClient(<RequestedBy contentId="ep-1" itemType="episode" />);
    expect(mocks.v2).not.toHaveBeenCalled();
  });

  it("does not fetch when requests_enabled is false", async () => {
    mockEndpoints({ requestsEnabled: false });
    renderWithClient(<RequestedBy contentId="movie-1" itemType="movie" />);
    await waitFor(() => {
      expect(mocks.v2).toHaveBeenCalledWith("GET /api/v2/requests/status");
    });
    expect(mocks.v2).not.toHaveBeenCalledWith(
      "GET /api/v2/catalog/items/{id}/requesters",
      expect.anything(),
    );
  });

  it("shows You for is_viewer, caps at 4 chips, and exposes role and overflow tooltips on focus", async () => {
    mockEndpoints({
      requesters: [
        {
          profile_name: "Viewer",
          avatar: "",
          is_viewer: true,
          role: "requester",
          at: "2026-01-01T00:00:00Z",
        },
        {
          profile_name: "Alice",
          avatar: "preset:avatar-1",
          is_viewer: false,
          role: "requester",
          at: "2026-01-02T00:00:00Z",
        },
        {
          profile_name: "Bob",
          avatar: "",
          is_viewer: false,
          role: "follower",
          at: "2026-01-03T00:00:00Z",
        },
        {
          profile_name: "Carol",
          avatar: "",
          is_viewer: false,
          role: "follower",
          at: "2026-01-04T00:00:00Z",
        },
        {
          profile_name: "Dave",
          avatar: "",
          is_viewer: false,
          role: "follower",
          at: "2026-01-05T00:00:00Z",
        },
        {
          profile_name: "Eve",
          avatar: "",
          is_viewer: false,
          role: "follower",
          at: "2026-01-06T00:00:00Z",
        },
      ],
    });

    renderWithClient(<RequestedBy contentId="series-1" itemType="series" libraryId={7} />);

    expect(await screen.findByText("Requested by")).toBeInTheDocument();
    expect(screen.getByText("You")).toBeInTheDocument();
    expect(screen.getByText("Alice")).toBeInTheDocument();
    expect(screen.getByText("Bob")).toBeInTheDocument();
    expect(screen.getByText("Carol")).toBeInTheDocument();
    expect(screen.queryByText("Dave")).not.toBeInTheDocument();
    expect(screen.queryByText("Eve")).not.toBeInTheDocument();
    expect(screen.getByText("+2 more")).toBeInTheDocument();
    // Initials fallback for empty avatar (Viewer -> V, Bob -> B)
    expect(screen.getByText("V")).toBeInTheDocument();
    expect(screen.getByText("B")).toBeInTheDocument();

    const viewerChip = screen.getByRole("button", { name: "You requested this" });
    expect(viewerChip).toHaveAttribute("type", "button");
    fireEvent.focus(viewerChip);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("You requested this");
    fireEvent.blur(viewerChip);

    const aliceChip = screen.getByRole("button", { name: "Alice requested this" });
    fireEvent.pointerDown(aliceChip);
    fireEvent.click(aliceChip);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Alice requested this");
    fireEvent.pointerDown(aliceChip);
    fireEvent.click(aliceChip);
    await waitFor(() => {
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });

    const bobChip = screen.getByRole("button", { name: "Bob followed this request" });
    fireEvent.focus(bobChip);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Bob followed this request");
    fireEvent.blur(bobChip);

    const moreChip = screen.getByRole("button", { name: "Dave, Eve" });
    expect(moreChip).toHaveTextContent("+2 more");
    fireEvent.focus(moreChip);
    expect(await screen.findByRole("tooltip")).toHaveTextContent("Dave, Eve");
  });
});
