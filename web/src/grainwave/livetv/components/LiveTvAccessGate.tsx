// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import type { ReactNode } from "react";
import { Link, Navigate } from "react-router";
import { useQueryClient } from "@tanstack/react-query";
import { AlertCircle, RefreshCw, Settings, ShieldAlert, WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { GatewayProblemError, GatewayUnreachableError } from "../api/gatewayClient";
import { liveTvKeys, useLiveTvAccess } from "../api/queries";

export interface LiveTvAccessGateProps {
  allowUnconfigured?: boolean;
  children: ReactNode;
}

export function LiveTvAccessGate({ allowUnconfigured = false, children }: LiveTvAccessGateProps) {
  const queryClient = useQueryClient();
  const { allowed, blockReason, isLoading, baseUrl, me, error } = useLiveTvAccess();

  if (blockReason === "parental_restricted") {
    return <Navigate to="/" replace />;
  }

  if (blockReason === "impersonating") {
    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-lg items-center justify-center py-8">
        <div className="border-border bg-card flex w-full flex-col items-center gap-4 rounded-2xl border p-8 text-center shadow-sm">
          <div className="bg-warning/15 text-warning flex size-12 items-center justify-center rounded-full">
            <ShieldAlert className="size-6" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h1 className="text-foreground text-xl font-semibold tracking-tight">
              Live TV isn&apos;t available while impersonating
            </h1>
            <p className="text-muted-foreground text-sm leading-relaxed">
              Live TV is disabled during admin impersonation sessions. End impersonation to access
              Live TV with your own account.
            </p>
          </div>
          <Button asChild className="mt-2">
            <Link to="/">Back to Home</Link>
          </Button>
        </div>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="w-full space-y-6" aria-busy="true" aria-label="Loading Live TV">
        <div className="border-border/70 flex flex-wrap items-center justify-between gap-4 border-b pb-4">
          <div className="flex items-center gap-3">
            <Skeleton className="h-7 w-24" />
            <Skeleton className="h-9 w-64 rounded-lg" />
          </div>
          <Skeleton className="h-6 w-24 rounded-full" />
        </div>
        <div className="space-y-3">
          <Skeleton className="h-10 w-full max-w-md rounded-lg" />
          <div className="flex gap-2">
            <Skeleton className="h-8 w-28 rounded-full" />
            <Skeleton className="h-8 w-24 rounded-full" />
            <Skeleton className="h-8 w-24 rounded-full" />
          </div>
        </div>
        <div className="space-y-3">
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
          <Skeleton className="h-20 w-full rounded-xl" />
        </div>
      </div>
    );
  }

  if (allowUnconfigured) {
    return <>{children}</>;
  }

  const handleRetryDiscovery = () => {
    void queryClient.invalidateQueries({ queryKey: liveTvKeys.discovery() });
    if (baseUrl) {
      void queryClient.invalidateQueries({ queryKey: liveTvKeys.me(baseUrl) });
    }
  };

  if (!baseUrl) {
    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-lg items-center justify-center py-8">
        <div className="border-border bg-card flex w-full flex-col items-center gap-4 rounded-2xl border p-8 text-center shadow-sm">
          <div className="bg-muted text-muted-foreground flex size-12 items-center justify-center rounded-full">
            <WifiOff className="size-6" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h1 className="text-foreground text-xl font-semibold tracking-tight">
              Live TV gateway unreachable
            </h1>
            <p className="text-muted-foreground text-sm leading-relaxed">
              Could not reach a Live TV gateway on this server or local network. Check your gateway
              connection or configure a custom gateway URL.
            </p>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
            <Button type="button" onClick={handleRetryDiscovery}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Retry
            </Button>
            <Button asChild variant="outline">
              <Link to="/tv/settings">
                <Settings className="size-4" aria-hidden="true" />
                Live TV Settings
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!allowed) {
    const isNotEnabled =
      (error instanceof GatewayProblemError &&
        (error.code === "livetv_not_enabled" || error.status === 403)) ||
      (me !== null && !me.enabled);

    if (isNotEnabled) {
      return (
        <div className="mx-auto flex min-h-[60vh] w-full max-w-lg items-center justify-center py-8">
          <div className="border-border bg-card flex w-full flex-col items-center gap-4 rounded-2xl border p-8 text-center shadow-sm">
            <div className="bg-warning/15 text-warning flex size-12 items-center justify-center rounded-full">
              <ShieldAlert className="size-6" aria-hidden="true" />
            </div>
            <div className="space-y-2">
              <h1 className="text-foreground text-xl font-semibold tracking-tight">
                Live TV is not enabled for your account
              </h1>
              <p className="text-muted-foreground text-sm leading-relaxed">
                Ask your server administrator to enable Live TV for your Silo account.
              </p>
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
              <Button asChild variant="outline">
                <Link to="/">Back to Home</Link>
              </Button>
              <Button asChild variant="ghost">
                <Link to="/tv/settings">
                  <Settings className="size-4" aria-hidden="true" />
                  Live TV Settings
                </Link>
              </Button>
            </div>
          </div>
        </div>
      );
    }

    const isUnreachable = error instanceof GatewayUnreachableError;

    return (
      <div className="mx-auto flex min-h-[60vh] w-full max-w-lg items-center justify-center py-8">
        <div className="border-border bg-card flex w-full flex-col items-center gap-4 rounded-2xl border p-8 text-center shadow-sm">
          <div className="bg-destructive/15 text-destructive flex size-12 items-center justify-center rounded-full">
            {isUnreachable ? (
              <WifiOff className="size-6" aria-hidden="true" />
            ) : (
              <AlertCircle className="size-6" aria-hidden="true" />
            )}
          </div>
          <div className="space-y-2">
            <h1 className="text-foreground text-xl font-semibold tracking-tight">
              {isUnreachable ? "Live TV gateway unreachable" : "Unable to load Live TV"}
            </h1>
            <p className="text-muted-foreground text-sm leading-relaxed">
              {error?.message ?? "An unexpected error occurred while checking Live TV access."}
            </p>
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
            <Button type="button" onClick={handleRetryDiscovery}>
              <RefreshCw className="size-4" aria-hidden="true" />
              Retry
            </Button>
            <Button asChild variant="outline">
              <Link to="/tv/settings">
                <Settings className="size-4" aria-hidden="true" />
                Live TV Settings
              </Link>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

export default LiveTvAccessGate;
