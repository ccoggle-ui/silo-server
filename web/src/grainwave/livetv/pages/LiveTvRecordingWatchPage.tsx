// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useCallback } from "react";
import { useNavigate, useParams } from "react-router";
import { AlertCircle, ArrowLeft, Loader2, RefreshCw } from "lucide-react";
import { useLiveTvAccess, useLiveTvChannels, useLiveTvRecordings } from "../api/queries";
import { RecordingPlayer } from "../player/RecordingPlayer";
import { describeRecordingError } from "../player/recordingPlayback";

const STAGE_CLASS =
  "h-[calc(100dvh-2rem)] lg:h-[calc(100dvh-4rem)] min-h-[420px] w-full rounded-xl";

const ACTION_CLASS =
  "inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none";

interface WatchNoticeProps {
  title: string;
  detail: string;
  onBack: () => void;
  onRetry?: () => void;
}

function WatchNotice({ title, detail, onBack, onRetry }: WatchNoticeProps) {
  return (
    <div
      className={`${STAGE_CLASS} flex flex-col items-center justify-center gap-4 bg-zinc-950 p-6 text-center text-white`}
    >
      <AlertCircle className="h-10 w-10 text-white/60" aria-hidden="true" />
      <div className="max-w-md">
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="mt-1 text-sm text-white/70">{detail}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className={`${ACTION_CLASS} bg-white text-black hover:bg-white/90`}
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Retry
          </button>
        ) : null}
        <button
          type="button"
          onClick={onBack}
          className={`${ACTION_CLASS} border border-white/20 bg-white/10 text-white hover:bg-white/20`}
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Recordings
        </button>
      </div>
    </div>
  );
}

function describeUnplayable(status: string): string {
  switch (status) {
    case "scheduled":
      return "This recording has not started yet. You can watch it once recording begins.";
    case "failed":
      return "This recording failed, so there is nothing to play.";
    default:
      return "This recording has no playable video.";
  }
}

export function LiveTvRecordingWatchPage() {
  const { recordingId } = useParams();
  const navigate = useNavigate();
  const access = useLiveTvAccess();
  const baseUrl = access.allowed ? access.baseUrl : null;

  const recordingsQuery = useLiveTvRecordings(baseUrl);
  const channelsQuery = useLiveTvChannels(baseUrl);

  const recording = recordingsQuery.data?.recordings.find((item) => item.id === recordingId);
  const channel = channelsQuery.data?.channels.find((item) => item.id === recording?.channelId);

  const handleBack = useCallback(() => {
    void navigate("/tv/recordings");
  }, [navigate]);

  if (access.isLoading || (baseUrl && recordingsQuery.isLoading)) {
    return (
      <div
        role="status"
        className={`${STAGE_CLASS} flex flex-col items-center justify-center gap-3 bg-black text-white`}
      >
        <Loader2
          className="h-8 w-8 animate-spin text-white/80 motion-reduce:animate-none"
          aria-hidden="true"
        />
        <p className="text-sm text-white/75">Loading recording...</p>
      </div>
    );
  }

  if (!baseUrl) {
    return (
      <WatchNotice
        title="Live TV unavailable"
        detail="Could not connect to a Live TV gateway for this account."
        onBack={handleBack}
      />
    );
  }

  if (!recording) {
    return recordingsQuery.isError ? (
      <WatchNotice
        title="Unable to load this recording"
        detail={describeRecordingError(recordingsQuery.error)}
        onBack={handleBack}
        onRetry={() => void recordingsQuery.refetch()}
      />
    ) : (
      <WatchNotice
        title="Recording not found"
        detail="This recording is no longer available. It may have been deleted."
        onBack={handleBack}
      />
    );
  }

  if (!recording.playable) {
    return (
      <WatchNotice
        title={recording.title?.trim() || "Recording not available"}
        detail={describeUnplayable(recording.status)}
        onBack={handleBack}
      />
    );
  }

  return (
    <div className={`${STAGE_CLASS} overflow-hidden bg-black`}>
      <RecordingPlayer
        key={recording.id}
        baseUrl={baseUrl}
        recording={recording}
        channel={
          channel ?? {
            name: recording.channelName?.trim() || `Channel ${recording.channelId}`,
            number: null,
          }
        }
        hasDvrAac={access.me?.features?.includes("dvr_aac") ?? false}
        onBack={handleBack}
      />
    </div>
  );
}

export default LiveTvRecordingWatchPage;
