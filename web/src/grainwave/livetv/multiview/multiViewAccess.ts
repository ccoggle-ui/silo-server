// SPDX-License-Identifier: AGPL-3.0-or-later
import type { MeResponse } from "../api/types";

/*
 * Kept apart from the multi-view page so the links to it do not load the page.
 */

export const MULTI_VIEW_PATH = "/tv/multiview";

export const MAX_MULTI_VIEW_TILES = 4;

/** Each tile takes one stream slot, so the account needs enough for a full grid. */
export function canUseMultiView(me: MeResponse | null): boolean {
  return me !== null && me.streamLimit >= MAX_MULTI_VIEW_TILES;
}
