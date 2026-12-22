// SPDX-License-Identifier: AGPL-3.0-or-later
import type { CSSProperties } from "react";

/** The width of a capital in em, in the board's bold type with wide tracking. Rounded up. */
function letterWidth(letter: string): number {
  if (letter === "M" || letter === "W") {
    return 0.79;
  }
  if (letter === "I") {
    return 0.31;
  }
  return /[EFJL\d]/.test(letter) ? 0.53 : 0.61;
}

/**
 * The style that goes with the `board-fit` class: how wide the longest word of `text` is, so that
 * the class can keep it on one line. `extra` is the width in em of an icon after the text.
 */
export function fitWord(text: string, extra = 0): CSSProperties {
  const words = text
    .toUpperCase()
    .split(/[\s-]+/)
    .map((word) => [...word].reduce((width, letter) => width + letterWidth(letter), 0));
  return { "--fit-word": Math.max(1, ...words) + extra } as CSSProperties;
}
