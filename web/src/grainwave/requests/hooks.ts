// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useMemo } from "react";
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { toast } from "sonner";
import {
  captureProfileRequestContext,
  isCapturedProfileAuthorityActive,
  type ProfileRequestContextSnapshot,
} from "@/api/client";
import type { MediaRequest, RequestMediaType } from "@/api/types";
import { usePluginSettingsList } from "@/hooks/queries/pluginSettings";
import { invalidateRequestSurfaces } from "@/hooks/queries/useRequests";
import { useAuth } from "@/hooks/useAuth";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { t } from "@/i18n";
import { isActingAdmin } from "@/lib/permissions";
import {
  CANCEL_PLUGIN_ID,
  CancelRefusedError,
  getCancelCapability,
  listCancellations,
  postCancellation,
  type Cancellation,
} from "./client";
import {
  ARRIVED_TEXT,
  CANCELLING_TOAST,
  GAVE_UP_TEXT,
  canStopSentRequest,
  refusalText,
} from "./rules";

export const CANCEL_POLL_INTERVAL = 5_000;
const START_KEY = ["grainwave", "cancel", "start"];

export const cancelKeys = {
  capability: (userId: number, profileId: string, installationId: number) =>
    ["grainwave", "cancel", "capability", userId, profileId, installationId] as const,
  list: (userId: number, profileId: string, installationId: number) =>
    ["grainwave", "cancel", "list", userId, profileId, installationId] as const,
};

interface StartVariables {
  request: Pick<MediaRequest, "id" | "media_type" | "tmdb_id" | "title">;
  installationId: number;
  /** The account that asked; the authority does not name it. */
  userId: number;
  authority: ProfileRequestContextSnapshot;
}

/** The session's authority, only while the query's profile is the active one. */
function authorityFor(profileId: string): ProfileRequestContextSnapshot {
  const authority = captureProfileRequestContext();
  if (authority?.profileId !== profileId) throw new CancelRefusedError("unavailable");
  return authority;
}

/**
 * Says how each watched cancel ended and refreshes the request lists. It runs
 * once per read of the list, however many screens are showing it.
 */
function announceChanges(
  previous: readonly Cancellation[],
  next: readonly Cancellation[],
  queryClient: QueryClient,
) {
  let ended = false;
  for (const before of previous) {
    if (before.state !== "cancelling") continue;
    const after = next.find((record) => record.request_id === before.request_id);
    if (after?.state === "cancelling") continue;
    ended = true;
    if (after?.state === "cancelled") toast.success(t("web.common.requests.toast.cancelled"));
    else if (after?.state === "arrived") toast(ARRIVED_TEXT);
    else if (after?.state === "gave_up") toast.error(GAVE_UP_TEXT);
  }
  if (ended) invalidateRequestSurfaces(queryClient);
}

/**
 * The plugin's cancels as the active profile sees them. Without the plugin, or
 * with cancelling off, `available` is false and everything else is empty.
 */
