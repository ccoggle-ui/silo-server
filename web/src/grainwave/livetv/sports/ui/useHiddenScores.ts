// SPDX-License-Identifier: AGPL-3.0-or-later
import { useState } from "react";
import type { ScheduleGameDto } from "../../api/types";
import { getSportsHideScores, setSportsHideScores } from "../../player/recordingPlayback";

/** The viewer's hide-scores setting, and the games whose scores they revealed on this screen. */
export function useHiddenScores() {
  const [hideScores, setHideScores] = useState(getSportsHideScores);
  const [revealedIds, setRevealedIds] = useState<ReadonlySet<string>>(new Set());

  return {
    hideScores,
    isRevealed: (game: ScheduleGameDto) => revealedIds.has(game.id),
    hidesScores: (game: ScheduleGameDto) => hideScores && !revealedIds.has(game.id),
    changeHideScores: (hide: boolean) => {
      setHideScores(hide);
      setSportsHideScores(hide);
      setRevealedIds(new Set());
    },
    changeRevealed: (game: ScheduleGameDto, isRevealed: boolean) =>
      setRevealedIds((ids) => {
        const next = new Set(ids);
        if (isRevealed) {
          next.add(game.id);
        } else {
          next.delete(game.id);
        }
        return next;
      }),
  };
}
