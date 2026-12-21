// SPDX-License-Identifier: AGPL-3.0-or-later
/* eslint-disable formatjs/no-literal-string-in-jsx -- Grainwave fork Live TV UI kept outside upstream locale catalogs */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type HlsType from "hls.js";
import type { ErrorData } from "hls.js";
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  History,
  Info,
  List,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Search,
  Settings2,
  Star,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type {
  ChannelDto,
  ChannelGroupDto,
  GuideProgrammeDto,
  NowEntryDto,
  StreamVariant,
} from "../api/types";
import { ChannelLogo } from "../components/ChannelLogo";
import { nextVariant, WEB_VARIANT_LADDER } from "./liveRetryPolicy";
import { useLiveTvPlayback } from "./LiveTvPlaybackContext";
import { formatVariantLabel } from "./preferredVariant";

let hlsModulePromise: Promise<typeof HlsType> | null = null;

function loadHlsModule(): Promise<typeof HlsType> {
  hlsModulePromise ??= import("hls.js").then(
    (module) => module.default,
    (error) => {
      // Clear memoized rejection so a subsequent tune can retry loading hls.js.
      hlsModulePromise = null;
      throw error;
    },
  );
  return hlsModulePromise;
}

const HUD_HIDE_DELAY_MS = 4_000;
const INFO_BANNER_AUTO_HIDE_MS = 5_000;
const DIGIT_COMMIT_DELAY_MS = 1_500;
const DIGIT_ERROR_DISPLAY_MS = 1_500;
const STALL_TIMEOUT_MS = 12_000;
const MEDIA_RECOVER_COOLDOWN_MS = 15_000;

export interface LiveTvPlayerProps {
  baseUrl: string;
  channel: ChannelDto;
  channels: ChannelDto[];
  groups: ChannelGroupDto[];
  favoriteIds: ReadonlySet<string>;
  nowMap: Record<string, NowEntryDto>;
  onSelectChannel: (channelId: number) => void;
  onToggleFavorite: (channelId: number) => void;
  onBack: () => void;
}

function decodeBinaryResponse(raw: unknown): string | undefined {
  if (raw instanceof ArrayBuffer || ArrayBuffer.isView(raw)) {
    try {
      return new TextDecoder().decode(raw);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function parseJsonReason(raw: unknown): string | undefined {
  if (!raw) {
    return undefined;
  }
  let parsed: unknown = decodeBinaryResponse(raw) ?? raw;
  if (typeof parsed === "string") {
    try {
      parsed = JSON.parse(parsed);
    } catch {
      return undefined;
    }
  }
  if (typeof parsed === "object" && parsed !== null) {
    const record = parsed as Record<string, unknown>;
    if (typeof record.reason === "string" && record.reason.trim()) {
      return record.reason.trim();
    }
    if (typeof record.code === "string" && record.code.trim()) {
      return record.code.trim();
    }
  }
  return undefined;
}

function parseRetryAfterHeader(headerValue: string | null | undefined): number | undefined {
  const raw = headerValue?.trim();
  if (!raw) {
    return undefined;
  }
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds < 0) {
    return undefined;
  }
  return Math.round(seconds * 1_000);
}

function extractHlsErrorMetadata(data: ErrorData): {
  status?: number;
  reason?: string;
  retryAfterMs?: number;
} {
  const status = typeof data.response?.code === "number" ? data.response.code : undefined;
  let reason = parseJsonReason(data.response?.data);
  let retryAfterMs: number | undefined;

  const details = data.networkDetails as
    | {
        responseType?: unknown;
        response?: unknown;
        responseText?: unknown;
        getResponseHeader?: (name: string) => string | null;
      }
    | undefined;

  if (details) {
    try {
      if (!reason) {
        const responseType = details.responseType;
        if (responseType === "" || responseType === "text") {
          if (typeof details.responseText === "string") {
            reason = parseJsonReason(details.responseText);
          }
        }
        if (
          !reason &&
          (details.response instanceof ArrayBuffer || ArrayBuffer.isView(details.response))
        ) {
          reason = parseJsonReason(details.response);
        }
      }
    } catch {
      // Ignore InvalidStateError or inaccessible XHR response properties.
    }

    try {
      if (typeof details.getResponseHeader === "function") {
        retryAfterMs = parseRetryAfterHeader(details.getResponseHeader("retry-after"));
      }
    } catch {
      retryAfterMs = undefined;
    }
  }

  return { status, reason, retryAfterMs };
}

function formatTimeRange(startIso: string, endIso: string): string {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return "";
  }
  const fmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
  return `${fmt.format(start)} – ${fmt.format(end)}`;
}

function getProgrammeProgressPercent(programme: GuideProgrammeDto): number {
  const start = Date.parse(programme.start);
  const end = Date.parse(programme.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    return 0;
  }
  const pct = ((Date.now() - start) / (end - start)) * 100;
  return Math.max(0, Math.min(100, pct));
}

const INTERACTIVE_CONTROL_SELECTOR =
  'button, a, [role="button"], [role="menuitem"], [role="menuitemradio"], [role="tab"]';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
}

function isInteractiveControlTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return target.closest(INTERACTIVE_CONTROL_SELECTOR) !== null;
}

