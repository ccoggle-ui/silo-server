// SPDX-License-Identifier: AGPL-3.0-or-later
import type { StreamVariant } from "../api/types";

export const PREFERRED_VARIANT_STORAGE_KEY = "grainwave.livetv.preferredVariant";

export type PreferredVariantOption = "auto" | StreamVariant;

const VALID_VARIANTS = new Set<string>(["source", "aac", "p720_60", "p1080_30", "p720_30"]);

function isPreferredVariantOption(value: string): value is PreferredVariantOption {
  return value === "auto" || VALID_VARIANTS.has(value);
}

export function getPreferredVariant(): PreferredVariantOption {
  if (typeof window === "undefined") {
    return "auto";
  }
  try {
    const raw = window.localStorage.getItem(PREFERRED_VARIANT_STORAGE_KEY);
    if (raw && isPreferredVariantOption(raw)) {
      return raw;
    }
    return "auto";
  } catch {
    return "auto";
  }
}

export function setPreferredVariant(value: PreferredVariantOption): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(PREFERRED_VARIANT_STORAGE_KEY, value);
  } catch {
    // Ignore storage failures (for example restricted browsing contexts).
  }
}

export function formatVariantLabel(variant: StreamVariant | string): string {
  switch (variant) {
    case "source":
      return "Original";
    case "aac":
      return "AAC Audio";
    case "p720_60":
      return "720p 60fps";
    case "p1080_30":
      return "1080p 30fps";
    case "p720_30":
      return "720p 30fps";
    default:
      return variant;
  }
}
