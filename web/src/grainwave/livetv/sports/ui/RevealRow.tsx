// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import type { ScheduleGameDto } from "../../api/types";
import { isScoreHidden } from "../spoiler";
import { BoardButton } from "./BoardKit";
import { matchupTitle } from "./gameText";

export interface RevealRowProps {
  game: ScheduleGameDto;
  /** The viewer's setting. `isRevealed` lifts it for this game. */
  hideScores: boolean;
  isRevealed: boolean;
  onRevealedChange: (game: ScheduleGameDto, isRevealed: boolean) => void;
}

/** Says that a game's scores are hidden and shows them. Nothing for a game without scores. */
export function RevealRow({ game, hideScores, isRevealed, onRevealedChange }: RevealRowProps) {
  if (!isScoreHidden(game.state, hideScores)) {
    return null;
  }
  return (
    <div className="bg-card flex flex-wrap items-center justify-between gap-x-3 ps-3">
      <p role="status" className="py-2 text-base">
        {isRevealed ? "Scores shown for this game" : "Scores hidden"}
      </p>
      {/* One button for both, so that focus stays where it is. */}
      <BoardButton
        aria-label={`${isRevealed ? "Hide" : "Reveal"} scores of ${matchupTitle(game)}`}
        onClick={() => onRevealedChange(game, !isRevealed)}
      >
        {isRevealed ? "Hide" : "Reveal"}
      </BoardButton>
    </div>
  );
}
