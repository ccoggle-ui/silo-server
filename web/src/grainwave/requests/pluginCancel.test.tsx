// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { act, cleanup, render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setAccessToken, setProfileId } from "@/api/client";
import type { MediaRequest, Profile, RequestMediaDetail } from "@/api/types";
import { queryClient as appQueryClient } from "@/lib/query-client";
import RequestActionBar from "@/pages/ItemDetail/components/RequestActionBar";
import { RequestQueue } from "@/pages/admin-requests/RequestQueue";
import Requests from "@/pages/Requests";
import type { Cancellation, CancellationState } from "./client";
import { CANCEL_POLL_INTERVAL, usePluginCancel } from "./hooks";
import { ARRIVED_TEXT, CONFIRM_TEXT, GAVE_UP_TEXT, canStopSentRequest, refusalText } from "./rules";

const state = vi.hoisted(() => ({
  profile: { id: "p1", is_primary: false },
  installed: true,
  mine: [] as unknown[],
}));
const refreshRequests = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }));

vi.mock("sonner", () => ({ toast }));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: { id: 7, role: "user" } }),
  useOptionalAuth: () => null,
}));
vi.mock("@/hooks/useCurrentProfile", () => ({
  useCurrentProfile: () => ({ profile: state.profile }),
}));
vi.mock("@/hooks/queries/pluginSettings", () => ({
  usePluginSettingsList: () => ({
    data: {
      installations: state.installed ? [{ id: 42, plugin_id: "ccoggle.myrequests" }] : [],
    },
  }),
}));
vi.mock("@/hooks/queries/useRequests", async (importOriginal) => {
  const idle = () => ({ mutate: vi.fn(), isPending: false });
  return {
    ...(await importOriginal<typeof import("@/hooks/queries/useRequests")>()),
    invalidateRequestSurfaces: refreshRequests,
    useMyMediaRequests: () => ({ data: state.mine, isLoading: false, isError: false }),
    useMediaRequest: () => ({ data: state.mine[0] }),
    useRequestFeatureStatus: () => ({ data: undefined }),
    useCancelMediaRequest: idle,
    useCreateMediaRequest: idle,
    useRemoveFailedMediaRequest: idle,
    useToggleRequestFollow: idle,
  };
});
vi.mock("@/hooks/queries/admin/users", () => ({ useAdminUsers: () => ({ data: [] }) }));
vi.mock("@/hooks/queries/admin/requests", () => {
  const idle = () => ({ mutate: vi.fn(), mutateAsync: vi.fn(), isPending: false });
  return {
    useAdminRequestCounts: () => ({ data: undefined, isError: true }),
    useAdminRequestQueue: () => ({
      data: { pages: [{ items: state.mine }] },
      isPending: false,
      isError: false,
    }),
    useRefreshRequestQueue: () => ({ refresh: vi.fn(), isRefreshing: false }),
    useApproveMediaRequest: idle,
    useDeclineMediaRequest: idle,
    useRetryMediaRequest: idle,
    useAdminCancelMediaRequest: idle,
    useBulkRequestAction: () => ({ run: vi.fn(), reset: vi.fn(), isRunning: false }),
  };
});
vi.mock("@/hooks/queries/watchlistTitles", () => ({
  useToggleWatchlistTitle: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/useCanRequest", () => ({ useProfileRequestsAllowed: () => false }));
vi.mock("@/playback/watchPlaybackContext", () => ({ useWatchPlaybackController: () => ({}) }));
vi.mock("@/hooks/useViewTransition", () => ({ useViewTransitionNavigate: () => vi.fn() }));
vi.mock("@/components/ViewTransitionLink", () => ({
  default: ({ children }: { children: ReactNode }) => <a href="/x">{children}</a>,
}));

/** The plugin, as the fake server answers for it. */
let server: { cancel: unknown; records: Cancellation[]; post: { status: number; body: unknown } };
let lists = 0;

function record(recordState: CancellationState): Cancellation {
  return {
    request_id: "r1",
    media_type: "movie",
    tmdb_id: 5,
    title: "Heat",
    state: recordState,
    started_at: "2026-01-01T00:00:00Z",
    finished_at: null,
  };
}

function request(overrides: Partial<MediaRequest> = {}): MediaRequest {
  return {
    id: "r1",
    provider: "tmdb",
    media_type: "movie",
    tmdb_id: 5,
    title: "Heat",
    status: "downloading",
    outcome: "active",
    requested_by_user_id: 7,
    requested_by_profile_id: "p1",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

/** A client with the app's own defaults, so staleness behaves as it does there. */
function wrapper() {
  const client = new QueryClient({
    defaultOptions: { queries: { ...appQueryClient.getDefaultOptions().queries, retry: false } },
  });
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  );
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
  state.profile = { id: "p1", is_primary: false };
  state.installed = true;
  state.mine = [request()];
  server = { cancel: true, records: [], post: { status: 202, body: {} } };
  lists = 0;
  setAccessToken("token");
  setProfileId("p1");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/api/capabilities")) return json(200, { cancel: server.cancel });
    if (init.method === "POST") return json(server.post.status, server.post.body);
    lists += 1;
    return json(200, { cancellations: server.records });
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("who may cancel a sent request", () => {
  const viewer = (id: string, primary: boolean, actingAdmin = false) => ({
    userId: 7,
    profile: { id, is_primary: primary } as Profile,
    actingAdmin,
  });

  it("is the profile that made it, the primary profile, or an admin", () => {
    expect(canStopSentRequest(request(), viewer("p1", false))).toBe(true);
    expect(canStopSentRequest(request(), viewer("p2", false))).toBe(false);
    expect(canStopSentRequest(request(), viewer("p2", true))).toBe(true);
    const othersRequest = request({ requested_by_user_id: 9 });
    expect(canStopSentRequest(othersRequest, viewer("p1", true))).toBe(false);
    expect(canStopSentRequest(othersRequest, viewer("p1", true, true))).toBe(true);
  });

  it("leaves unsent and closed requests alone", () => {
    const own = viewer("p1", false);
    expect(canStopSentRequest(request({ status: "approved" }), own)).toBe(false);
    expect(canStopSentRequest(request({ outcome: "failed" }), own)).toBe(false);
  });
});

it.each([
  [
    "jellyseerr_request",
    "Someone asked for this in Jellyseerr too, so it can't be cancelled here.",
  ],
  ["already_delivered", "This has already arrived."],
  ["other_seasons", "This show has other seasons on the way, so it can't be cancelled here yet."],
  ["already_closed", "This request can't be cancelled any more."],
  ["not_found", "This request can't be cancelled any more."],
  ["not_supported", "This request can't be cancelled here."],
  ["rate_limited", "Too many cancels in a row. Try again in 3 minutes."],
  ["busy", "Couldn't stop it just now. Try again in a minute."],
  ["something_new", "Couldn't stop it just now. Try again in a minute."],
])("says why %s was refused", async (code, text) => {
  server.post = { status: 409, body: { error: { code, retry_after_seconds: 121 } } };
  const { result } = renderHook(() => usePluginCancel(), { wrapper: wrapper() });
  await waitFor(() => expect(result.current.available).toBe(true));
  act(() => result.current.start(request()));
  await waitFor(() => expect(toast.error).toHaveBeenCalledWith(text));
});

it("gives a general wait when the limit has no time", () => {
  expect(refusalText("rate_limited")).toBe(
    "Too many cancels in a row. Try again in a few minutes.",
  );
});

describe("usePluginCancel", () => {
  it.each([
    ["no plugin", () => (state.installed = false)],
    ["cancelling off", () => (server.cancel = false)],
  ])("offers nothing with %s", async (_name, arrange) => {
    arrange();
    const { result } = renderHook(() => usePluginCancel(), { wrapper: wrapper() });
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(result.current.available).toBe(false);
    expect(result.current.canStop(request())).toBe(false);
    expect(lists).toBe(0);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it.each([
    ["cancelled", () => toast.success, "Request cancelled"],
    ["arrived", () => toast, ARRIVED_TEXT],
    ["gave_up", () => toast.error, GAVE_UP_TEXT],
  ] as const)(
    "announces a watched cancel turning %s once across two screens, then stops polling",
    async (end, channel, text) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { result } = renderHook(() => [usePluginCancel(), usePluginCancel()] as const, {
        wrapper: wrapper(),
      });
      await waitFor(() => expect(lists).toBe(1));
      await waitFor(() => expect(result.current[0].available).toBe(true));

      server.records = [record("cancelling")];
      act(() => result.current[0].start(request()));
      await waitFor(() => expect(result.current[1].isCancelling("r1")).toBe(true));
      expect(result.current[1].canStop(request())).toBe(false);
      expect(toast.success).toHaveBeenCalledWith("Cancelling. This can take a few minutes.");

      toast.success.mockClear();
      server.records = [record(end)];
      await act(() => vi.advanceTimersByTimeAsync(CANCEL_POLL_INTERVAL));
      await waitFor(() => expect(result.current[1].isCancelling("r1")).toBe(false));
      const calls = [...toast.mock.calls, ...toast.success.mock.calls, ...toast.error.mock.calls];
      expect(calls).toHaveLength(1);
      expect(channel()).toHaveBeenCalledWith(text);

      const settled = lists;
      await act(() => vi.advanceTimersByTimeAsync(CANCEL_POLL_INTERVAL * 3));
      expect(lists).toBe(settled);
    },
  );

  it("reads the list again when a screen mounts later", async () => {
    const screens = { wrapper: wrapper() };
    const first = renderHook(() => usePluginCancel(), screens);
    await waitFor(() => expect(lists).toBe(1));
    await waitFor(() => expect(first.result.current.available).toBe(true));
    first.unmount();
    renderHook(() => usePluginCancel(), screens);
    await waitFor(() => expect(lists).toBe(2));
  });

  it("says cancelled at once on a 200", async () => {
    server.post = { status: 200, body: {} };
    const { result } = renderHook(() => usePluginCancel(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.available).toBe(true));
    act(() => result.current.start(request()));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Request cancelled"));
    expect(toast.success).toHaveBeenCalledTimes(1);
    expect(result.current.isCancelling("r1")).toBe(false);
    expect(refreshRequests).toHaveBeenCalled();
  });

  it("refreshes the lists without a toast when a record disappears", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    server.records = [record("cancelling")];
    const { result } = renderHook(() => usePluginCancel(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.isCancelling("r1")).toBe(true));
    server.records = [];
    await act(() => vi.advanceTimersByTimeAsync(CANCEL_POLL_INTERVAL));
    await waitFor(() => expect(result.current.isCancelling("r1")).toBe(false));
    expect(refreshRequests).toHaveBeenCalledTimes(1);
    expect(toast).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("asks again later after a malformed capability answer", async () => {
    let asked = 0;
    const answer = fetch;
    vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
      if (url.endsWith("/api/capabilities")) asked += 1;
      return answer(url, init);
    });
    server.cancel = "yes";
    const screens = { wrapper: wrapper() };
    const first = renderHook(() => usePluginCancel(), screens);
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(asked).toBe(1);
    expect(first.result.current.available).toBe(false);
    first.unmount();
    server.cancel = true;
    const second = renderHook(() => usePluginCancel(), screens);
    await waitFor(() => expect(second.result.current.available).toBe(true));
    expect(asked).toBe(2);
  });

  it("says nothing about records already finished on load", async () => {
    server.records = [record("cancelled"), { ...record("gave_up"), request_id: "r2" }];
    const { result } = renderHook(() => usePluginCancel(), { wrapper: wrapper() });
    await waitFor(() => expect(result.current.records).toHaveLength(2));
    expect(toast).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("screens while Silo calls a request being cancelled failed", () => {
  beforeEach(() => {
    server.records = [record("cancelling")];
  });

  it("keeps the row on the way, with no error or Remove", async () => {
    state.mine = [request({ outcome: "failed", last_error: "download removed" })];
    render(<Requests />, { wrapper: wrapper() });
    expect(await screen.findByText("Cancelling...")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /On the way/ })).toBeInTheDocument();
    expect(screen.queryByText("download removed")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Remove|Cancel/ })).not.toBeInTheDocument();
  });

  it("offers no Request button on the title page", async () => {
    state.mine = [];
    const item = {
      media_type: "movie",
      tmdb_id: 5,
      title: "Heat",
      request: { requestable: true },
    } as RequestMediaDetail;
    render(<RequestActionBar item={item} />, { wrapper: wrapper() });
    expect(await screen.findByRole("button", { name: /Cancelling/ })).toBeDisabled();
    expect(screen.queryByRole("button", { name: /Request/ })).not.toBeInTheDocument();
  });
});

describe("the admin queue", () => {
  const show = () => render(<RequestQueue />, { wrapper: wrapper() });

  it("cancels a sent request through the plugin, after its own confirmation", async () => {
    show();
    const cancel = await screen.findByRole("button", { name: /^Cancel.*Heat/ });
    act(() => cancel.click());
    expect(await screen.findByText(CONFIRM_TEXT)).toBeInTheDocument();
  });

  it("offers no action, not even Retry, while cancelling", async () => {
    state.mine = [request({ outcome: "failed" })];
    server.records = [record("cancelling")];
    show();
    expect(await screen.findByText("Cancelling...")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Retry|^Cancel/ })).not.toBeInTheDocument();
  });
});