export function LiveTvPlayer({
  baseUrl,
  channel,
  channels,
  groups,
  favoriteIds,
  nowMap,
  onSelectChannel,
  onToggleFavorite,
  onBack,
}: LiveTvPlayerProps) {
  const {
    status,
    hlsUrl,
    activeVariant,
    supportsVariants,
    lastChannelId,
    retryInfo,
    error,
    switchVariant,
    reportPlaybackPlaying,
    reportPlaybackFailure,
    retryCurrentChannel,
  } = useLiveTvPlayback();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const miniGuideScrollRef = useRef<HTMLDivElement | null>(null);
  const prevMiniGuideOpenRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<HlsType | null>(null);
  const usingNativeHlsRef = useRef(false);
  const lastMediaRecoverAtRef = useRef<number>(0);
  const stallTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stallStartTimeRef = useRef<number>(0);
  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const infoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const digitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const digitErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeVariantRef = useRef<StreamVariant>(activeVariant);
  const statusRef = useRef(status);

  useEffect(() => {
    activeVariantRef.current = activeVariant;
    statusRef.current = status;
  }, [activeVariant, status]);

  const [isPaused, setIsPaused] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isPipActive, setIsPipActive] = useState(false);
  const [hudIdleHidden, setHudIdleHidden] = useState(false);
  const [infoBannerState, setInfoBannerState] = useState<{ id: number; visible: boolean }>({
    id: channel.id,
    visible: true,
  });
  const [isMiniGuideOpen, setIsMiniGuideOpen] = useState(false);
  const [isQualityMenuOpen, setIsQualityMenuOpen] = useState(false);
  const [miniGuideGroupFilter, setMiniGuideGroupFilter] = useState<"all" | "favorites" | number>(
    "all",
  );
  const [miniGuideQuery, setMiniGuideQuery] = useState("");
  const [digitBuffer, setDigitBuffer] = useState("");
  const [digitError, setDigitError] = useState<string | null>(null);

  const pipSupported = typeof document !== "undefined" && Boolean(document.pictureInPictureEnabled);

  const isFavorite = favoriteIds.has(String(channel.id));
  const nowEntry = nowMap[String(channel.id)];
  const currentProgramme = nowEntry?.current ?? null;
  const nextProgramme = nowEntry?.next ?? null;

  const currentIndex = useMemo(
    () => channels.findIndex((item) => item.id === channel.id),
    [channels, channel.id],
  );

  const channelStep = useCallback(
    (delta: 1 | -1) => {
      if (channels.length < 2) {
        return;
      }
      const baseIndex = currentIndex >= 0 ? currentIndex : 0;
      const targetIndex = (baseIndex + delta + channels.length) % channels.length;
      const target = channels[targetIndex];
      if (target && target.id !== channel.id) {
        onSelectChannel(target.id);
      }
    },
    [channel.id, channels, currentIndex, onSelectChannel],
  );

  const goToLastChannel = useCallback(() => {
    if (lastChannelId !== null && lastChannelId !== channel.id) {
      onSelectChannel(lastChannelId);
    }
  }, [channel.id, lastChannelId, onSelectChannel]);

  const clearStallTimer = useCallback(() => {
    if (stallTimerRef.current !== null) {
      clearTimeout(stallTimerRef.current);
      stallTimerRef.current = null;
    }
  }, []);

  const forceHudVisible = status !== "playing" || isPaused || isMiniGuideOpen || isQualityMenuOpen;
  const showHud = forceHudVisible || !hudIdleHidden;
  const showInfoBanner = infoBannerState.id === channel.id ? infoBannerState.visible : true;

  const scheduleHudHide = useCallback(() => {
    if (hudTimerRef.current !== null) {
      clearTimeout(hudTimerRef.current);
      hudTimerRef.current = null;
    }
    setHudIdleHidden(false);
    if (statusRef.current === "playing" && !isPaused && !isMiniGuideOpen && !isQualityMenuOpen) {
      hudTimerRef.current = setTimeout(() => {
        setHudIdleHidden(true);
        hudTimerRef.current = null;
      }, HUD_HIDE_DELAY_MS);
    }
  }, [isMiniGuideOpen, isPaused, isQualityMenuOpen]);

  // Auto-hide HUD timer when playing with no menus open.
  useEffect(() => {
    if (forceHudVisible) {
      if (hudTimerRef.current !== null) {
        clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
      return;
    }
    if (hudTimerRef.current !== null) {
      clearTimeout(hudTimerRef.current);
    }
    hudTimerRef.current = setTimeout(() => {
      setHudIdleHidden(true);
      hudTimerRef.current = null;
    }, HUD_HIDE_DELAY_MS);
    return () => {
      if (hudTimerRef.current !== null) {
        clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
    };
  }, [forceHudVisible]);

  // Auto-hide the info banner after showing briefly on channel change.
  useEffect(() => {
    const id = channel.id;
    if (infoTimerRef.current !== null) {
      clearTimeout(infoTimerRef.current);
    }
    infoTimerRef.current = setTimeout(() => {
      setInfoBannerState({ id, visible: false });
      infoTimerRef.current = null;
    }, INFO_BANNER_AUTO_HIDE_MS);
    return () => {
      if (infoTimerRef.current !== null) {
        clearTimeout(infoTimerRef.current);
        infoTimerRef.current = null;
      }
    };
  }, [channel.id]);

  // Track fullscreen and Picture-in-Picture events.
  useEffect(() => {
    const onFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    const video = videoRef.current;
    const onEnterPip = () => setIsPipActive(true);
    const onLeavePip = () => setIsPipActive(false);

    document.addEventListener("fullscreenchange", onFullscreenChange);
    video?.addEventListener("enterpictureinpicture", onEnterPip);
    video?.addEventListener("leavepictureinpicture", onLeavePip);

    return () => {
      document.removeEventListener("fullscreenchange", onFullscreenChange);
      video?.removeEventListener("enterpictureinpicture", onEnterPip);
      video?.removeEventListener("leavepictureinpicture", onLeavePip);
    };
  }, []);

  // Attach / detach hls.js lazily when hlsUrl is active.
  const shouldAttach = Boolean(hlsUrl) && (status === "tuning" || status === "playing");

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !shouldAttach || !hlsUrl) {
      return;
    }

    let cancelled = false;
    lastMediaRecoverAtRef.current = 0;
    usingNativeHlsRef.current = false;

    const destroyCurrentHls = () => {
      clearStallTimer();
      const instance = hlsRef.current;
      hlsRef.current = null;
      if (instance) {
        instance.destroy();
      }
      if (usingNativeHlsRef.current) {
        usingNativeHlsRef.current = false;
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
    };

    const startPlayback = async () => {
      let HlsClass: typeof HlsType;
      try {
        HlsClass = await loadHlsModule();
      } catch {
        if (!cancelled) {
          reportPlaybackFailure({ kind: "UNKNOWN", reason: "hls_loader_failed" });
        }
        return;
      }

      if (cancelled) {
        return;
      }

      if (HlsClass.isSupported()) {
        const hls = new HlsClass({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 30,
          liveSyncDurationCount: 3,
          liveMaxLatencyDurationCount: 8,
        });
        hlsRef.current = hls;

        hls.on(HlsClass.Events.ERROR, (_event, data) => {
          if (cancelled || hlsRef.current !== hls) {
            return;
          }

          const { status: httpStatus, reason, retryAfterMs } = extractHlsErrorMetadata(data);

          if (httpStatus === 429) {
            destroyCurrentHls();
            reportPlaybackFailure({ kind: "STREAM_LIMIT", status: 429, reason });
            return;
          }
          if (httpStatus === 401) {
            destroyCurrentHls();
            reportPlaybackFailure({ kind: "UNAUTHORIZED", status: 401, reason });
            return;
          }
          if (httpStatus === 403) {
            destroyCurrentHls();
            reportPlaybackFailure({ kind: "FORBIDDEN", status: 403, reason });
            return;
          }
          if (httpStatus !== undefined && httpStatus >= 500) {
            destroyCurrentHls();
            reportPlaybackFailure({
              kind: "UNAVAILABLE",
              status: httpStatus,
              reason: reason ?? (httpStatus === 503 ? "backend_unavailable" : undefined),
              retryAfterMs,
            });
            return;
          }

          if (
            data.details === "bufferAddCodecError" ||
            data.details === "bufferIncompatibleCodecsError"
          ) {
            destroyCurrentHls();
            reportPlaybackFailure({
              kind: "AUDIO_CODEC_UNSUPPORTED",
              reason: data.details,
            });
            return;
          }

          if (!data.fatal) {
            return;
          }

          if (data.type === HlsClass.ErrorTypes.MEDIA_ERROR) {
            const now = Date.now();
            if (now - lastMediaRecoverAtRef.current > MEDIA_RECOVER_COOLDOWN_MS) {
              lastMediaRecoverAtRef.current = now;
              hls.recoverMediaError();
              return;
            }
            destroyCurrentHls();
            reportPlaybackFailure({
              kind: "VIDEO_STALL_OR_DECODE",
              reason: data.details,
            });
            return;
          }

          if (data.type === HlsClass.ErrorTypes.NETWORK_ERROR) {
            destroyCurrentHls();
            reportPlaybackFailure({
              kind: "IO",
              reason: data.details,
            });
            return;
          }

          destroyCurrentHls();
          reportPlaybackFailure({
            kind: "UNKNOWN",
            reason: data.details,
          });
        });

        hls.on(HlsClass.Events.MANIFEST_PARSED, () => {
          if (cancelled || hlsRef.current !== hls) {
            return;
          }
          video.play().catch(() => {
            // Autoplay may be blocked by browser policy until user interaction.
          });
        });

        hls.loadSource(hlsUrl);
        hls.attachMedia(video);
      } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
        usingNativeHlsRef.current = true;
        video.src = hlsUrl;
        video.play().catch(() => {
          // Autoplay may be blocked by browser policy until user interaction.
        });
      } else {
        reportPlaybackFailure({ kind: "UNKNOWN", reason: "hls_not_supported" });
      }
    };

    void startPlayback();

    return () => {
      cancelled = true;
      destroyCurrentHls();
    };
  }, [clearStallTimer, hlsUrl, reportPlaybackFailure, shouldAttach]);

  // Video element events: playing, pause, waiting stall detection, decode errors.
  const handlePlaying = useCallback(() => {
    setIsPaused(false);
    clearStallTimer();
    reportPlaybackPlaying();
  }, [clearStallTimer, reportPlaybackPlaying]);

  const handlePause = useCallback(() => {
    setIsPaused(true);
    clearStallTimer();
  }, [clearStallTimer]);

  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (stallTimerRef.current !== null && video.currentTime !== stallStartTimeRef.current) {
      clearStallTimer();
    }
  }, [clearStallTimer]);

  const handleWaiting = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.paused || statusRef.current !== "playing") {
      return;
    }
    if (stallTimerRef.current !== null) {
      return;
    }
    stallStartTimeRef.current = video.currentTime;
    stallTimerRef.current = setTimeout(() => {
      stallTimerRef.current = null;
      const currentVideo = videoRef.current;
      if (
        !currentVideo ||
        currentVideo.paused ||
        statusRef.current !== "playing" ||
        currentVideo.currentTime !== stallStartTimeRef.current
      ) {
        return;
      }
      reportPlaybackFailure({ kind: "VIDEO_STALL_OR_DECODE", reason: "stall_timeout" });
    }, STALL_TIMEOUT_MS);
  }, [reportPlaybackFailure]);

  const handleVideoError = useCallback(() => {
    if (statusRef.current !== "tuning" && statusRef.current !== "playing") {
      return;
    }
    const video = videoRef.current;
    const code = video?.error?.code;
    if (code === MediaError.MEDIA_ERR_DECODE) {
      if (activeVariantRef.current === "source") {
        reportPlaybackFailure({
          kind: "AUDIO_CODEC_UNSUPPORTED",
          reason: "MEDIA_ERR_DECODE",
        });
      } else {
        reportPlaybackFailure({
          kind: "VIDEO_STALL_OR_DECODE",
          reason: "MEDIA_ERR_DECODE",
        });
      }
      return;
    }
    if (usingNativeHlsRef.current) {
      reportPlaybackFailure({ kind: "IO", reason: "native_video_error" });
    }
  }, [reportPlaybackFailure]);

  const togglePlayPause = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    if (video.paused) {
      video.play().catch(() => {});
    } else {
      video.pause();
    }
    scheduleHudHide();
  }, [scheduleHudHide]);

  const toggleMute = useCallback(() => {
    const video = videoRef.current;
    if (!video) {
      return;
    }
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setIsMuted(nextMuted);
    scheduleHudHide();
  }, [scheduleHudHide]);

  const handleVolumeChange = useCallback(
    (nextVolume: number) => {
      const video = videoRef.current;
      if (!video) {
        return;
      }
      const clamped = Math.max(0, Math.min(1, nextVolume));
      video.volume = clamped;
      video.muted = clamped === 0;
      setVolume(clamped);
      setIsMuted(clamped === 0);
      scheduleHudHide();
    },
    [scheduleHudHide],
  );

  const toggleFullscreen = useCallback(async () => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await container.requestFullscreen();
      }
    } catch {
      // Ignore fullscreen rejection.
    }
    scheduleHudHide();
  }, [scheduleHudHide]);

  const togglePip = useCallback(async () => {
    const video = videoRef.current;
    if (!video || !pipSupported) {
      return;
    }
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await video.requestPictureInPicture();
      }
    } catch {
      // Ignore PiP rejection.
    }
    scheduleHudHide();
  }, [pipSupported, scheduleHudHide]);

  const toggleInfoBanner = useCallback(() => {
    if (infoTimerRef.current !== null) {
      clearTimeout(infoTimerRef.current);
      infoTimerRef.current = null;
    }
    setInfoBannerState((prev) => {
      const currentVisible = prev.id === channel.id ? prev.visible : true;
      return { id: channel.id, visible: !currentVisible };
    });
    scheduleHudHide();
  }, [channel.id, scheduleHudHide]);

  const commitDigitBuffer = useCallback(
    (rawDigits: string) => {
      if (digitTimerRef.current !== null) {
        clearTimeout(digitTimerRef.current);
        digitTimerRef.current = null;
      }
      setDigitBuffer("");
      const parsedNumber = Number(rawDigits);
      if (!Number.isFinite(parsedNumber)) {
        return;
      }
      const match = channels.find((item) => item.number === parsedNumber);
      if (match) {
        setDigitError(null);
        if (match.id !== channel.id) {
          onSelectChannel(match.id);
        }
        return;
      }
      setDigitError(`Channel ${rawDigits} not found`);
      if (digitErrorTimerRef.current !== null) {
        clearTimeout(digitErrorTimerRef.current);
      }
      digitErrorTimerRef.current = setTimeout(() => {
        setDigitError(null);
        digitErrorTimerRef.current = null;
      }, DIGIT_ERROR_DISPLAY_MS);
    },
    [channel.id, channels, onSelectChannel],
  );

  // Clean up digit and HUD timers on unmount.
  useEffect(() => {
    return () => {
      clearStallTimer();
      if (hudTimerRef.current !== null) {
        clearTimeout(hudTimerRef.current);
      }
      if (infoTimerRef.current !== null) {
        clearTimeout(infoTimerRef.current);
      }
      if (digitTimerRef.current !== null) {
        clearTimeout(digitTimerRef.current);
      }
      if (digitErrorTimerRef.current !== null) {
        clearTimeout(digitErrorTimerRef.current);
      }
    };
  }, [clearStallTimer]);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      if (isEditableTarget(event.target)) {
        return;
      }

      const key = event.key;

      if (key === "Escape") {
        if (isQualityMenuOpen || isMiniGuideOpen || showInfoBanner || digitBuffer) {
          event.preventDefault();
          setIsQualityMenuOpen(false);
          setIsMiniGuideOpen(false);
          setInfoBannerState({ id: channel.id, visible: false });
          setDigitBuffer("");
          if (digitTimerRef.current !== null) {
            clearTimeout(digitTimerRef.current);
            digitTimerRef.current = null;
          }
        }
        return;
      }

      if (/^[0-9.]$/.test(key)) {
        event.preventDefault();
        setDigitError(null);
        setDigitBuffer((prev) => {
          if (key === "." && prev.includes(".")) {
            return prev;
          }
          const next = (prev + key).slice(0, 6);
          if (digitTimerRef.current !== null) {
            clearTimeout(digitTimerRef.current);
          }
          digitTimerRef.current = setTimeout(() => {
            commitDigitBuffer(next);
          }, DIGIT_COMMIT_DELAY_MS);
          return next;
        });
        scheduleHudHide();
        return;
      }

      if (key === "Enter" && digitBuffer) {
        if (isInteractiveControlTarget(event.target)) {
          return;
        }
        event.preventDefault();
        commitDigitBuffer(digitBuffer);
        return;
      }

      if (key === "Backspace" && digitBuffer) {
        event.preventDefault();
        setDigitBuffer((prev) => {
          const next = prev.slice(0, -1);
          if (digitTimerRef.current !== null) {
            clearTimeout(digitTimerRef.current);
            digitTimerRef.current = null;
          }
          if (next) {
            digitTimerRef.current = setTimeout(() => {
              commitDigitBuffer(next);
            }, DIGIT_COMMIT_DELAY_MS);
          }
          return next;
        });
        return;
      }

      switch (key) {
        case " ":
          if (isInteractiveControlTarget(event.target)) {
            return;
          }
          event.preventDefault();
          togglePlayPause();
          break;
        case "k":
        case "K":
          event.preventDefault();
          togglePlayPause();
          break;
        case "m":
        case "M":
          event.preventDefault();
          toggleMute();
          break;
        case "f":
        case "F":
          event.preventDefault();
          void toggleFullscreen();
          break;
        case "p":
        case "P":
          event.preventDefault();
          void togglePip();
          break;
        case "i":
        case "I":
          event.preventDefault();
          toggleInfoBanner();
          break;
        case "g":
        case "G":
          event.preventDefault();
          setIsQualityMenuOpen(false);
          setIsMiniGuideOpen((prev) => !prev);
          break;
        case "l":
        case "L":
          event.preventDefault();
          goToLastChannel();
          break;
        case "ArrowUp":
          if (isMiniGuideOpen || isQualityMenuOpen) {
            return;
          }
          event.preventDefault();
          channelStep(1);
          scheduleHudHide();
          break;
        case "PageUp":
          event.preventDefault();
          channelStep(1);
          scheduleHudHide();
          break;
        case "ArrowDown":
          if (isMiniGuideOpen || isQualityMenuOpen) {
            return;
          }
          event.preventDefault();
          channelStep(-1);
          scheduleHudHide();
          break;
        case "PageDown":
          event.preventDefault();
          channelStep(-1);
          scheduleHudHide();
          break;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    channel.id,
    channelStep,
    commitDigitBuffer,
    digitBuffer,
    goToLastChannel,
    isMiniGuideOpen,
    isQualityMenuOpen,
    scheduleHudHide,
    showInfoBanner,
    toggleFullscreen,
    toggleInfoBanner,
    toggleMute,
    togglePip,
    togglePlayPause,
  ]);

  const nonEmptyGroups = useMemo(() => {
    const groupIdsWithChannels = new Set<number>();
    for (const item of channels) {
      groupIdsWithChannels.add(item.groupId);
    }
    return groups.filter((group) => groupIdsWithChannels.has(group.id));
  }, [channels, groups]);

  const filteredMiniGuideChannels = useMemo(() => {
    const q = miniGuideQuery.trim().toLowerCase();
    return channels.filter((item) => {
      if (miniGuideGroupFilter === "favorites" && !favoriteIds.has(String(item.id))) {
        return false;
      }
      if (typeof miniGuideGroupFilter === "number" && item.groupId !== miniGuideGroupFilter) {
        return false;
      }
      if (!q) {
        return true;
      }
      const nowTitle = nowMap[String(item.id)]?.current?.title?.toLowerCase() ?? "";
      return (
        item.name.toLowerCase().includes(q) ||
        (item.number !== null && String(item.number).includes(q)) ||
        nowTitle.includes(q)
      );
    });
  }, [channels, favoriteIds, miniGuideGroupFilter, miniGuideQuery, nowMap]);

  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Virtual returns imperative helpers that are intentionally unmemoized
  const miniGuideVirtualizer = useVirtualizer({
    count: filteredMiniGuideChannels.length,
    getScrollElement: () => miniGuideScrollRef.current,
    estimateSize: () => 56,
    overscan: 6,
  });

  // Auto-scroll Mini Guide to the currently tuned channel when opened.
  useEffect(() => {
    const justOpened = isMiniGuideOpen && !prevMiniGuideOpenRef.current;
    prevMiniGuideOpenRef.current = isMiniGuideOpen;
    if (!justOpened) {
      return;
    }
    const activeIndex = filteredMiniGuideChannels.findIndex((item) => item.id === channel.id);
    if (activeIndex < 0) {
      return;
    }
    miniGuideVirtualizer.scrollToIndex(activeIndex, { align: "center" });
  }, [channel.id, filteredMiniGuideChannels, isMiniGuideOpen, miniGuideVirtualizer]);

  const statusMessage = useMemo(() => {
    if (status === "tuning" || status === "retrying") {
      if (retryInfo) {
        if (retryInfo.nextVariant === "aac") {
          return "Switching to AAC audio compatibility...";
        }
        if (retryInfo.nextVariant) {
          return `Switching to ${formatVariantLabel(retryInfo.nextVariant)}...`;
        }
        return `Reconnecting (attempt ${retryInfo.attempt} of ${retryInfo.maxAttempts})...`;
      }
      return status === "retrying" ? "Reconnecting..." : `Tuning ${channel.name}...`;
    }
    return null;
  }, [channel.name, retryInfo, status]);

  const steppedFallbackVariant = nextVariant(activeVariant);
  const canSuggestQualitySwitch =
    supportsVariants &&
    steppedFallbackVariant !== null &&
    (error?.reason === "audio_codec_unsupported" ||
      error?.reason === "transcode_limit_reached" ||
      error?.reason === "audio_transcode_limit_reached" ||
      error?.kind === "unexpected" ||
      error?.kind === "upstream_unavailable");

  const progressPct = currentProgramme ? getProgrammeProgressPercent(currentProgramme) : 0;
  const hasVisibleInfoBanner = showInfoBanner && Boolean(currentProgramme || nextProgramme);

  return (
    <div
      ref={containerRef}
      className={cn(
        "relative flex h-full w-full overflow-hidden rounded-2xl bg-black text-white select-none",
        !showHud && status === "playing" && "cursor-none",
      )}
      onMouseMove={scheduleHudHide}
      onClick={(event) => {
        if (
          event.target === videoRef.current ||
          event.target === stageRef.current ||
          event.target === containerRef.current
        ) {
          setIsQualityMenuOpen(false);
          scheduleHudHide();
        }
      }}
      onDoubleClick={(event) => {
        if (event.target === videoRef.current) {
          void toggleFullscreen();
        }
      }}
    >
      {/* Left/Main video + HUD stage */}
      <div ref={stageRef} className="relative h-full min-w-0 flex-1 overflow-hidden">
        <video
          ref={videoRef}
          className="h-full w-full bg-black object-contain"
          playsInline
          autoPlay
          onPlaying={handlePlaying}
          onPause={handlePause}
          onTimeUpdate={handleTimeUpdate}
          onWaiting={handleWaiting}
          onError={handleVideoError}
        />

        {/* Digit entry HUD */}
        {(digitBuffer || digitError) && (
          <div
            className="pointer-events-none absolute end-6 top-20 z-40 rounded-lg border border-white/15 bg-black/80 px-4 py-2 font-mono text-2xl font-semibold tracking-wider text-white shadow-xl backdrop-blur-md"
            aria-live="polite"
          >
            {digitBuffer ? `${digitBuffer}_` : digitError}
          </div>
        )}

        {/* Tuning / Retrying overlay */}
        {(status === "tuning" || status === "retrying") && statusMessage && (
          <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/45 backdrop-blur-[2px]">
            <Loader2 className="h-10 w-10 animate-spin text-white/90" />
            <p className="text-sm font-medium text-white/90">{statusMessage}</p>
          </div>
        )}

        {/* Error overlay */}
        {status === "error" && error && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm">
            <div className="w-full max-w-md rounded-2xl border border-white/15 bg-zinc-950/95 p-6 text-white shadow-2xl">
              <div className="mb-3 flex items-start gap-3">
                <AlertCircle className="mt-0.5 h-6 w-6 shrink-0 text-red-400" />
                <div>
                  <h2 className="text-lg leading-tight font-semibold">{error.title}</h2>
                  <p className="mt-1.5 text-sm text-white/75">{error.detail}</p>
                </div>
              </div>
              <div className="mt-5 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void retryCurrentChannel()}
                  className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-sm font-medium text-black transition hover:bg-white/90"
                >
                  <RefreshCw className="h-4 w-4" />
                  Try Again
                </button>
                {canSuggestQualitySwitch && steppedFallbackVariant && (
                  <button
                    type="button"
                    onClick={() => void switchVariant(steppedFallbackVariant)}
                    className="inline-flex items-center gap-2 rounded-lg border border-white/20 bg-white/10 px-4 py-2 text-sm font-medium text-white transition hover:bg-white/20"
                  >
                    <Settings2 className="h-4 w-4" />
                    Switch to {formatVariantLabel(steppedFallbackVariant)}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-white/85 transition hover:bg-white/10"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Back to Channels
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Top HUD bar */}
        <div
          className={cn(
            "absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-4 bg-gradient-to-b from-black/85 via-black/45 to-transparent px-4 py-3 transition-opacity duration-200 sm:px-6 sm:py-4",
            showHud ? "opacity-100" : "pointer-events-none opacity-0",
          )}
        >
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to Channels"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>

            <div className="flex min-w-0 items-center gap-3 rounded-xl bg-black/45 px-3 py-1.5 backdrop-blur-sm">
              <ChannelLogo
                baseUrl={baseUrl}
                channel={channel}
                size="sm"
                className="border-white/15 bg-white/10 ring-white/10 [&>span]:text-white/85"
              />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {channel.number !== null && (
                    <span className="font-mono text-xs font-semibold text-white/70 tabular-nums">
                      {channel.number}
                    </span>
                  )}
                  <span className="truncate text-sm font-semibold sm:text-base">
                    {channel.name}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onToggleFavorite(channel.id)}
              aria-label={isFavorite ? "Remove from favorites" : "Add to favorites"}
              className={cn(
                "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition",
                isFavorite
                  ? "bg-amber-400/20 text-amber-300 hover:bg-amber-400/30"
                  : "bg-white/10 text-white/80 hover:bg-white/20",
              )}
            >
              <Star className={cn("h-4 w-4", isFavorite && "fill-amber-300")} />
            </button>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-red-600/90 px-2.5 py-1 text-xs font-semibold tracking-wide text-white">
              <span className="h-1.5 w-1.5 rounded-full bg-white" />
              LIVE
            </span>
          </div>
        </div>

        {/* Bottom HUD stack (Info Banner + Controls) */}
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 bottom-0 z-20 flex flex-col bg-gradient-to-t from-black/90 via-black/50 to-transparent px-4 pt-8 pb-3 transition-opacity duration-200 sm:px-6 sm:pb-4",
            showHud || hasVisibleInfoBanner ? "opacity-100" : "opacity-0",
            isMiniGuideOpen && "hidden md:flex",
          )}
        >
          {/* Info Banner */}
          {hasVisibleInfoBanner && (
            <div className="pointer-events-none mb-2 w-full max-w-2xl rounded-xl border border-white/10 bg-black/55 px-3.5 py-2.5 backdrop-blur-md">
              {currentProgramme && (
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-white">{currentProgramme.title}</h3>
                    {currentProgramme.isLive && (
                      <span className="rounded bg-red-600 px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide text-white">
                        LIVE
                      </span>
                    )}
                    {currentProgramme.isNew && (
                      <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide text-white">
                        NEW
                      </span>
                    )}
                    {currentProgramme.isPremiere && (
                      <span className="rounded bg-violet-600 px-1.5 py-0.5 text-[0.625rem] font-bold tracking-wide text-white">
                        PREMIERE
                      </span>
                    )}
                    <span className="text-[0.6875rem] text-white/60">
                      {formatTimeRange(currentProgramme.start, currentProgramme.end)}
                    </span>
                  </div>
                  {currentProgramme.subTitle && (
                    <p className="mt-0.5 truncate text-xs text-white/75">
                      {currentProgramme.subTitle}
                    </p>
                  )}
                  <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-white/15">
                    <div
                      className="h-full rounded-full bg-white transition-all"
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}
              {nextProgramme && (
                <p className="mt-1.5 truncate text-[0.6875rem] text-white/70">
                  <span className="font-semibold text-white/90">Up Next: </span>
                  {nextProgramme.title}
                  <span className="text-white/50">
                    {" "}
                    ({formatTimeRange(nextProgramme.start, nextProgramme.end)})
                  </span>
                </p>
              )}
            </div>
          )}

          {/* Bottom HUD bar */}
          <div
            className={cn(
              "flex flex-wrap items-center justify-between gap-3 transition-opacity duration-200",
              showHud ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
            )}
          >
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={togglePlayPause}
                aria-label={isPaused ? "Play" : "Pause"}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
              >
                {isPaused ? <Play className="h-4 w-4 fill-white" /> : <Pause className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? "Unmute" : "Mute"}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="h-4 w-4" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>

              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(event) => handleVolumeChange(Number(event.target.value))}
                aria-label="Volume"
                className="h-1 w-20 cursor-pointer accent-white sm:w-24"
              />

              <div className="ms-1 flex items-center gap-1 rounded-full bg-white/10 p-0.5">
                <button
                  type="button"
                  onClick={() => channelStep(-1)}
                  aria-label="Channel Down"
                  title="Channel Down (Down Arrow)"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white transition hover:bg-white/15"
                >
                  <ChevronDown className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => channelStep(1)}
                  aria-label="Channel Up"
                  title="Channel Up (Up Arrow)"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-white transition hover:bg-white/15"
                >
                  <ChevronUp className="h-4 w-4" />
                </button>
              </div>

              {lastChannelId !== null && lastChannelId !== channel.id && (
                <button
                  type="button"
                  onClick={goToLastChannel}
                  aria-label="Last Channel"
                  title="Last Channel (L)"
                  className="inline-flex h-9 items-center gap-1.5 rounded-full bg-white/10 px-3 text-xs font-medium text-white transition hover:bg-white/20"
                >
                  <History className="h-4 w-4" />
                  <span className="hidden sm:inline">Last</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleInfoBanner}
                aria-label="Programme Info"
                title="Info (I)"
                className={cn(
                  "inline-flex h-9 w-9 items-center justify-center rounded-full transition",
                  showInfoBanner
                    ? "bg-white text-black"
                    : "bg-white/10 text-white hover:bg-white/20",
                )}
              >
                <Info className="h-4 w-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsQualityMenuOpen(false);
                  setIsMiniGuideOpen((prev) => !prev);
                }}
                aria-label="Mini Guide"
                title="Mini Guide (G)"
                className={cn(
                  "inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition",
                  isMiniGuideOpen
                    ? "bg-white text-black"
                    : "bg-white/10 text-white hover:bg-white/20",
                )}
              >
                <List className="h-4 w-4" />
                <span className="hidden sm:inline">Guide</span>
              </button>

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setIsQualityMenuOpen((prev) => !prev)}
                  aria-label="Quality"
                  aria-expanded={isQualityMenuOpen}
                  className={cn(
                    "inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition",
                    isQualityMenuOpen
                      ? "bg-white text-black"
                      : "bg-white/10 text-white hover:bg-white/20",
                  )}
                >
                  <Settings2 className="h-4 w-4" />
                  <span className="hidden sm:inline">{formatVariantLabel(activeVariant)}</span>
                </button>

                {isQualityMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Stream Quality"
                    className="absolute end-0 bottom-12 z-30 w-44 rounded-xl border border-white/15 bg-zinc-950/95 p-1.5 shadow-2xl backdrop-blur-lg"
                  >
                    {WEB_VARIANT_LADDER.map((variant) => {
                      const selected = variant === activeVariant;
                      return (
                        <button
                          key={variant}
                          type="button"
                          role="menuitemradio"
                          aria-checked={selected}
                          onClick={() => {
                            setIsQualityMenuOpen(false);
                            if (variant !== activeVariant) {
                              void switchVariant(variant);
                            }
                          }}
                          className={cn(
                            "flex w-full items-center justify-between rounded-lg px-3 py-2 text-start text-xs font-medium transition",
                            selected ? "bg-white text-black" : "text-white/85 hover:bg-white/10",
                          )}
                        >
                          <span>{formatVariantLabel(variant)}</span>
                          {selected && <span className="text-[0.625rem]">Active</span>}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {pipSupported && (
                <button
                  type="button"
                  onClick={() => void togglePip()}
                  aria-label={isPipActive ? "Exit Picture in Picture" : "Picture in Picture"}
                  title="Picture in Picture (P)"
                  className={cn(
                    "inline-flex h-9 w-9 items-center justify-center rounded-full transition",
                    isPipActive
                      ? "bg-white text-black"
                      : "bg-white/10 text-white hover:bg-white/20",
                  )}
                >
                  <PictureInPicture2 className="h-4 w-4" />
                </button>
              )}

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? "Exit Fullscreen" : "Fullscreen"}
                title="Fullscreen (F)"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white transition hover:bg-white/20"
              >
                {isFullscreen ? <Minimize className="h-4 w-4" /> : <Maximize className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Right side Mini Guide (docked sibling on md+, overlay on mobile) */}
      {isMiniGuideOpen && (
        <aside
          aria-label="Mini Guide"
          className="absolute inset-0 z-30 flex flex-col border-s border-white/10 bg-zinc-950/98 shadow-2xl backdrop-blur-lg md:static md:inset-auto md:w-80 md:shrink-0 xl:w-96"
        >
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
            <h2 className="text-sm font-semibold">Mini Guide</h2>
            <button
              type="button"
              onClick={() => setIsMiniGuideOpen(false)}
              aria-label="Close mini guide"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-white/75 transition hover:bg-white/10 hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="space-y-2 border-b border-white/10 p-3">
            <div className="relative">
              <Search className="pointer-events-none absolute start-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-white/50" />
              <input
                type="search"
                value={miniGuideQuery}
                onChange={(event) => setMiniGuideQuery(event.target.value)}
                placeholder="Search channels or shows..."
                className="w-full rounded-lg border border-white/15 bg-white/5 py-1.5 ps-8 pe-3 text-xs text-white placeholder:text-white/45 focus:border-white/35 focus:outline-none"
              />
            </div>

            <div className="relative">
              <div className="flex gap-1.5 overflow-x-auto pe-6 pb-0.5">
                <button
                  type="button"
                  onClick={() => setMiniGuideGroupFilter("all")}
                  className={cn(
                    "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition",
                    miniGuideGroupFilter === "all"
                      ? "bg-white text-black"
                      : "bg-white/10 text-white/80 hover:bg-white/20",
                  )}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => setMiniGuideGroupFilter("favorites")}
                  className={cn(
                    "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition",
                    miniGuideGroupFilter === "favorites"
                      ? "bg-white text-black"
                      : "bg-white/10 text-white/80 hover:bg-white/20",
                  )}
                >
                  Favorites
                </button>
                {nonEmptyGroups.map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => setMiniGuideGroupFilter(group.id)}
                    className={cn(
                      "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium transition",
                      miniGuideGroupFilter === group.id
                        ? "bg-white text-black"
                        : "bg-white/10 text-white/80 hover:bg-white/20",
                    )}
                  >
                    {group.name}
                  </button>
                ))}
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 end-0 w-8 bg-gradient-to-l from-zinc-950/98 to-transparent"
              />
            </div>
          </div>

          <div ref={miniGuideScrollRef} className="flex-1 overflow-y-auto p-2">
            {filteredMiniGuideChannels.length === 0 ? (
              <p className="px-3 py-6 text-center text-xs text-white/55">No matching channels.</p>
            ) : (
              <div
                className="relative w-full"
                style={{ height: `${miniGuideVirtualizer.getTotalSize()}px` }}
              >
                {miniGuideVirtualizer.getVirtualItems().map((virtualRow) => {
                  const item = filteredMiniGuideChannels[virtualRow.index];
                  if (!item) {
                    return null;
                  }
                  const isActive = item.id === channel.id;
                  const itemNow = nowMap[String(item.id)]?.current?.title;
                  return (
                    <div
                      key={item.id}
                      data-index={virtualRow.index}
                      className="absolute start-0 top-0 w-full pb-1"
                      style={{
                        height: `${virtualRow.size}px`,
                        transform: `translateY(${virtualRow.start}px)`,
                      }}
                    >
                      <button
                        type="button"
                        aria-current={isActive ? "true" : undefined}
                        onClick={() => {
                          if (item.id !== channel.id) {
                            onSelectChannel(item.id);
                          }
                        }}
                        className={cn(
                          "flex h-full w-full items-center gap-2.5 rounded-lg px-2 text-start transition",
                          isActive
                            ? "bg-white/20 text-white ring-1 ring-white/25 ring-inset"
                            : "text-white/85 hover:bg-white/10",
                        )}
                      >
                        <span className="w-10 shrink-0 text-end font-mono text-[0.6875rem] text-white/60 tabular-nums">
                          {item.number ?? "—"}
                        </span>
                        <ChannelLogo
                          baseUrl={baseUrl}
                          channel={item}
                          size="sm"
                          className="border-white/15 bg-white/10 ring-white/10 [&>span]:text-white/85"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-semibold">{item.name}</div>
                          {itemNow && (
                            <p className="truncate text-[0.6875rem] text-white/60">{itemNow}</p>
                          )}
                        </div>
                        {favoriteIds.has(String(item.id)) && (
                          <Star className="h-3.5 w-3.5 shrink-0 fill-amber-300 text-amber-300" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
