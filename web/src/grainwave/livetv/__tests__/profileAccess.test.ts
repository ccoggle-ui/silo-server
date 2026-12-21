// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import type { Profile } from "@/api/types";
import { getLiveTvAccessBlockReason, isProfileAllowedLiveTv } from "../api/profileAccess";

function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    id: "profile-1",
    name: "Adult",
    avatar: "",
    has_pin: false,
    is_child: false,
    is_primary: true,
    max_content_rating: "",
    max_advisory_age: null,
    require_advisory_age: false,
    quality_preference: "auto",
    language: "en",
    subtitle_language: "en",
    subtitle_mode: "off",
    auto_skip_intro: false,
    auto_skip_credits: false,
    library_restrictions_enabled: false,
    allowed_library_ids: null,
    max_playback_quality: "original",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("profileAccess", () => {
  it("allows an unrestricted adult profile", () => {
    const profile = makeProfile();
    expect(isProfileAllowedLiveTv(profile)).toBe(true);
    expect(getLiveTvAccessBlockReason({ profile, isImpersonating: false })).toBeNull();
  });

  it("blocks when profile is missing", () => {
    expect(isProfileAllowedLiveTv(null)).toBe(false);
    expect(isProfileAllowedLiveTv(undefined)).toBe(false);
    expect(getLiveTvAccessBlockReason({ profile: null, isImpersonating: false })).toBe(
      "parental_restricted",
    );
  });

  it("blocks child profiles", () => {
    const profile = makeProfile({ is_child: true });
    expect(isProfileAllowedLiveTv(profile)).toBe(false);
    expect(getLiveTvAccessBlockReason({ profile, isImpersonating: false })).toBe(
      "parental_restricted",
    );
  });

  it("blocks profiles with max_content_rating set", () => {
    const profile = makeProfile({ max_content_rating: "PG-13" });
    expect(isProfileAllowedLiveTv(profile)).toBe(false);
    expect(isProfileAllowedLiveTv(makeProfile({ max_content_rating: "   " }))).toBe(true);
  });

  it("blocks profiles with max_advisory_age set", () => {
    expect(isProfileAllowedLiveTv(makeProfile({ max_advisory_age: 13 }))).toBe(false);
    expect(isProfileAllowedLiveTv(makeProfile({ max_advisory_age: 0 }))).toBe(false);
  });

  it("blocks profiles with require_advisory_age enabled", () => {
    expect(isProfileAllowedLiveTv(makeProfile({ require_advisory_age: true }))).toBe(false);
  });

  it("blocks impersonating sessions even for unrestricted profiles", () => {
    const profile = makeProfile();
    expect(getLiveTvAccessBlockReason({ profile, isImpersonating: true })).toBe("impersonating");
  });
});
