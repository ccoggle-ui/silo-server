// SPDX-License-Identifier: AGPL-3.0-or-later
import { Navigate, Route, Routes } from "react-router";
import { LiveTvAccessGate } from "./components/LiveTvAccessGate";
import { LiveTvLayout } from "./components/LiveTvLayout";
import { LiveTvBrowsePage } from "./pages/LiveTvBrowsePage";
import { LiveTvSettingsPage } from "./pages/LiveTvSettingsPage";
import { LiveTvWatchPage } from "./pages/LiveTvWatchPage";
import { TvGuidePage } from "./pages/TvGuidePage";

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
