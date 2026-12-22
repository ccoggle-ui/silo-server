// SPDX-License-Identifier: AGPL-3.0-or-later
import { useContext } from "react";
import { QueryClientContext, type QueryClient } from "@tanstack/react-query";
import { useFollowReminderSync } from "./useFollowReminderSync";

export interface FollowReminderSyncHostProps {
  allowed: boolean;
  baseUrl: string | null;
  userId: string | number | null | undefined;
  profileId: string | null | undefined;
  features: readonly string[] | null | undefined;
}

interface FollowReminderSyncRunnerProps extends FollowReminderSyncHostProps {
  queryClient: QueryClient;
}

function FollowReminderSyncRunner(props: FollowReminderSyncRunnerProps) {
  useFollowReminderSync(props);
  return null;
}

/**
 * Renderless host that keeps upcoming reminders synced with followed teams and confirmed channels.
 * No-ops outside a QueryClientProvider (for example in isolated toast tests).
 */
export function FollowReminderSyncHost(props: FollowReminderSyncHostProps) {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient || !props.allowed || !props.baseUrl) {
    return null;
  }
  return <FollowReminderSyncRunner {...props} queryClient={queryClient} />;
}
