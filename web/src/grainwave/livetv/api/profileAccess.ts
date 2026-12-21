// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Profile } from "@/api/types";

export type LiveTvAccessBlockReason = "impersonating" | "parental_restricted";

/**
 * Returns true only when the active Silo profile has no child or parental
 * restriction settings that could be bypassed by unrated Live TV streams.
 */
export function isProfileAllowedLiveTv(profile: Profile | null | undefined): boolean {
  if (!profile) {
    return false;
  }
  if (profile.is_child) {
    return false;
  }
  if (profile.max_content_rating?.trim()) {
    return false;
  }
  if (profile.max_advisory_age != null) {
    return false;
  }
  if (profile.require_advisory_age) {
    return false;
  }
  return true;
}

export function getLiveTvAccessBlockReason({
  profile,
  isImpersonating,
}: {
  profile: Profile | null | undefined;
  isImpersonating: boolean;
}): LiveTvAccessBlockReason | null {
  if (isImpersonating) {
    return "impersonating";
  }
  if (!isProfileAllowedLiveTv(profile)) {
    return "parental_restricted";
  }
  return null;
}
