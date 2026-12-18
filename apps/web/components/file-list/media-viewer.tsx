import { appPath } from "@/lib/app-path";
import {
  Cast,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Maximize2,
  Minimize2,
  MonitorUp,
  MoreHorizontal,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  isGcodeFile,
  needsPhotoPreview,
  needsVideoPreview,
  type ViewerKind,
} from "@staaash/config/media-types";

import { TextFileViewer } from "@/src/text-file-viewer";
import type { SavedFile } from "@/src/text-requests";
import { useCoarsePointer } from "@/src/workspace/use-coarse-pointer";
import { Button } from "@staaash/ui/components/button";
import {
  Drawer,
  DrawerMenu,
  DrawerMenuGroup,
  DrawerMenuItem,
  DrawerMenuSeparator,
  DrawerPanel,
  DrawerPopup,
  DrawerTitle,
} from "@staaash/ui/components/drawer";
import { Spinner } from "@staaash/ui/components/spinner";
import { cn } from "@staaash/ui/utils";

import { AudioPlayer } from "./audio-player";
import { ViewerFilmstrip } from "./viewer-filmstrip";
import { MiddleName } from "./middle-name";
import { useViewerGestures } from "./use-viewer-gestures";
import {
  isPreviewComing,
  PreparingPhoto,
  usePreviewStatus,
  ViewerChip,
  ViewerNotice,
} from "./viewer-status";

// Only 3D files pay for the 3D engine.
const ModelViewer = lazy(() => import("@/src/model-viewer"));
const GcodeViewer = lazy(() => import("@/src/gcode-viewer"));

/** An action shown inside the mobile action sheet (long-press or •••). */
export type ViewerAction = {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  destructive?: boolean;
};

export type ViewerFile = {
  id: string;
  name: string;
  mimeType: string;
  viewerKind: ViewerKind;
  contentUrl: string;
  thumbnailUrl?: string | null;
  /** The person's own files only, for editing. */
  folderId?: string | null;
  locked?: boolean;
};

// A control inside the viewer, like the text find field, already used the
// key, or arrow keys are moving through text rather than to the next file.
const keyUsedInside = (event: KeyboardEvent) =>
  event.defaultPrevented ||
  (event.key !== "Escape" &&
    event.target instanceof Element &&
    event.target.closest("[data-text-viewer]") !== null);

const noSubscription = () => () => {};

const reducedMotion = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const isIosDevice = () =>
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

const formatMediaTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const hrs = Math.floor(whole / 3600);
  const mins = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  return hrs > 0
    ? `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
    : `${mins}:${String(secs).padStart(2, "0")}`;
};

type AppleVideoElement = HTMLVideoElement & {
  webkitSupportsFullscreen?: boolean;
  webkitEnterFullscreen?: () => void;
  webkitShowPlaybackTargetPicker?: () => void;
  webkitCurrentPlaybackTargetIsWireless?: boolean;
};

/**
 * Isolated mobile scrubber + controls so 60Hz `timeupdate` ticks never
 * re-render <MediaViewer> or the playing <video> element during playback/zoom.
 */
const MobileVideoControls = memo(function MobileVideoControls({
  videoRef,
  streamKey,
  chrome,
  autoMuted,
  onClearAutoMuted,
  onFullscreen,
  onExitFullscreen,
  onPlayingChange,
  onScrubbingChange,
}: {
  videoRef: RefObject<HTMLVideoElement | null>;
  streamKey: string;
  chrome: boolean;
  autoMuted: boolean;
  onClearAutoMuted: () => void;
  onFullscreen: () => void;
  onExitFullscreen?: () => void;
  onPlayingChange: (playing: boolean) => void;
  onScrubbingChange: (scrubbing: boolean) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const scrubbingRef = useRef(false);

  useEffect(() => {
    setCurrentTime(0);
    setDuration(0);
    const video = videoRef.current;
    if (!video) return;

    const syncAll = () => {
      setPlaying(!video.paused && !video.ended);
      setMuted(video.muted);
      if (Number.isFinite(video.duration)) setDuration(video.duration);
      if (!scrubbingRef.current) setCurrentTime(video.currentTime);
      onPlayingChange(!video.paused && !video.ended);
    };
    const onPlay = () => {
      setPlaying(true);
      onPlayingChange(true);
    };
    const onPause = () => {
      setPlaying(false);
      onPlayingChange(false);
    };
    const onTimeUpdate = () => {
      if (!scrubbingRef.current) setCurrentTime(video.currentTime);
    };
    const onDurationChange = () => {
      if (Number.isFinite(video.duration)) setDuration(video.duration);
    };
    const onVolumeChange = () => {
      setMuted(video.muted);
    };
    const onEndFullscreen = () => {
      syncAll();
      onExitFullscreen?.();
    };

    syncAll();
    video.addEventListener("loadedmetadata", syncAll);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("timeupdate", onTimeUpdate);
    video.addEventListener("durationchange", onDurationChange);
    video.addEventListener("volumechange", onVolumeChange);
    video.addEventListener("webkitendfullscreen", onEndFullscreen);
    return () => {
      video.removeEventListener("loadedmetadata", syncAll);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("timeupdate", onTimeUpdate);
      video.removeEventListener("durationchange", onDurationChange);
      video.removeEventListener("volumechange", onVolumeChange);
      video.removeEventListener("webkitendfullscreen", onEndFullscreen);
    };
  }, [videoRef, streamKey, onPlayingChange, onExitFullscreen]);

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  };

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const nextMuted = !video.muted;
    video.muted = nextMuted;
    setMuted(nextMuted);
    if (!nextMuted) onClearAutoMuted();
  };

  const unmuteFromPill = () => {
    const video = videoRef.current;
    if (!video) return;
    video.muted = false;
    setMuted(false);
    onClearAutoMuted();
  };

  const hideable = cn(
    "transition-opacity duration-200 motion-reduce:transition-none",
    !chrome && "pointer-events-none opacity-0",
  );

  return (
    <>
      {autoMuted && muted && !chrome ? (
        <button
          data-viewer-control
          aria-label="Unmute sound"
          className="fixed right-4 bottom-[max(1rem,env(safe-area-inset-bottom))] z-20 inline-flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-2 text-label font-medium text-white ring-1 ring-white/25 backdrop-blur-sm"
          type="button"
          onClick={unmuteFromPill}
        >
          <VolumeX aria-hidden className="size-4" />
          <span>Sound</span>
        </button>
      ) : null}

      <div
        data-viewer-control
        className={cn(
          "absolute inset-x-0 bottom-0 z-20 grid gap-2 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-4 pt-8 pb-[max(0.75rem,env(safe-area-inset-bottom))]",
          hideable,
        )}
      >
        <div className="flex items-center gap-2.5 text-label text-white/90 tabular-nums">
          <span className="w-10 text-right">
            {formatMediaTime(currentTime)}
          </span>
          <input
            aria-label="Video timeline"
            className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-white/30 accent-white"
            max={duration || 0}
            min={0}
            step={0.1}
            type="range"
            value={Math.min(currentTime, duration || 0)}
            onChange={(event) => {
              const nextTime = Number(event.target.value);
              setCurrentTime(nextTime);
              if (videoRef.current) videoRef.current.currentTime = nextTime;
            }}
            onPointerDown={() => {
              scrubbingRef.current = true;
              onScrubbingChange(true);
            }}
            onPointerUp={() => {
              scrubbingRef.current = false;
              onScrubbingChange(false);
            }}
            onPointerCancel={() => {
              scrubbingRef.current = false;
              onScrubbingChange(false);
            }}
          />
          <span className="w-11">
            -{formatMediaTime(Math.max(0, duration - currentTime))}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1">
            <Button
              aria-label={playing ? "Pause" : "Play"}
              className="size-11 rounded-full text-white hover:bg-white/15"
              size="icon"
              variant="ghost"
              onClick={togglePlay}
            >
              {playing ? (
                <Pause aria-hidden className="size-5 fill-current" />
              ) : (
                <Play aria-hidden className="size-5 fill-current" />
              )}
            </Button>
            <Button
              aria-label={muted ? "Unmute" : "Mute"}
              className="size-11 rounded-full text-white hover:bg-white/15"
              size="icon"
              variant="ghost"
              onClick={toggleMute}
            >
              {muted ? (
                <VolumeX aria-hidden className="size-5" />
              ) : (
                <Volume2 aria-hidden className="size-5" />
              )}
            </Button>
          </div>
          <Button
            aria-label="Full Screen"
            className="size-11 rounded-full text-white hover:bg-white/15"
            size="icon"
            variant="ghost"
            onClick={onFullscreen}
          >
            <Maximize2 aria-hidden className="size-5" />
          </Button>
        </div>
      </div>
    </>
  );
});

/**
 * Full-screen viewer for one file in a set:
 * - Desktop: arrows, filmstrip, Esc to close, standard video controls + loop
 * - iPhone / touch: full-bleed iOS Photos Studio stage, auto-play + loop,
 *   two-finger pinch-to-zoom & double-tap zoom on photos and videos, sleek
 *   auto-hiding overlay controls, and long-press / ••• Action Sheet.
 */
// fallow-ignore-next-line complexity
export function MediaViewer({
  files,
  index,
  onIndexChange,
  onClose,
  origin,
  downloadHref = (id) => `/api/files/files/${id}/download`,
  actions,
  navigation,
  hasMore = false,
  loadMore,
  edit,
  openOnComputer,
}: {
  /** The person's own files: text files can be edited and saved. */
  edit?: {
    /** Opens this file straight in the editor. */
    startFileId?: string | null;
    onSaved: (file: SavedFile) => void;
  };
  navigation?: {
    position: number;
    total: number;
    start: number;
    load: (offset: number) => Promise<ViewerFile[]>;
    onNavigate: (index: number) => void;
  };
  hasMore?: boolean;
  loadMore?: () => Promise<unknown>;
  files: ViewerFile[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  origin?: DOMRect | null;
  downloadHref?: ((id: string) => string) | null;
  /** Phones show these in the Action Sheet (long-press or •••). */
  actions?: (file: ViewerFile) => ViewerAction[];
  /** How to open this file in Staaash Desktop, when it can be. */
  openOnComputer?: (file: ViewerFile) => (() => void) | undefined;
}) {
  const file = files[index];
  const openInApp = openOnComputer?.(file);
  const position = navigation?.position ?? index;
  const count = navigation?.total ?? files.length;
  const navigate = navigation?.onNavigate ?? onIndexChange;
  const canNext = position < count - 1 || hasMore;

  const fileId = file?.id ?? "";
  const isVideo = file?.viewerKind === "video";
  const isImage = file?.viewerKind === "image";

  const inBrowser = useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
  const isCoarse = useCoarsePointer();
  const isIos = inBrowser && isIosDevice();
  const isMobilePlayer = isIos || isCoarse;
  const isFullBleedStage = isMobilePlayer && (isImage || isVideo);

  // A tap on the photo or video toggles the floating controls.
  const [chrome, setChrome] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);

  const [playing, setPlaying] = useState(false);
  const [autoMuted, setAutoMuted] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [videoFill, setVideoFill] = useState(false);
  const [airPlayActive, setAirPlayActive] = useState(false);

  const gestures = useViewerGestures({
    enabled: isImage || (isVideo && isMobilePlayer),
    zoomable: true,
    onNext: () => canNext && navigate(position + 1),
    onPrevious: () => position > 0 && navigate(position - 1),
    onClose,
    onTap: () => setChrome((shown) => !shown),
    onLongPress: isMobilePlayer ? () => setSheetOpen(true) : undefined,
  });
  const { reset: resetGestures } = gestures;
  useEffect(() => {
    resetGestures();
  }, [fileId, resetGestures]);

  const hideable = cn(
    "transition-opacity duration-200 motion-reduce:transition-none",
    !chrome && "pointer-events-none opacity-0",
  );
  const closeRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const grownFrom = useRef<string | null>(null);

  const needsPreview = isImage && needsPhotoPreview(file);
  const needsCompatVideo = Boolean(file && isVideo && needsVideoPreview(file));
  const [failed, setFailed] = useState<string | null>(null);
  const [manualCompatId, setManualCompatId] = useState<string | null>(null);
  const [manualCompatError, setManualCompatError] = useState<string | null>(
    null,
  );
  const [shownId, setShownId] = useState(fileId);
  if (shownId !== fileId) {
    setShownId(fileId);
    setFailed(null);
    setManualCompatId(null);
    setManualCompatError(null);
    setChrome(true);
    setSheetOpen(false);
    setPlaying(false);
    setAutoMuted(false);
    setScrubbing(false);
    setVideoFill(false);
    setAirPlayActive(false);
  }
  const [streamState, setStreamState] = useState<{
    fileId: string;
    url: string | null;
    waitingCompat: boolean;
    compatStatus: string | null;
    done: boolean;
  } | null>(null);
  const currentStream =
    streamState?.fileId === fileId ? streamState : null;

  const firstTryFailed = failed === `${fileId}:first`;
  const status = usePreviewStatus(
    fileId,
    needsCompatVideo ||
      Boolean(currentStream?.waitingCompat) ||
      manualCompatId === fileId ||
      (needsPreview && failed?.startsWith(`${fileId}:`) === true),
  );
  const attempt = needsPreview && status === "ready" ? "ready" : "first";
  const loadFailed = failed === `${fileId}:${isVideo ? "video" : attempt}`;
  const fail = () => setFailed(`${fileId}:${isVideo ? "video" : attempt}`);
  const [noPicture, setNoPicture] = useState<string | null>(null);

  const isPrivateStreamable =
    Boolean(file) &&
    isVideo &&
    file!.contentUrl.startsWith("/api/files/files/");
  const [airPlayAvailable, setAirPlayAvailable] = useState(false);

  useEffect(() => {
    setAirPlayAvailable(false);
    if (!isPrivateStreamable || !fileId) return;
    let cancelled = false;
    void fetch(
      appPath(`/api/files/files/${encodeURIComponent(fileId)}/stream-url`),
      { cache: "no-store" },
    )
      .then(async (response) => {
        if (!response.ok) throw new Error("Failed stream-url");
        return (await response.json()) as {
          ready: boolean;
          status: string | null;
          url: string | null;
        };
      })
      .then((data) => {
        if (cancelled) return;
        setStreamState({
          fileId,
          url: data.url,
          waitingCompat: !data.ready,
          compatStatus: data.status,
          done: true,
        });
      })
      .catch(() => {
        if (cancelled) return;
        setStreamState({
          fileId,
          url: null,
          waitingCompat: false,
          compatStatus: null,
          done: true,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [fileId, isPrivateStreamable, status]);

  useEffect(() => {
    const video = videoRef.current as AppleVideoElement | null;
    if (!video || !isVideo) return;
    const onAvailability = (event: Event) => {
      const available =
        (event as Event & { availability?: string }).availability ===
        "available";
      setAirPlayAvailable(available);
    };
    const onWirelessChange = () => {
      setAirPlayActive(Boolean(video.webkitCurrentPlaybackTargetIsWireless));
    };
    video.addEventListener(
      "webkitplaybacktargetavailabilitychanged",
      onAvailability,
    );
    video.addEventListener(
      "webkitcurrentplaybacktargetiswirelesschanged",
      onWirelessChange,
    );
    return () => {
      video.removeEventListener(
        "webkitplaybacktargetavailabilitychanged",
        onAvailability,
      );
      video.removeEventListener(
        "webkitcurrentplaybacktargetiswirelesschanged",
        onWirelessChange,
      );
    };
  }, [isVideo, fileId, streamState?.url]);

  // Keep the mobile/device screen awake while video playback is active.
  useEffect(() => {
    if (!isVideo || !playing || typeof navigator === "undefined" || !("wakeLock" in navigator)) {
      return;
    }
    let cancelled = false;
    let sentinel: WakeLockSentinel | null = null;

    const acquire = async () => {
      try {
        const lock = await navigator.wakeLock.request("screen");
        if (cancelled) {
          void lock.release().catch(() => {});
          return;
        }
        sentinel = lock;
      } catch {
        // Ignore if battery saver, permissions, or browser policy denies wake lock.
      }
    };

    const onVisibilityChange = () => {
      if (
        document.visibilityState === "visible" &&
        (!sentinel || sentinel.released)
      ) {
        void acquire();
      }
    };

    void acquire();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (sentinel) {
        void sentinel.release().catch(() => {});
        sentinel = null;
      }
    };
  }, [isVideo, playing]);

  // Auto-hide chrome smoothly on mobile while video is playing.
  useEffect(() => {
    if (!isMobilePlayer || !isVideo || !playing || !chrome || sheetOpen || scrubbing) {
      return;
    }
    const timer = setTimeout(() => setChrome(false), 3000);
    return () => clearTimeout(timer);
  }, [isMobilePlayer, isVideo, playing, chrome, sheetOpen, scrubbing]);

  useEffect(() => {
    closeRef.current?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (keyUsedInside(event)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        if (sheetOpen) setSheetOpen(false);
        else onClose();
      } else if (event.key === "ArrowLeft" && position > 0) {
        navigate(position - 1);
      } else if (event.key === "ArrowRight" && canNext) {
        navigate(position + 1);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [canNext, position, onClose, navigate, sheetOpen]);

  const startMobileAutoplay = useCallback((video: HTMLVideoElement) => {
    if (!isMobilePlayer) return;
    video.muted = false;
    void video.play().then(
      () => {
        setAutoMuted(false);
        setPlaying(true);
      },
      () => {
        video.muted = true;
        setAutoMuted(true);
        void video.play().then(
          () => setPlaying(true),
          () => setPlaying(false),
        );
      },
    );
  }, [isMobilePlayer]);

  if (!file) return null;

  // FLIP: start the image at the thumbnail's box, then let it settle.
  const growFromOrigin = (image: HTMLImageElement) => {
    if (!origin || grownFrom.current || reducedMotion()) return;
    grownFrom.current = file.id;
    const target = image.getBoundingClientRect();
    if (target.width === 0) return;
    image.animate(
      [
        {
          transform: `translate(${origin.left - target.left}px, ${origin.top - target.top}px) scale(${origin.width / target.width}, ${origin.height / target.height})`,
          transformOrigin: "top left",
          borderRadius: "12px",
        },
        { transform: "none", transformOrigin: "top left", borderRadius: "0" },
      ],
      { duration: 300, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
  };

  const href = file.contentUrl;
  const waitingForVideoCompat =
    isPrivateStreamable &&
    ((needsCompatVideo && !currentStream?.done) ||
      Boolean(currentStream?.waitingCompat) ||
      (manualCompatId === file.id &&
        status !== "ready" &&
        status !== "failed"));
  const resolvedVideoHref = isPrivateStreamable
    ? currentStream?.done
      ? (currentStream.url ?? href)
      : null
    : href;
  const canRequestCompatVideo =
    isPrivateStreamable &&
    status !== "queued" &&
    status !== "processing" &&
    manualCompatId !== file.id;
  const requestCompatVideo = async () => {
    setManualCompatError(null);
    setManualCompatId(file.id);
    setNoPicture(null);
    setFailed(null);
    try {
      const response = await fetch(
        appPath(`/api/files/files/${encodeURIComponent(file.id)}/derivative`),
        { method: "POST" },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: string;
        } | null;
        throw new Error(body?.error ?? "Could not start conversion.");
      }
    } catch (caught) {
      setManualCompatId(null);
      setManualCompatError(
        caught instanceof Error ? caught.message : "Could not start conversion.",
      );
    }
  };
  const enterVideoFullscreen = () => {
    const video = videoRef.current as AppleVideoElement | null;
    if (!video) return;
    resetGestures();
    if (video.webkitEnterFullscreen) {
      try {
        if (video.readyState >= 1) {
          if (video.paused) void video.play().catch(() => {});
          video.webkitEnterFullscreen();
        } else {
          const onLoaded = () => {
            if (video.paused) void video.play().catch(() => {});
            try {
              video.webkitEnterFullscreen?.();
            } catch {
              // ignore
            }
          };
          video.addEventListener("loadedmetadata", onLoaded, { once: true });
          video.load();
        }
      } catch {
        // ignore
      }
      return;
    }
    if (video.requestFullscreen) {
      void video.requestFullscreen().catch(() => {});
    } else if (document.documentElement.requestFullscreen) {
      void document.documentElement.requestFullscreen().catch(() => {});
    }
  };
  const openAirPlayPicker = () => {
    const video = videoRef.current as AppleVideoElement | null;
    if (!video) return;
    // Reset zoomed CSS layer and activate unmuted playback inside the user
    // gesture so iOS Safari promotes the AVAudioSession for Apple TV handoff.
    resetGestures();
    video.muted = false;
    setAutoMuted(false);
    void video.play().catch(() => {});
    video.webkitShowPlaybackTargetPicker?.();
  };
  const download = downloadHref?.(file.id);

  const imageStatus =
    needsPreview && firstTryFailed && isPreviewComing(status) ? (
      <PreparingPhoto thumbnailUrl={file.thumbnailUrl} />
    ) : loadFailed ||
      (needsPreview && firstTryFailed && attempt === "first") ? (
      <ViewerNotice
        downloadHref={download}
        title={
          needsPreview
            ? "No preview for this file"
            : "This picture can't be shown here"
        }
      />
    ) : null;
  const textViewer = (
    <TextFileViewer
      contentHref={href}
      mimeType={file.mimeType}
      edit={
        edit
          ? {
              fileId: file.id,
              folderId: file.folderId ?? null,
              locked: file.locked ?? false,
              start: edit.startFileId === file.id,
              onSaved: edit.onSaved,
            }
          : undefined
      }
      name={file.name}
    />
  );

  const content =
    file.viewerKind === "image" ? (
      imageStatus ? (
        <div
          {...gestures.handlers}
          className="flex size-full items-center justify-center"
          onPointerDown={(event) => {
            if (!(event.target as Element).closest("a")) {
              gestures.handlers.onPointerDown?.(event);
            }
          }}
          style={{ touchAction: gestures.touchAction }}
        >
          <div ref={gestures.setTarget} style={{ willChange: "transform" }}>
            {imageStatus}
          </div>
        </div>
      ) : (
        <img
          {...gestures.handlers}
          ref={gestures.setTarget}
          alt={file.name}
          className={cn(
            "object-contain select-none",
            isFullBleedStage
              ? "h-full w-full"
              : "max-h-full max-w-full",
          )}
          draggable={false}
          key={`${file.id}:${attempt}`}
          onError={fail}
          onLoad={(event) => growFromOrigin(event.currentTarget)}
          src={href}
          style={{
            touchAction: gestures.touchAction,
            willChange: "transform",
          }}
        />
      )
    ) : file.viewerKind === "video" ? (
      waitingForVideoCompat ? (
        <div
          aria-live="polite"
          className="relative flex size-full flex-col items-center justify-center gap-3"
        >
          {file.thumbnailUrl ? (
            <img
              alt=""
              className="max-h-full max-w-full object-contain opacity-45 blur-[2px] select-none"
              draggable={false}
              src={appPath(file.thumbnailUrl)}
            />
          ) : null}
          <div className="absolute flex flex-col items-center gap-2 rounded-2xl bg-black/75 px-5 py-4 text-center ring-1 ring-white/15">
            <Spinner className="size-6 text-white" />
            <p className="m-0 text-body font-medium text-white">
              Preparing video for iPhone &amp; Apple TV
            </p>
            <p className="m-0 text-label text-white/75">
              {currentStream?.compatStatus === "processing" ||
              status === "processing"
                ? "Converting to compatible MP4..."
                : "Queued for conversion..."}
            </p>
          </div>
        </div>
      ) : loadFailed ? (
        <div className="grid justify-items-center gap-4 px-4 text-center">
          <ViewerNotice
            downloadHref={download}
            title="Your browser can't play this video directly"
          />
          {canRequestCompatVideo ? (
            <Button
              size="sm"
              variant="media"
              onClick={() => void requestCompatVideo()}
            >
              <RefreshCw aria-hidden />
              Optimize for AirPlay (MP4)
            </Button>
          ) : null}
          {manualCompatError ? (
            <p className="m-0 text-label text-destructive-foreground">
              {manualCompatError}
            </p>
          ) : null}
        </div>
      ) : !resolvedVideoHref ? (
        <div className="flex size-full items-center justify-center">
          <Spinner className="size-6 text-white" />
        </div>
      ) : (
        <div
          {...(isMobilePlayer ? gestures.handlers : {})}
          className="relative flex size-full items-center justify-center overflow-hidden"
          style={
            isMobilePlayer ? { touchAction: gestures.touchAction } : undefined
          }
        >
          {noPicture === fileId ? (
            <div className="absolute top-16 z-10 flex flex-wrap items-center justify-center gap-2 sm:top-2">
              <ViewerChip busy={false}>
                This browser can&apos;t show a picture for this file
              </ViewerChip>
              {canRequestCompatVideo ? (
                <Button
                  size="sm"
                  variant="media"
                  onClick={() => void requestCompatVideo()}
                >
                  <RefreshCw aria-hidden />
                  Optimize for AirPlay (MP4)
                </Button>
              ) : null}
            </div>
          ) : null}
          <video
            ref={(el) => {
              videoRef.current = el;
              if (isMobilePlayer) gestures.setTarget(el);
            }}
            autoPlay={!isMobilePlayer}
            className={cn(
              "select-none",
              isMobilePlayer
                ? videoFill
                  ? "h-full w-full object-cover"
                  : "h-full w-full object-contain"
                : "max-h-full w-full max-w-full object-contain sm:w-auto",
            )}
            controls={!isMobilePlayer}
            key={`${file.id}:${resolvedVideoHref}`}
            loop
            playsInline
            poster={file.thumbnailUrl ? appPath(file.thumbnailUrl) : undefined}
            preload="metadata"
            src={appPath(resolvedVideoHref)}
            style={isMobilePlayer ? { willChange: "transform" } : undefined}
            onEnded={() => setPlaying(false)}
            onError={fail}
            onPause={() => setPlaying(false)}
            onPlay={() => setPlaying(true)}
            {...({ "x-webkit-airplay": "allow" } as Record<string, string>)}
            onLoadedMetadata={(event) => {
              const vid = event.currentTarget;
              if (vid.videoWidth === 0) setNoPicture(fileId);
              else setNoPicture(null);
              startMobileAutoplay(vid);
            }}
          >
            Your browser can't play this video.
          </video>
        </div>
      )
    ) : file.viewerKind === "audio" ? (
      <AudioPlayer
        coverUrl={file.thumbnailUrl}
        key={file.id}
        name={file.name}
        src={href}
      />
    ) : file.viewerKind === "model" ? (
      <div className="size-full max-w-6xl" key={href}>
        <Suspense>
          <ModelViewer
            contentHref={href}
            name={file.name}
            onEdgeSwipe={(direction) => {
              if (direction === "next" && canNext) navigate(position + 1);
              if (direction === "previous" && position > 0) {
                navigate(position - 1);
              }
            }}
          />
        </Suspense>
      </div>
    ) : file.viewerKind === "pdf" ? (
      isIos ? (
        <div className="flex size-full flex-col gap-3">
          <iframe
            className="min-h-0 w-full flex-1 rounded-lg bg-white"
            key={file.id}
            src={appPath(href)}
            title={file.name}
          />
          <div className="flex shrink-0 justify-center">
            <Button
              render={<a href={appPath(href)} rel="noreferrer" target="_blank" />}
              size="sm"
              variant="media"
            >
              <ExternalLink aria-hidden />
              Open Full PDF
            </Button>
          </div>
        </div>
      ) : (
        <embed
          className="size-full rounded-lg bg-white"
          key={file.id}
          src={appPath(href)}
          type="application/pdf"
        />
      )
    ) : isGcodeFile(file.name) ? (
      <Suspense key={file.id}>
        <GcodeViewer
          contentHref={href}
          name={file.name}
          startOnText={edit?.startFileId === file.id}
          text={textViewer}
        />
      </Suspense>
    ) : (
      <div className="flex size-full max-w-4xl overflow-hidden rounded-xl bg-card text-card-foreground has-data-split:max-w-7xl">
        {textViewer}
      </div>
    );

  const fileActions = actions?.(file) ?? [];
  const regularActions = fileActions.filter((action) => !action.destructive);
  const destructiveActions = fileActions.filter((action) => action.destructive);
  const showAirPlayButton =
    Boolean(isVideo && resolvedVideoHref) && (airPlayAvailable || isIos);

  if (!inBrowser) return null;
  return createPortal(
    <div
      aria-label={file.name}
      aria-modal
      data-slot="media-viewer"
      className={cn(
        "fixed inset-0 z-50 flex h-dvh animate-in flex-col overflow-hidden overscroll-contain text-white duration-260 fade-in motion-reduce:animate-none",
        isVideo || isFullBleedStage
          ? "bg-black"
          : "bg-black/95 sm:bg-black/60 sm:backdrop-blur-md contrast-more:bg-black/90 contrast-more:backdrop-blur-none [@media(prefers-reduced-transparency:reduce)]:bg-black/90 [@media(prefers-reduced-transparency:reduce)]:backdrop-blur-none",
      )}
      role="dialog"
    >
      <header
        data-viewer-control
        className={cn(
          "flex shrink-0 items-center gap-2 pt-[max(0.5rem,env(safe-area-inset-top))] ps-[max(0.75rem,env(safe-area-inset-left))] pe-[max(0.75rem,env(safe-area-inset-right))]",
          isFullBleedStage
            ? "absolute inset-x-0 top-0 z-20 bg-gradient-to-b from-black/75 via-black/35 to-transparent pb-6"
            : "min-h-14",
          hideable,
        )}
      >
        <Button
          aria-label="Close"
          className="size-11 rounded-full sm:size-9"
          ref={closeRef}
          size="icon"
          variant="media-close"
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
        <div className="grid min-w-0 flex-1 px-1">
          <MiddleName
            className="text-body font-medium drop-shadow-sm"
            name={file.name}
          />
          {count > 1 ? (
            <span className="text-label text-white/80 tabular-nums drop-shadow-sm">
              {position + 1} of {count}
              {hasMore ? "+" : ""}
            </span>
          ) : null}
        </div>
        {showAirPlayButton ? (
          <Button
            aria-label={airPlayActive ? "AirPlay active" : "AirPlay"}
            className={cn(
              "size-11 rounded-full sm:size-auto sm:rounded-md",
              airPlayActive && "bg-primary text-primary-foreground",
            )}
            size="sm"
            variant="media"
            onClick={openAirPlayPicker}
          >
            <Cast aria-hidden />
            <span className="max-sm:hidden">
              {airPlayActive ? "AirPlay Active" : "AirPlay"}
            </span>
          </Button>
        ) : null}
        {!isMobilePlayer && isVideo && resolvedVideoHref ? (
          <Button
            aria-label="Full Screen"
            size="sm"
            variant="media"
            onClick={enterVideoFullscreen}
          >
            <Maximize2 aria-hidden />
            <span className="max-sm:hidden">Full Screen</span>
          </Button>
        ) : null}
        {file.viewerKind === "pdf" ? (
          <Button
            render={<a href={appPath(href)} rel="noreferrer" target="_blank" />}
            size="sm"
            variant="media"
          >
            <ExternalLink aria-hidden />
            <span className="max-sm:hidden">Open in new tab</span>
          </Button>
        ) : null}
        {openInApp ? (
          <Button
            className="max-sm:hidden"
            size="sm"
            variant="media"
            onClick={openInApp}
          >
            <MonitorUp aria-hidden />
            Open on this computer
          </Button>
        ) : null}
        {downloadHref ? (
          <Button
            className={isMobilePlayer ? "hidden" : undefined}
            render={<a href={appPath(downloadHref(file.id))} />}
            size="sm"
            variant="media"
          >
            <Download aria-hidden />
            <span className="max-sm:hidden">Download</span>
          </Button>
        ) : null}
        {isMobilePlayer ? (
          <Button
            aria-label="More options"
            className="size-11 rounded-full"
            size="icon"
            variant="media-close"
            onClick={() => setSheetOpen(true)}
          >
            <MoreHorizontal aria-hidden />
          </Button>
        ) : null}
      </header>

      <div
        className={cn(
          "relative flex items-center justify-center",
          isFullBleedStage
            ? "absolute inset-0"
            : cn(
                "min-h-0 flex-1",
                isVideo ? "px-0 pb-0 sm:px-16 sm:pb-4" : "px-4 pb-4 sm:px-16",
              ),
        )}
        onClick={(event) => {
          if (!isVideo && !isFullBleedStage && event.target === event.currentTarget) {
            onClose();
          }
        }}
      >
        {content}
        {position > 0 ? (
          <Button
            aria-label="Previous"
            className={cn("left-2 max-sm:hidden", hideable)}
            size="icon-lg"
            variant="media-navigation"
            onClick={() => navigate(position - 1)}
          >
            <ChevronLeft aria-hidden />
          </Button>
        ) : null}
        {canNext ? (
          <Button
            aria-label="Next"
            className={cn("right-2 max-sm:hidden", hideable)}
            size="icon-lg"
            variant="media-navigation"
            onClick={() => navigate(position + 1)}
          >
            <ChevronRight aria-hidden />
          </Button>
        ) : null}
      </div>

      {/* Isolated mobile video controls (zero lag during playback/zoom) */}
      {isMobilePlayer &&
      isVideo &&
      resolvedVideoHref &&
      !loadFailed &&
      !waitingForVideoCompat ? (
        <MobileVideoControls
          autoMuted={autoMuted}
          chrome={chrome}
          streamKey={`${file.id}:${resolvedVideoHref}`}
          videoRef={videoRef}
          onClearAutoMuted={() => setAutoMuted(false)}
          onExitFullscreen={() => setChrome(true)}
          onFullscreen={enterVideoFullscreen}
          onPlayingChange={setPlaying}
          onScrubbingChange={setScrubbing}
        />
      ) : null}

      {count > 1 ? (
        <ViewerFilmstrip
          className={cn("shrink-0 px-4 pb-4 max-sm:hidden", hideable)}
          files={files}
          start={navigation?.start}
          index={position}
          total={count}
          load={navigation?.load}
          onNavigate={navigate}
          hasMore={hasMore}
          loadMore={loadMore}
        />
      ) : null}

      {/* iOS Studio Action Sheet (opened via long press or •••) */}
      <Drawer open={sheetOpen} onOpenChange={setSheetOpen}>
        <DrawerPopup showBar>
          <DrawerTitle className="sr-only">File options</DrawerTitle>
          <DrawerPanel className="grid gap-3 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <div className="px-1">
              <MiddleName className="text-body font-medium" name={file.name} />
            </div>
            <DrawerMenu>
              <DrawerMenuGroup>
                {regularActions.map((action) => (
                  <DrawerMenuItem
                    key={action.label}
                    onClick={() => {
                      setSheetOpen(false);
                      action.onClick();
                    }}
                  >
                    <span className="inline-flex w-4.5 justify-center text-muted-foreground [&_svg]:size-4">
                      {action.icon}
                    </span>
                    <span>{action.label}</span>
                  </DrawerMenuItem>
                ))}
                {fileActions.length === 0 && download ? (
                  <DrawerMenuItem
                    render={<a href={appPath(download)} />}
                    onClick={() => setSheetOpen(false)}
                  >
                    <span className="inline-flex w-4.5 justify-center text-muted-foreground">
                      <Download aria-hidden className="size-4" />
                    </span>
                    <span>Download</span>
                  </DrawerMenuItem>
                ) : null}
                {showAirPlayButton ? (
                  <DrawerMenuItem
                    onClick={() => {
                      setSheetOpen(false);
                      openAirPlayPicker();
                    }}
                  >
                    <span className="inline-flex w-4.5 justify-center text-muted-foreground">
                      <Cast aria-hidden className="size-4" />
                    </span>
                    <span>AirPlay</span>
                  </DrawerMenuItem>
                ) : null}
                {isMobilePlayer && isVideo && resolvedVideoHref ? (
                  <>
                    <DrawerMenuItem
                      onClick={() => {
                        setSheetOpen(false);
                        enterVideoFullscreen();
                      }}
                    >
                      <span className="inline-flex w-4.5 justify-center text-muted-foreground">
                        <Maximize2 aria-hidden className="size-4" />
                      </span>
                      <span>Apple System Player (PiP)</span>
                    </DrawerMenuItem>
                    <DrawerMenuItem
                      onClick={() => {
                        setSheetOpen(false);
                        setVideoFill((fill) => !fill);
                      }}
                    >
                      <span className="inline-flex w-4.5 justify-center text-muted-foreground">
                        {videoFill ? (
                          <Minimize2 aria-hidden className="size-4" />
                        ) : (
                          <Maximize2 aria-hidden className="size-4" />
                        )}
                      </span>
                      <span>{videoFill ? "Fit screen" : "Fill screen"}</span>
                    </DrawerMenuItem>
                  </>
                ) : null}
                {canRequestCompatVideo ? (
                  <DrawerMenuItem
                    onClick={() => {
                      setSheetOpen(false);
                      void requestCompatVideo();
                    }}
                  >
                    <span className="inline-flex w-4.5 justify-center text-muted-foreground">
                      <RefreshCw aria-hidden className="size-4" />
                    </span>
                    <span>Optimize for AirPlay (MP4)</span>
                  </DrawerMenuItem>
                ) : null}
                {file.viewerKind === "pdf" ? (
                  <DrawerMenuItem
                    render={
                      <a href={appPath(href)} rel="noreferrer" target="_blank" />
                    }
                    onClick={() => setSheetOpen(false)}
                  >
                    <span className="inline-flex w-4.5 justify-center text-muted-foreground">
                      <ExternalLink aria-hidden className="size-4" />
                    </span>
                    <span>Open Full PDF</span>
                  </DrawerMenuItem>
                ) : null}
              </DrawerMenuGroup>
              {destructiveActions.length > 0 ? (
                <>
                  <DrawerMenuSeparator />
                  <DrawerMenuGroup>
                    {destructiveActions.map((action) => (
                      <DrawerMenuItem
                        className="text-destructive-foreground"
                        key={action.label}
                        onClick={() => {
                          setSheetOpen(false);
                          action.onClick();
                        }}
                      >
                        <span className="inline-flex w-4.5 justify-center [&_svg]:size-4">
                          {action.icon}
                        </span>
                        <span>{action.label}</span>
                      </DrawerMenuItem>
                    ))}
                  </DrawerMenuGroup>
                </>
              ) : null}
            </DrawerMenu>
          </DrawerPanel>
        </DrawerPopup>
      </Drawer>
    </div>,
    document.body,
  );
}
