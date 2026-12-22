// SPDX-License-Identifier: AGPL-3.0-or-later

/** The WCAG minimum for large text and graphics. */
export const MIN_CONTRAST = 3.0;

const LIGHTEN_STEPS = 50;
const BLACK_HEX = "#000000";
const WHITE_HEX = "#ffffff";
const BLACK_RGB: readonly [number, number, number] = [0, 0, 0];
const WHITE_RGB: readonly [number, number, number] = [255, 255, 255];

/** Teams whose logo has the color of their own slab and gets lost on it. */
const LOGO_LOST_ON_SLAB = /\/(?:nba\/.*\/(?:hou|phi)|mlb\/.*\/(?:pit|sf|min))\.png/;

type Rgb = readonly [number, number, number];

function parseHex(raw: string | null | undefined): Rgb | null {
  const text = raw?.trim();
  if (!text || !/^#[0-9a-f]{6}$/i.test(text)) {
    return null;
  }
  return [
    Number.parseInt(text.slice(1, 3), 16),
    Number.parseInt(text.slice(3, 5), 16),
    Number.parseInt(text.slice(5, 7), 16),
  ];
}

function formatHex([r, g, b]: Rgb): string {
  const toByte = (channel: number) =>
    Math.max(0, Math.min(255, Math.round(channel)))
      .toString(16)
      .padStart(2, "0");
  return `#${toByte(r)}${toByte(g)}${toByte(b)}`;
}

function linearChannel(channel: number): number {
  const normalized = channel / 255;
  return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]: Rgb): number {
  return 0.2126 * linearChannel(r) + 0.7152 * linearChannel(g) + 0.0722 * linearChannel(b);
}

function contrastRgb(first: Rgb, second: Rgb): number {
  const a = luminance(first);
  const b = luminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function lightenRgb([r, g, b]: Rgb, amount: number): Rgb {
  return [
    Math.round(r + (255 - r) * amount),
    Math.round(g + (255 - g) * amount),
    Math.round(b + (255 - b) * amount),
  ];
}

/** The WCAG contrast ratio of two `#rrggbb` colors, from 1 to 21. */
export function contrast(first: string, second: string): number {
  const a = parseHex(first);
  const b = parseHex(second);
  if (!a || !b) {
    return 1;
  }
  return contrastRgb(a, b);
}

/**
 * Picks a readable accent on `card`: takes the lighter of `color` and `altColor` (`#rrggbb`) and
 * mixes in white until it reaches `MIN_CONTRAST` against `card`. Returns `fallback` when neither
 * parses or when `card` is too light for even white to reach the threshold.
 */
export function accent(
  color: string | null | undefined,
  altColor: string | null | undefined,
  card: string,
  fallback: string,
): string {
  const cardRgb = parseHex(card);
  if (!cardRgb) {
    return fallback;
  }
  const primary = parseHex(color);
  const alternate = parseHex(altColor);
  let base: Rgb | null = primary;
  if (alternate && (!base || luminance(alternate) > luminance(base))) {
    base = alternate;
  }
  if (!base) {
    return fallback;
  }
  for (let step = 0; step <= LIGHTEN_STEPS; step += 1) {
    const candidate = lightenRgb(base, step / LIGHTEN_STEPS);
    if (contrastRgb(candidate, cardRgb) >= MIN_CONTRAST) {
      return formatHex(candidate);
    }
  }
  return fallback;
}

/** Black or white, whichever reads better on `slab`. */
export function textOn(slab: string): "#ffffff" | "#000000" {
  const slabRgb = parseHex(slab);
  if (!slabRgb) {
    return WHITE_HEX;
  }
  return contrastRgb(WHITE_RGB, slabRgb) >= contrastRgb(BLACK_RGB, slabRgb) ? WHITE_HEX : BLACK_HEX;
}

/** True when `logo` disappears on its team's slab color, requiring a neutral slab. */
export function isLogoLostOnSlab(logo: string | null | undefined): boolean {
  return Boolean(logo && LOGO_LOST_ON_SLAB.test(logo));
}

/** True when a dark-background (mostly white) logo reads on `slab`. */
export function takesDarkLogo(slab: string): boolean {
  const slabRgb = parseHex(slab);
  if (!slabRgb) {
    return false;
  }
  return contrastRgb(WHITE_RGB, slabRgb) >= MIN_CONTRAST;
}
