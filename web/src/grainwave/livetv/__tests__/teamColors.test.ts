// SPDX-License-Identifier: AGPL-3.0-or-later
import { describe, expect, it } from "vitest";
import {
  accent,
  contrast,
  isLogoLostOnSlab,
  MIN_CONTRAST,
  takesDarkLogo,
  textOn,
} from "../sports/teamColors";

describe("teamColors", () => {
  const darkCard = "#151a23";
  const fallback = "#5b6678";

  it("computes WCAG contrast ratios", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 2);
    expect(contrast("#151a23", "#151a23")).toBeCloseTo(1, 5);
    expect(contrast("invalid", "#000000")).toBe(1);
  });

  it("picks the lighter team color and lightens dark accents to meet MIN_CONTRAST", () => {
    const picked = accent("#002a5c", "#4495d2", darkCard, fallback);
    expect(picked).toBe("#4495d2");
    expect(contrast(picked, darkCard)).toBeGreaterThanOrEqual(MIN_CONTRAST);

    // Very dark color alone gets lightened until contrast >= 3.0.
    const lightened = accent("#0d1520", undefined, darkCard, fallback);
    expect(lightened).not.toBe("#0d1520");
    expect(lightened).not.toBe(fallback);
    expect(contrast(lightened, darkCard)).toBeGreaterThanOrEqual(MIN_CONTRAST);
  });

  it("falls back when neither color parses or card is too light", () => {
    expect(accent(undefined, "not-hex", darkCard, fallback)).toBe(fallback);
    expect(accent("#cccccc", "#dddddd", "#ffffff", fallback)).toBe(fallback);
  });

  it("chooses readable text and dark-logo eligibility for slabs", () => {
    expect(textOn("#002a5c")).toBe("#ffffff");
    expect(textOn("#fdb827")).toBe("#000000");
    expect(takesDarkLogo("#002a5c")).toBe(true);
    expect(takesDarkLogo("#fdb827")).toBe(false);
  });

  it("detects logos that disappear on their own team slab", () => {
    expect(isLogoLostOnSlab("https://a.espncdn.com/i/teamlogos/nba/500/hou.png")).toBe(true);
    expect(isLogoLostOnSlab("https://a.espncdn.com/i/teamlogos/mlb/500/pit.png")).toBe(true);
    expect(isLogoLostOnSlab("https://a.espncdn.com/i/teamlogos/nba/500/bos.png")).toBe(false);
    expect(isLogoLostOnSlab(undefined)).toBe(false);
  });
});
