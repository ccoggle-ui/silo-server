// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import type { ReactNode } from "react";
import { Navigate } from "react-router";
import { useLiveTvAccess } from "../../api/queries";
import { BoardSurface } from "../ui/BoardKit";
import { TeamGridSkeleton } from "./TeamTile";

/** Shows a team screen when the gateway has team pages, and leads back to Sports when it has not. */
export function TeamPagesGate({
  children,
}: {
  children: (access: { baseUrl: string | null; hasTeamChannels: boolean }) => ReactNode;
}) {
  const { baseUrl, me } = useLiveTvAccess();
  if (!me) {
    return (
      <BoardSurface>
        <TeamGridSkeleton label="Loading teams" />
      </BoardSurface>
    );
  }
  if (!me.features?.includes("sports.teams")) {
    return <Navigate to="/tv/sports" replace />;
  }
  return (
    <BoardSurface>
      {children({ baseUrl, hasTeamChannels: me.features.includes("sports.teamChannels") })}
    </BoardSurface>
  );
}
