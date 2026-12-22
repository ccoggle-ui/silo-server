// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useEffect, useRef, useState } from "react";
import { Bell, BellOff, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { GatewayProblemError } from "../../api/gatewayClient";
import { useLiveTvReminders, useToggleLiveTvReminder } from "../../api/queries";
import type { ScheduleGameDto, UserReminderDto } from "../../api/types";
import { showErrorToast } from "../../components/SportsTeamBadge";
import { gameAllIds, gameHasReminder } from "../../reminders/followReminderPlan";
import { reminderKey } from "../../reminders/reminderNotifier";
import { BoardButton } from "../ui/BoardKit";

export interface RemindButtonProps {
  baseUrl: string | null;
  game: ScheduleGameDto;
  /** Undefined until the game's channels are known, null when none can be played. */
  channelId: number | null | undefined;
  className?: string;
}

function showReminderError(error: Error) {
  showErrorToast(
    error instanceof GatewayProblemError && error.status === 412
      ? "Your reminders were just changed somewhere else. Try again."
      : `Unable to update the reminder. ${error.message}`,
  );
}

/** Sets or removes the reminder of a game that has not started; see `canRemind`. */
export function RemindButton({ baseUrl, game, channelId, className }: RemindButtonProps) {
  const remindersQuery = useLiveTvReminders(baseUrl);
  const toggleReminder = useToggleLiveTvReminder(baseUrl);
  const [isRemoving, setIsRemoving] = useState(false);
  const removingRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const reminders = remindersQuery.data?.reminders ?? [];
  const hasReminder = gameHasReminder(game, reminders);
  const hasChannel = channelId !== undefined && channelId !== null;
  const isBusy = toggleReminder.isPending || isRemoving;

  const handleToggle = () => {
    if (isBusy || removingRef.current) {
      return;
    }
    if (hasReminder) {
      const gameIds = new Set(gameAllIds(game));
      const uniqueMatches: UserReminderDto[] = [];
      const seen = new Set<string>();
      for (const reminder of reminders) {
        if (
          (reminder.kind === "game" || reminder.kind === "programme") &&
          gameIds.has(reminder.refId)
        ) {
          const key = reminderKey(reminder);
          if (!seen.has(key)) {
            seen.add(key);
            uniqueMatches.push(reminder);
          }
        }
      }
      if (uniqueMatches.length === 1 && uniqueMatches[0]) {
        toggleReminder.mutate(uniqueMatches[0], { onError: showReminderError });
        return;
      }
      if (uniqueMatches.length > 1) {
        const removeNext = (queue: readonly UserReminderDto[]) => {
          const [current, ...rest] = queue;
          if (!current) {
            removingRef.current = false;
            if (mountedRef.current) {
              setIsRemoving(false);
            }
            return;
          }
          toggleReminder.mutate(current, {
            onSuccess: (data) => {
              // Skip anything the server already dropped so toggleReminder never recreates it.
              const remaining = data?.reminders
                ? rest.filter((item) =>
                    data.reminders.some(
                      (existing) => existing.kind === item.kind && existing.refId === item.refId,
                    ),
                  )
                : rest;
              removeNext(remaining);
            },
            onError: (error) => {
              removingRef.current = false;
              if (mountedRef.current) {
                setIsRemoving(false);
              }
              showReminderError(error);
            },
          });
        };
        removingRef.current = true;
        setIsRemoving(true);
        removeNext(uniqueMatches);
        return;
      }
    }

    toggleReminder.mutate(
      {
        kind: "game",
        refId: game.id,
        channelId: hasChannel ? String(channelId) : "",
        startUtc: game.startUtc,
        title: game.title,
      },
      { onError: showReminderError },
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
        {isBusy ? (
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
