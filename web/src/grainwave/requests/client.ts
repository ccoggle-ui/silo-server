// SPDX-License-Identifier: AGPL-3.0-or-later
// The ccoggle.myrequests plugin's cancel routes. This file is the boundary for
// plugin content, so it is the one place here that uses fetchWithSession.
import { fetchWithSession, type ProfileRequestContextSnapshot } from "@/api/client";
import { API_READ_TIMEOUT_MS, startRequestDeadline } from "@/api/requestDeadline";
import type { RequestMediaType } from "@/api/types";

export const CANCEL_PLUGIN_ID = "ccoggle.myrequests";

export type CancellationState = "cancelling" | "cancelled" | "arrived" | "gave_up";

export interface Cancellation {
  request_id: string;
  media_type: RequestMediaType;
  tmdb_id: number;
  title: string;
  state: CancellationState;
  started_at: string;
  finished_at: string | null;
}

/** A refused or failed call; `code` is the plugin's, or "unavailable". */
export class CancelRefusedError extends Error {
  constructor(
    public code: string,
    public retryAfterSeconds?: number,
  ) {
    super(`Cancel refused: ${code}`);
    this.name = "CancelRefusedError";
  }
}

/**
 * One call to the plugin, made as the captured profile. The plugin answers
 * errors as `{"error":{"code"}}`, not as v2 problems, and a 403 or 404 from it
 * says nothing about the session.
 */
async function pluginContent(
  installationId: number,
  path: string,
  authority: ProfileRequestContextSnapshot,
  init: { method: string; body?: string },
  signal?: AbortSignal,
): Promise<{ status: number; body: unknown }> {
  const deadline = startRequestDeadline(
    API_READ_TIMEOUT_MS,
    () => new DOMException("The plugin did not answer in time", "TimeoutError"),
    signal,
  );
  let status: number;
  let ok: boolean;
  let body: unknown;
  try {
    // The captured authority in full, as the v2 boundary sends it.
    const headers: Record<string, string> = {
      Accept: "application/json",
      Authorization: `Bearer ${authority.accessToken}`,
      "X-Profile-Id": authority.profileId,
      "X-Profile-Token": authority.profileToken ?? "",
    };
    const { res } = await fetchWithSession(
      `/api/v2/plugin-content/plugins/${installationId}${path}`,
      { ...init, headers, signal: deadline.signal },
      authority,
    );
    ({ status, ok } = res);
    body = await res.json();
  } catch {
    throw new CancelRefusedError("unavailable");
  } finally {
    deadline.dispose();
  }
  if (!ok) {
    const error = (body as { error?: { code?: unknown; retry_after_seconds?: unknown } } | null)
      ?.error;
    throw new CancelRefusedError(
      typeof error?.code === "string" ? error.code : "unavailable",
      typeof error?.retry_after_seconds === "number" ? error.retry_after_seconds : undefined,
    );
  }
  return { status, body };
}

export async function getCancelCapability(
  installationId: number,
  authority: ProfileRequestContextSnapshot,
  signal?: AbortSignal,
): Promise<boolean> {
  const { body } = await pluginContent(
    installationId,
    "/api/capabilities",
    authority,
    { method: "GET" },
    signal,
  );
  const cancel = (body as { cancel?: unknown } | null)?.cancel;
  // Anything else is no answer, and must not be kept as "cancelling is off".
  if (typeof cancel !== "boolean") throw new CancelRefusedError("unavailable");
  return cancel;
}

export async function listCancellations(
  installationId: number,
  authority: ProfileRequestContextSnapshot,
  signal?: AbortSignal,
): Promise<Cancellation[]> {
  const { body } = await pluginContent(
    installationId,
    "/api/cancellations",
    authority,
    { method: "GET" },
    signal,
  );
  const list = (body as { cancellations?: unknown } | null)?.cancellations;
  if (!Array.isArray(list)) throw new CancelRefusedError("unavailable");
  return list as Cancellation[];
}

/** 200: Silo cancelled it at once. 202: the plugin is still stopping it. */
export async function postCancellation(
  installationId: number,
  requestId: string,
  authority: ProfileRequestContextSnapshot,
): Promise<"cancelled" | "cancelling"> {
  const { status } = await pluginContent(installationId, "/api/cancellations", authority, {
    method: "POST",
    body: JSON.stringify({ request_id: requestId }),
  });
  return status === 202 ? "cancelling" : "cancelled";
}
