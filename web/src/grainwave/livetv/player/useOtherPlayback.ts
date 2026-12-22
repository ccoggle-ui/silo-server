// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { useAudiobookPlaybackController } from "@/pages/audiobooks/player/audiobookPlaybackContext";
import { useWatchPlaybackController } from "@/playback/watchPlaybackContext";

/**
 * Keeps a Live TV player and Silo's own players (VOD and audiobooks) from playing together.
 *
 * Calls `onStart` when one of them newly starts. Returns a function that stops them, to call
 * before this player starts.
 */
export function useOtherPlayback(onStart: () => void): () => void {
  const watchPlayback = useWatchPlaybackController();
  const audiobookPlayback = useAudiobookPlaybackController();
  const watchPlaybackRef = useRef(watchPlayback);
  const audiobookPlaybackRef = useRef(audiobookPlayback);

  useLayoutEffect(() => {
    watchPlaybackRef.current = watchPlayback;
    audiobookPlaybackRef.current = audiobookPlayback;
  });

  const watchRequest = watchPlayback.state.request;
  const audiobookRequest = audiobookPlayback?.activeRequest ?? null;
  const prevWatchRequestRef = useRef(watchRequest);
  const prevAudiobookRequestRef = useRef(audiobookRequest);

  useEffect(() => {
    const watchStarted = watchRequest !== null && watchRequest !== prevWatchRequestRef.current;
    const audiobookStarted =
      audiobookRequest !== null && audiobookRequest !== prevAudiobookRequestRef.current;

    prevWatchRequestRef.current = watchRequest;
    prevAudiobookRequestRef.current = audiobookRequest;

    if (watchStarted || audiobookStarted) {
      onStart();
    }
  }, [audiobookRequest, onStart, watchRequest]);

  return useCallback(() => {
    if (watchPlaybackRef.current.state.request !== null) {
      watchPlaybackRef.current.stopPlayback();
    }
    if (audiobookPlaybackRef.current?.activeRequest) {
      audiobookPlaybackRef.current.stopPlayback();
    }
  }, []);
}
