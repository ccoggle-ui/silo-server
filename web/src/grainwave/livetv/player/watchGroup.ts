// SPDX-License-Identifier: AGPL-3.0-or-later
import type { GroupFilter } from "../prefs/channelOrder";

/**
 * The channel group the viewer picked a channel from, passed to the watch page as navigation
 * state. Channel up and down move through it.
 */
interface WatchGroupState {
  liveTvGroup: GroupFilter;
}

export function watchGroupState(liveTvGroup: GroupFilter): WatchGroupState {
  return { liveTvGroup };
}

export function readWatchGroup(state: unknown): GroupFilter {
  const group =
    typeof state === "object" && state !== null && "liveTvGroup" in state
      ? state.liveTvGroup
      : null;
  return group === "favorites" || (typeof group === "number" && Number.isSafeInteger(group))
    ? group
    : "all";
}