export function usePluginCancel() {
  const { user } = useAuth();
  const { profile } = useCurrentProfile();
  const queryClient = useQueryClient();
  const userId = user?.id ?? 0;
  const profileId = profile?.id ?? "";
  const installationId =
    usePluginSettingsList().data?.installations.find(
      (installation) => installation.plugin_id === CANCEL_PLUGIN_ID,
    )?.id ?? 0;
  const capability = useQuery({
    queryKey: cancelKeys.capability(userId, profileId, installationId),
    queryFn: ({ signal }) => getCancelCapability(installationId, authorityFor(profileId), signal),
    enabled: profileId !== "" && installationId > 0,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
  });
  const available = installationId > 0 && capability.data === true;
  const listKey = cancelKeys.list(userId, profileId, installationId);
  const list = useQuery({
    queryKey: listKey,
    queryFn: async ({ signal }) => {
      const authority = authorityFor(profileId);
      const next = await listCancellations(installationId, authority, signal);
      const previous = queryClient.getQueryData<Cancellation[]>(listKey);
      // A read that was superseded is thrown away, so it announces nothing.
      if (previous && !signal.aborted && isCapturedProfileAuthorityActive(authority)) {
        announceChanges(previous, next, queryClient);
      }
      return next;
    },
    enabled: available,
    // Read again by each screen that mounts, whatever the app's default is.
    staleTime: 0,
    // Kept while no screen is mounted, so a change is still noticed later.
    gcTime: Infinity,
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.some((record) => record.state === "cancelling")
        ? CANCEL_POLL_INTERVAL
        : false,
  });
  const starting = useMutationState({
    filters: { mutationKey: START_KEY, status: "pending" },
    select: (mutation) => mutation.state.variables as StartVariables,
  });

  const records = useMemo(() => (available ? (list.data ?? []) : []), [available, list.data]);
  const actingAdmin = isActingAdmin(user, profile);

  /** Whether this request is being cancelled, including while the POST runs. */
  const isCancelling = useCallback(
    (requestId: string | undefined) =>
      records.some((r) => r.request_id === requestId && r.state === "cancelling") ||
      starting.some(
        (s) =>
          s.userId === userId && s.authority.profileId === profileId && s.request.id === requestId,
      ),
    [records, starting, userId, profileId],
  );

  /** The same for a title, whose page may not name the request being cancelled. */
  const isCancellingTitle = (
    requestId: string | undefined,
    mediaType: RequestMediaType,
    tmdbId: number,
  ) =>
    isCancelling(requestId) ||
    records.some(
      (r) => r.state === "cancelling" && r.media_type === mediaType && r.tmdb_id === tmdbId,
    ) ||
    starting.some(
      (s) =>
        s.userId === userId &&
        s.authority.profileId === profileId &&
        s.request.media_type === mediaType &&
        s.request.tmdb_id === tmdbId,
    );

  const canStop = (request: MediaRequest) =>
    available &&
    !isCancelling(request.id) &&
    canStopSentRequest(request, { userId: user?.id, profile, actingAdmin });

  const mutation = useMutation({
    mutationKey: START_KEY,
    retry: false,
    mutationFn: ({ request, installationId, authority }: StartVariables) =>
      postCancellation(installationId, request.id, authority),
    onSuccess: async (state, { request, installationId, userId, authority }) => {
      if (!isCapturedProfileAuthorityActive(authority)) return;
      const key = cancelKeys.list(userId, authority.profileId, installationId);
      if (state === "cancelled") {
        toast.success(t("web.common.requests.toast.cancelled"));
        invalidateRequestSurfaces(queryClient);
      } else {
        // Shown at once, and watched even if the first read finds it finished.
        await queryClient.cancelQueries({ queryKey: key });
        // The profile or account may have changed while that ran.
        if (!isCapturedProfileAuthorityActive(authority)) return;
        queryClient.setQueryData<Cancellation[]>(key, (current = []) => [
          {
            request_id: request.id,
            media_type: request.media_type,
            tmdb_id: request.tmdb_id,
            title: request.title,
            state: "cancelling",
            started_at: new Date().toISOString(),
            finished_at: null,
          },
          ...current.filter((record) => record.request_id !== request.id),
        ]);
        toast.success(CANCELLING_TOAST);
      }
      void queryClient.invalidateQueries({ queryKey: key });
    },
    onError: (error, { installationId, userId, authority }) => {
      if (!isCapturedProfileAuthorityActive(authority)) return;
      const refusal =
        error instanceof CancelRefusedError ? error : new CancelRefusedError("unavailable");
      toast.error(refusalText(refusal.code, refusal.retryAfterSeconds));
      invalidateRequestSurfaces(queryClient);
      void queryClient.invalidateQueries({
        queryKey: cancelKeys.list(userId, authority.profileId, installationId),
      });
    },
  });

  const start = (request: StartVariables["request"]) => {
    if (!available || isCancelling(request.id)) return;
    const authority = captureProfileRequestContext();
    if (authority?.profileId !== profileId) {
      toast.error(refusalText("unavailable"));
      return;
    }
    mutation.mutate({ request, installationId, userId, authority });
  };

  return {
    available,
    records,
    canStop,
    isCancelling,
    isCancellingTitle,
    start,
  };
}
