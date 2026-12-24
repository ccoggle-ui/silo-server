// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MediaRequest, Profile } from "@/api/types";
import type { Cancellation } from "./client";

export const CANCELLING_LABEL = "Cancelling...";
export const CANCELLING_TOAST = "Cancelling. This can take a few minutes.";
export const CONFIRM_TEXT =
  "This stops the download for everyone who asked for it. Anything already in your library stays.";
export const ARRIVED_TEXT = "This arrived before it could be stopped.";
export const GAVE_UP_TEXT = "Couldn't stop this one. Try again.";

export interface CancelViewer {
  userId: number | undefined;
  profile: Pick<Profile, "id" | "is_primary"> | null;
  actingAdmin: boolean;
}

/**
 * Whether the plugin would cancel this request for the viewer: it has been
 * sent, and the viewing profile made it, or is the account's primary profile,
 * or is an admin's. An approved request with something already sent is left
 * out, as the plugin refuses it.
 */
export function canStopSentRequest(
  request: Pick<
    MediaRequest,
    "status" | "outcome" | "requested_by_user_id" | "requested_by_profile_id"
  >,
  viewer: CancelViewer,
): boolean {
  if (request.outcome !== "active") return false;
  if (request.status !== "queued" && request.status !== "downloading") return false;
  if (!viewer.profile) return false;
  if (viewer.actingAdmin) return true;
  return (
    request.requested_by_user_id === viewer.userId &&
    (viewer.profile.is_primary === true || request.requested_by_profile_id === viewer.profile.id)
  );
}

export function refusalText(code: string, retryAfterSeconds?: number): string {
  switch (code) {
    case "jellyseerr_request":
      return "Someone asked for this in Jellyseerr too, so it can't be cancelled here.";
    case "already_delivered":
      return "This has already arrived.";
    case "other_seasons":
      return "This show has other seasons on the way, so it can't be cancelled here yet.";
    case "already_closed":
    case "not_found":
      return "This request can't be cancelled any more.";
    case "not_supported":
      return "This request can't be cancelled here.";
    case "rate_limited": {
      const minutes = retryAfterSeconds ? Math.ceil(retryAfterSeconds / 60) : 0;
      const wait =
        minutes === 0 ? "a few minutes" : `${minutes} ${minutes === 1 ? "minute" : "minutes"}`;
      return `Too many cancels in a row. Try again in ${wait}.`;
    }
    default:
      return "Couldn't stop it just now. Try again in a minute.";
  }
}

/** The line a finished cancel leaves under its request, if any. */
export function cancellationNote(
  record: Cancellation | undefined,
  stillActive: boolean,
): string | null {
  if (record?.state === "arrived") return ARRIVED_TEXT;
  if (record?.state === "gave_up" && stillActive) return GAVE_UP_TEXT;
  return null;
}
