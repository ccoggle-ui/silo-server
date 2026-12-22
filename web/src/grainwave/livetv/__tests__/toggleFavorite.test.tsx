// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchFavorites, saveFavorites } from "../api/gatewayClient";
import { liveTvKeys, useToggleLiveTvFavorite } from "../api/queries";
import { MAX_FAVORITE_IDS } from "../prefs/channelOrder";

vi.mock("../api/gatewayClient", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/gatewayClient")>()),
  fetchFavorites: vi.fn(),
  saveFavorites: vi.fn(),
}));

const baseUrl = "http://silo.lan:8996/livetv";

function setup() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useToggleLiveTvFavorite(baseUrl), { wrapper });
  return {
    queryClient,
    toggle: (channelId: string | number) => act(() => result.current.mutateAsync(channelId)),
  };
}

describe("useToggleLiveTvFavorite", () => {
  beforeEach(() => {
    vi.mocked(fetchFavorites).mockReset();
    vi.mocked(saveFavorites).mockReset();
  });

  it("refuses to add beyond MAX_FAVORITE_IDS, counting unavailable channels", async () => {
    const { queryClient, toggle } = setup();
    const full = Array.from({ length: MAX_FAVORITE_IDS }, (_, i) => `missing-${i}`);
    queryClient.setQueryData(liveTvKeys.favorites(baseUrl), { etag: "f1", channelIds: full });

    await expect(toggle(42)).rejects.toThrow(
      `You can have up to ${MAX_FAVORITE_IDS} favourites. Remove one to add another.`,
    );
    expect(saveFavorites).not.toHaveBeenCalled();
  });

  it("still removes a favorite when already at MAX_FAVORITE_IDS", async () => {
    const { queryClient, toggle } = setup();
    const target = "missing-0";
    const full = Array.from({ length: MAX_FAVORITE_IDS }, (_, i) => `missing-${i}`);
    const remaining = full.slice(1);
    queryClient.setQueryData(liveTvKeys.favorites(baseUrl), { etag: "f1", channelIds: full });
    vi.mocked(saveFavorites).mockResolvedValueOnce({ etag: "f2", channelIds: remaining });

    await toggle(target);

    expect(saveFavorites).toHaveBeenCalledWith(baseUrl, remaining, "f1");
    expect(queryClient.getQueryData(liveTvKeys.favorites(baseUrl))).toEqual({
      etag: "f2",
      channelIds: remaining,
    });
  });
});
