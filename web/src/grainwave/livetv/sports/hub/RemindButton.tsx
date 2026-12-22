// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { Bell, BellOff, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { GatewayProblemError } from "../../api/gatewayClient";
import { useLiveTvReminders, useToggleLiveTvReminder } from "../../api/queries";
import type { ScheduleGameDto } from "../../api/types";
import { showErrorToast } from "../../components/SportsTeamBadge";
import { BoardButton } from "../ui/BoardKit";

export interface RemindButtonProps {
  baseUrl: string | null;
  game: ScheduleGameDto;
  /** Undefined until the game's channels are known, null when none can be played. */
  channelId: number | null | undefined;
  className?: string;
}

/** Sets or removes the reminder of a game that has not started; see `canRemind`. */
export function RemindButton({ baseUrl, game, channelId, className }: RemindButtonProps) {
  const remindersQuery = useLiveTvReminders(baseUrl);
  const toggleReminder = useToggleLiveTvReminder(baseUrl);
  const hasReminder = (remindersQuery.data?.reminders ?? []).some(
    (reminder) => reminder.kind === "game" && reminder.refId === game.id,
  );
  const hasChannel = channelId !== undefined && channelId !== null;

  const handleToggle = () => {
    if (toggleReminder.isPending) {
      return;
    }
    toggleReminder.mutate(
      {
        kind: "game",
        refId: game.id,
        channelId: hasChannel ? String(channelId) : "",
        startUtc: game.startUtc,
        title: game.title,
      },
      {
        onError: (error) =>
          showErrorToast(
            error instanceof GatewayProblemError && error.status === 412
              ? "Your reminders were just changed somewhere else. Try again."
              : `Unable to update the reminder. ${error.message}`,
          ),
      },
    );
  };

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <BoardButton
        tone={hasReminder ? "raised" : "solid"}
        // The gateway rejects a reminder without a channel, but one can always be removed.
        disabled={!remindersQuery.data || !(hasReminder || hasChannel)}
        onClick={handleToggle}
        className={cn("w-full", className)}
      >
        {toggleReminder.isPending ? (
          <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        ) : hasReminder ? (
          <BellOff aria-hidden="true" />
        ) : (
          <Bell aria-hidden="true" />
        )}
        {hasReminder ? "Remove reminder" : "Remind me"}
      </BoardButton>
      {channelId === null && !hasReminder ? (
        <p className="text-muted-foreground min-w-0 text-base">
          You can set a reminder once a channel is matched to this game.
        </p>
      ) : null}
    </div>
  );
}
