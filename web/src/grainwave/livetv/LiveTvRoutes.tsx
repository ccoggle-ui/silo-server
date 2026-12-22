// SPDX-License-Identifier: AGPL-3.0-or-later
import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router";
import { LiveTvAccessGate } from "./components/LiveTvAccessGate";
import { LiveTvLayout } from "./components/LiveTvLayout";
import { MultiViewSkeleton } from "./multiview/MultiViewSkeleton";
import { LiveTvBrowsePage } from "./pages/LiveTvBrowsePage";
import { LiveTvRecordingWatchPage } from "./pages/LiveTvRecordingWatchPage";
import { LiveTvSettingsPage } from "./pages/LiveTvSettingsPage";
import { LiveTvWatchPage } from "./pages/LiveTvWatchPage";
import { RecordingsPage } from "./pages/RecordingsPage";
import { RemindersPage } from "./pages/RemindersPage";
import { SportsHubPage } from "./pages/SportsHubPage";
import { SportsTeamPage } from "./pages/SportsTeamPage";
import { SportsTeamsPage } from "./pages/SportsTeamsPage";
import { TvGuidePage } from "./pages/TvGuidePage";

const MultiViewPage = lazy(() => import("./pages/MultiViewPage"));

export function LiveTvRoutes() {
  return (
    <Routes>
      <Route
        element={
          <LiveTvAccessGate>
            <LiveTvLayout />
          </LiveTvAccessGate>
        }
      >
        <Route index element={<LiveTvBrowsePage />} />
        <Route path="guide" element={<TvGuidePage />} />
        <Route path="sports" element={<SportsHubPage />} />
        <Route path="sports/teams" element={<SportsTeamsPage />} />
        <Route path="sports/teams/:league/:teamId" element={<SportsTeamPage />} />
        <Route path="recordings" element={<RecordingsPage />} />
        <Route path="reminders" element={<RemindersPage />} />
      </Route>
      <Route
        path="watch/:channelId"
        element={
          <LiveTvAccessGate>
            <LiveTvWatchPage />
          </LiveTvAccessGate>
        }
      />
      <Route
        path="multiview"
        element={
          <LiveTvAccessGate>
            <Suspense fallback={<MultiViewSkeleton />}>
              <MultiViewPage />
            </Suspense>
          </LiveTvAccessGate>
        }
      />
      <Route
        path="recordings/:recordingId"
        element={
          <LiveTvAccessGate>
            <LiveTvRecordingWatchPage />
          </LiveTvAccessGate>
        }
      />
      <Route
        path="settings"
        element={
          <LiveTvAccessGate allowUnconfigured>
            <LiveTvLayout />
          </LiveTvAccessGate>
        }
      >
        <Route index element={<LiveTvSettingsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/tv" replace />} />
    </Routes>
  );
}

export default LiveTvRoutes;
