// SPDX-License-Identifier: AGPL-3.0-or-later
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { fetchSportsGameDetail } from "../../api/gatewayClient";
import { liveTvKeys } from "../../api/queries";
import type { ScheduleGameDto } from "../../api/types";
import { showErrorToast } from "../../components/SportsTeamBadge";
import { sportsWatchState } from "../../player/sportsWatch";
import { tuneOrder } from "../tuneOrder";

const DETAIL_STALE_MS = 30_000;

export interface UseTuneGameOptions {
  baseUrl: string | null;
  tz: string;
  gatewayRanked: boolean;
  /** Called when no channel could be started, to offer the game's channel list instead. */
  onUnavailable: (game: ScheduleGameDto) => void;
}

/** Plays a game's first channel. The schedule has only a channel count, so this reads the list first. */
export function useTuneGame({ baseUrl, tz, gatewayRanked, onUnavailable }: UseTuneGameOptions) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const mutation = useMutation({
    mutationFn: async (game: ScheduleGameDto) => {
      if (!baseUrl) {
        throw new Error("Live TV gateway URL is required.");
      }
      const detail = await queryClient.fetchQuery({
        queryKey: liveTvKeys.sportsGameDetail(baseUrl, game.id, tz),
        queryFn: ({ signal }) => fetchSportsGameDetail(baseUrl, game.id, tz, signal),
        staleTime: DETAIL_STALE_MS,
      });
      return tuneOrder(detail.channels, gatewayRanked);
    },
  });

  const tuneGame = (game: ScheduleGameDto) => {
    if (mutation.isPending) {
      return;
    }
    // Callbacks given here do not run once the page is gone, so a slow answer cannot pull the
    // viewer away from wherever they went.
    mutation.mutate(game, {
      onSuccess: (targets) => {
        const target = targets[0];
        if (target) {
          void navigate(`/tv/watch/${target.streamId}`, {
            state: sportsWatchState(game.title, targets, target.channelId),
          });
          return;
        }
        showErrorToast("No channel for this game can be played here yet.");
        onUnavailable(game);
      },
      onError: (error) => {
        showErrorToast(`Unable to start this game. ${error.message}`);
        onUnavailable(game);
      },
    });
  };

  return { tuneGame, tuningGameId: mutation.isPending ? mutation.variables.id : null };
}
