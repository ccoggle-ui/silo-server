// SPDX-License-Identifier: AGPL-3.0-or-later

/** Every focusable part of the board uses one of these two outlines. */
export const BOARD_FOCUS =
  "focus-visible:outline-3 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-foreground";
/** For parts inside a box that clips, such as a sideways list. */
export const BOARD_FOCUS_INSET =
  "focus-visible:outline-3 focus-visible:outline-solid focus-visible:-outline-offset-3 focus-visible:outline-foreground";

/** Lays game cards out in as many columns as fit the `@container/main` around them. */
export const GAME_GRID =
  "grid grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))] gap-2 @2xl/main:grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] @[90rem]/main:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]";
/** For each `<li>` of a long grid: cards off screen are not laid out or painted. */
export const GAME_GRID_ITEM =
  "min-w-0 [contain-intrinsic-size:auto_9rem] [content-visibility:auto]";
