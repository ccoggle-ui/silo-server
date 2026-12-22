// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { Bell, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useOptionalAuth } from "@/hooks/useAuth";
import { useCurrentProfile } from "@/hooks/useCurrentProfile";
import { cn } from "@/lib/utils";
import { useLiveTvAccess, useLiveTvChannels, useLiveTvReminders } from "../api/queries";
import type { UserReminderDto } from "../api/types";
import { parseSportsChannelId } from "../player/recordingPlayback";
import { FollowReminderSyncHost } from "./FollowReminderSyncHost";
import { classifyReminderTiming, findDueReminders, reminderKey } from "./reminderNotifier";
import { useSettledScopeKey } from "./useFollowReminderSync";

const DUE_CHECK_INTERVAL_MS = 15_000;
/** Picks up reminders set on another device while this tab stays open. */
const REMINDER_SYNC_INTERVAL_MS = 5 * 60_000;

/** Only the fullscreen element's descendants are visible in fullscreen, so toasts move into it. */
function useToastContainer(): Element {
  const [container, setContainer] = useState<Element>(
    () => document.fullscreenElement ?? document.body,
  );
  useEffect(() => {
    const update = () => setContainer(document.fullscreenElement ?? document.body);
    document.addEventListener("fullscreenchange", update);
    return () => document.removeEventListener("fullscreenchange", update);
  }, []);
  return container;
}

/** Shows a toast for each reminder about to start, on any page, while a tab is open. */
export function ReminderToastHost() {
  const navigate = useNavigate();
  const auth = useOptionalAuth();
  const { profile } = useCurrentProfile();
  const { allowed, baseUrl, me } = useLiveTvAccess();
  const viewerKey = `${auth?.user?.id ?? ""}|${profile?.id ?? ""}`;
  const isViewerSettled = useSettledScopeKey(viewerKey);
  const effectiveAllowed = allowed && isViewerSettled;
  const { data, refetch } = useLiveTvReminders(baseUrl, effectiveAllowed);
  const container = useToastContainer();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [handledKeys, setHandledKeys] = useState<ReadonlySet<string>>(() => new Set());

  // Dismissals belong to one viewer on one gateway.
  const scopeKey = `${viewerKey}|${baseUrl ?? ""}|${effectiveAllowed ? "1" : "0"}`;
  const [handledScopeKey, setHandledScopeKey] = useState(scopeKey);
  if (handledScopeKey !== scopeKey) {
    setHandledScopeKey(scopeKey);
    setHandledKeys(new Set());
  }

  // Check right away when reminders load or change, then on an interval.
  useEffect(() => {
    if (!effectiveAllowed || !data) {
      return;
    }
    const check = () => setNowMs(Date.now());
    const immediate = window.setTimeout(check, 0);
    const interval = window.setInterval(check, DUE_CHECK_INTERVAL_MS);
    return () => {
      window.clearTimeout(immediate);
      window.clearInterval(interval);
    };
  }, [data, effectiveAllowed]);

  useEffect(() => {
    if (!effectiveAllowed) {
      return;
    }
    const interval = window.setInterval(() => void refetch(), REMINDER_SYNC_INTERVAL_MS);
    return () => window.clearInterval(interval);
  }, [effectiveAllowed, refetch]);

  const due = effectiveAllowed ? findDueReminders(data?.reminders ?? [], nowMs, handledKeys) : [];
  // The channel list is large, so load it only when a toast needs a channel name.
  const channelsQuery = useLiveTvChannels(baseUrl, effectiveAllowed && due.length > 0);

  if (!effectiveAllowed) {
    return null;
  }

  const dismiss = (reminder: UserReminderDto) => {
    setHandledKeys((prev) => new Set(prev).add(reminderKey(reminder)));
  };

  return (
    <>
      <FollowReminderSyncHost
        allowed={effectiveAllowed}
        baseUrl={baseUrl}
        userId={auth?.user?.id ?? null}
        profileId={profile?.id ?? null}
        features={me?.features}
      />
      {createPortal(
        <div
          role="region"
          aria-label="Program reminders"
          aria-live="polite"
          // The padding leaves room for the card shadows, which the scroll box would otherwise clip.
          className="pointer-events-none fixed inset-x-0 bottom-(--playback-bar-clearance,0px) z-[60] ms-auto flex max-h-dvh max-w-[26rem] flex-col gap-2.5 overflow-y-auto p-4 pt-12 sm:max-w-[28rem] sm:ps-12"
        >
          {due.map((reminder) => {
            const channelId = parseSportsChannelId(reminder.channelId);
            const channel = channelsQuery.data?.channels.find((item) => item.id === channelId);
            const isLive = classifyReminderTiming(reminder.startUtc, nowMs) === "live_now";
            return (
              <div
                key={reminderKey(reminder)}
                className="border-border bg-popover text-popover-foreground ring-foreground/15 animate-in fade-in-0 slide-in-from-bottom-2 pointer-events-auto rounded-xl border p-4 shadow-2xl ring-1 motion-reduce:animate-none"
              >
                <div className="flex items-start gap-3">
                  <span className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-full">
                    <Bell className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={cn(
                        "text-xs font-semibold",
                        isLive ? "text-destructive-label" : "text-warning-label",
                      )}
                    >
                      {isLive ? "Live Now" : "Starting Soon"}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-sm font-semibold wrap-anywhere">
                      {reminder.title}
                    </p>
                    {channel ? (
                      <p className="text-muted-foreground mt-0.5 truncate text-xs">
                        {channel.name}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="mt-3 flex justify-end gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label={`Dismiss reminder for ${reminder.title}`}
                    onClick={() => dismiss(reminder)}
                  >
                    Dismiss
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    aria-label={`Watch Now: ${reminder.title}`}
                    onClick={() => {
                      dismiss(reminder);
                      void navigate(
                        channelId === null ? "/tv/reminders" : `/tv/watch/${channelId}`,
                      );
                    }}
                  >
                    <Play className="size-3.5 fill-current" aria-hidden="true" />
                    Watch Now
                  </Button>
                </div>
              </div>
            );
          })}
        </div>,
        container,
      )}
    </>
  );
}

export default ReminderToastHost;
