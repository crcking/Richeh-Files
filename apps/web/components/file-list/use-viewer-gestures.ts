import {
  useCallback,
  useEffect,
  useRef,
  type PointerEvent,
} from "react";

type Point = { x: number; y: number };
type ContainerBox = {
  width: number;
  height: number;
  centerX: number;
  centerY: number;
};

const SWIPE = 60;
const CLOSE = 110;
const TAP = 8;
const LONG_PRESS_MOVE = 10;
const LONG_PRESS_MS = 500;
const DOUBLE_TAP_MS = 260;
const DOUBLE_TAP_DISTANCE = 28;
const DOUBLE_TAP_ZOOM = 2.5;
const MAX_ZOOM = 4;
const EDGE_SWIPE_GUARD_PX = 28;

/** What a finished one-finger gesture means. */
// Exported for its test.
// fallow-ignore-next-line unused-export
export function readSwipe(dx: number, dy: number, zoomed: boolean) {
  if (Math.hypot(dx, dy) < TAP) return "tap";
  if (zoomed) return "pan";
  if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > SWIPE) {
    return dx < 0 ? "next" : "previous";
  }
  return dy > CLOSE ? "close" : "none";
}

const distance = (points: Point[]) => {
  const [a, b] = points;
  return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
};

const midpoint = (points: Point[]): Point => {
  const [a, b] = points;
  return a && b ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : { x: 0, y: 0 };
};

const clampOffset = (
  x: number,
  y: number,
  zoom: number,
  box: ContainerBox | null,
): Point => {
  if (zoom <= 1.02) return { x: 0, y: 0 };
  const width =
    box?.width || (typeof window !== "undefined" ? window.innerWidth : 400);
  const height =
    box?.height || (typeof window !== "undefined" ? window.innerHeight : 800);
  const maxX = ((zoom - 1) * width) / 2;
  const maxY = ((zoom - 1) * height) / 2;
  return {
    x: Math.max(-maxX, Math.min(maxX, x)),
    y: Math.max(-maxY, Math.min(maxY, y)),
  };
};

/**
 * High-fps GPU-composited touch gestures for photos & videos (iOS Photos Studio):
 * - Direct DOM transform updates via requestAnimationFrame (zero React re-renders)
 * - Two-finger pinch to zoom (1x - 4x) & simultaneous two-finger pan around focal point
 * - Single-finger pan while zoomed
 * - Double-tap to zoom in/out (1x <-> 2.5x)
 * - Long press (500ms) for action sheet
 * - Swipe sideways for next/previous, pull down to close, single tap to toggle chrome
 */
export function useViewerGestures({
  enabled = true,
  zoomable = true,
  onNext,
  onPrevious,
  onClose,
  onTap,
  onLongPress,
}: {
  enabled?: boolean;
  zoomable?: boolean;
  onNext: () => void;
  onPrevious: () => void;
  onClose: () => void;
  onTap: () => void;
  onLongPress?: () => void;
}) {
  const targetElRef = useRef<HTMLElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const pointers = useRef(new Map<number, Point>());
  const containerBox = useRef<ContainerBox | null>(null);

  const start = useRef<{
    anchor: Point;
    rawPoint: Point;
    startOffset: Point;
    startMidpoint: Point;
    zoom: number;
    spread: number;
    pinched: boolean;
  } | null>(null);

  const offsetRef = useRef<Point>({ x: 0, y: 0 });
  const zoomRef = useRef(1);

  const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressFired = useRef(false);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTap = useRef<{ time: number; point: Point } | null>(null);

  const writeDom = useCallback((el: HTMLElement, animate: boolean) => {
    const z = zoomRef.current;
    const { x, y } = offsetRef.current;
    const pull = z > 1.02 ? 0 : Math.max(0, y);
    el.style.transition = animate
      ? "transform 180ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease"
      : "none";
    el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${z})`;
    el.style.opacity = String(1 - Math.min(pull / 400, 0.5));
  }, []);

  const scheduleDom = useCallback(
    (animate = false) => {
      const el = targetElRef.current;
      if (!el) return;
      if (animate) {
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        writeDom(el, true);
        return;
      }
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        if (targetElRef.current) writeDom(targetElRef.current, false);
      });
    },
    [writeDom],
  );

  const setTarget = useCallback(
    (node: HTMLElement | null) => {
      targetElRef.current = node;
      if (node) writeDom(node, false);
    },
    [writeDom],
  );

  const cancelLongPress = useCallback(() => {
    if (longPressTimer.current) {
      clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }, []);

  const cancelTapTimer = useCallback(() => {
    if (tapTimer.current) {
      clearTimeout(tapTimer.current);
      tapTimer.current = null;
    }
  }, []);

  const reset = useCallback(() => {
    cancelLongPress();
    cancelTapTimer();
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pointers.current.clear();
    start.current = null;
    longPressFired.current = false;
    lastTap.current = null;
    offsetRef.current = { x: 0, y: 0 };
    zoomRef.current = 1;
    if (targetElRef.current) writeDom(targetElRef.current, false);
  }, [cancelLongPress, cancelTapTimer, writeDom]);

  useEffect(() => reset, [reset]);

  const measureContainer = (el: HTMLElement): ContainerBox => {
    const rect = el.getBoundingClientRect();
    return {
      width: rect.width,
      height: rect.height,
      centerX: rect.left + rect.width / 2,
      centerY: rect.top + rect.height / 2,
    };
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!enabled || event.pointerType === "mouse") return;
    if (
      (event.target as Element | null)?.closest(
        "button, a, input, [data-viewer-control]",
      )
    ) {
      return;
    }
    // Leave the iOS/Safari left edge free for system swipe-back navigation when unzoomed.
    if (zoomRef.current <= 1.02 && event.clientX < EDGE_SWIPE_GUARD_PX) return;

    event.currentTarget.setPointerCapture(event.pointerId);
    containerBox.current = measureContainer(event.currentTarget);

    const pt = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, pt);
    const all = [...pointers.current.values()];

    if (all.length === 1) {
      longPressFired.current = false;
      start.current = {
        anchor: {
          x: pt.x - offsetRef.current.x,
          y: pt.y - offsetRef.current.y,
        },
        rawPoint: pt,
        startOffset: { ...offsetRef.current },
        startMidpoint: pt,
        zoom: zoomRef.current,
        spread: 0,
        pinched: false,
      };
      cancelLongPress();
      if (onLongPress) {
        longPressTimer.current = setTimeout(() => {
          longPressTimer.current = null;
          longPressFired.current = true;
          cancelTapTimer();
          onLongPress();
        }, LONG_PRESS_MS);
      }
    } else if (all.length >= 2) {
      cancelLongPress();
      cancelTapTimer();
      const firstTwo = all.slice(0, 2);
      const mid = midpoint(firstTwo);
      start.current = {
        anchor: {
          x: mid.x - offsetRef.current.x,
          y: mid.y - offsetRef.current.y,
        },
        rawPoint: mid,
        startOffset: { ...offsetRef.current },
        startMidpoint: mid,
        zoom: zoomRef.current,
        spread: distance(firstTwo),
        pinched: true,
      };
    }
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    if (!enabled || !pointers.current.has(event.pointerId) || !start.current) {
      return;
    }
    const pt = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, pt);
    const points = [...pointers.current.values()];

    if (points.length >= 2 && zoomable && start.current.spread > 0) {
      cancelLongPress();
      const firstTwo = points.slice(0, 2);
      const curSpread = distance(firstTwo);
      const curMid = midpoint(firstTwo);
      const startZoom = start.current.zoom;
      const nextZoom = Math.min(
        MAX_ZOOM,
        Math.max(1, (startZoom * curSpread) / start.current.spread),
      );
      const scaleRatio = nextZoom / startZoom;
      const box = containerBox.current;
      const fx = box ? start.current.startMidpoint.x - box.centerX : 0;
      const fy = box ? start.current.startMidpoint.y - box.centerY : 0;

      const rawX =
        curMid.x -
        start.current.startMidpoint.x +
        start.current.startOffset.x * scaleRatio +
        fx * (1 - scaleRatio);
      const rawY =
        curMid.y -
        start.current.startMidpoint.y +
        start.current.startOffset.y * scaleRatio +
        fy * (1 - scaleRatio);

      zoomRef.current = nextZoom;
      offsetRef.current = clampOffset(rawX, rawY, nextZoom, box);
      scheduleDom(false);
      return;
    }

    if (
      Math.hypot(
        pt.x - start.current.rawPoint.x,
        pt.y - start.current.rawPoint.y,
      ) > LONG_PRESS_MOVE
    ) {
      cancelLongPress();
    }

    if (longPressFired.current) return;

    const rawX = pt.x - start.current.anchor.x;
    const rawY = pt.y - start.current.anchor.y;
    offsetRef.current =
      zoomRef.current > 1.02
        ? clampOffset(rawX, rawY, zoomRef.current, containerBox.current)
        : { x: rawX, y: rawY };
    scheduleDom(false);
  };

  const handleTap = (pt: Point) => {
    const now = Date.now();
    if (
      zoomable &&
      lastTap.current &&
      now - lastTap.current.time < DOUBLE_TAP_MS &&
      Math.hypot(
        pt.x - lastTap.current.point.x,
        pt.y - lastTap.current.point.y,
      ) < DOUBLE_TAP_DISTANCE
    ) {
      cancelTapTimer();
      lastTap.current = null;
      if (zoomRef.current > 1.02) {
        zoomRef.current = 1;
        offsetRef.current = { x: 0, y: 0 };
      } else {
        const box = containerBox.current;
        const fx = box ? pt.x - box.centerX : 0;
        const fy = box ? pt.y - box.centerY : 0;
        const ratio = DOUBLE_TAP_ZOOM;
        zoomRef.current = DOUBLE_TAP_ZOOM;
        offsetRef.current = clampOffset(
          fx * (1 - ratio),
          fy * (1 - ratio),
          DOUBLE_TAP_ZOOM,
          box,
        );
      }
      scheduleDom(true);
      return;
    }

    lastTap.current = { time: now, point: pt };
    cancelTapTimer();
    tapTimer.current = setTimeout(() => {
      tapTimer.current = null;
      lastTap.current = null;
      onTap();
    }, DOUBLE_TAP_MS);
  };

  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    const started = start.current;
    const pt = { x: event.clientX, y: event.clientY };
    if (!pointers.current.delete(event.pointerId) || !started) return;

    cancelLongPress();

    // One finger lifted after a pinch: re-anchor remaining finger so pan stays smooth.
    if (pointers.current.size === 1) {
      const remaining = [...pointers.current.values()][0]!;
      start.current = {
        anchor: {
          x: remaining.x - offsetRef.current.x,
          y: remaining.y - offsetRef.current.y,
        },
        rawPoint: remaining,
        startOffset: { ...offsetRef.current },
        startMidpoint: remaining,
        zoom: zoomRef.current,
        spread: 0,
        pinched: true,
      };
      return;
    }
    if (pointers.current.size > 0) return;

    start.current = null;

    if (longPressFired.current) {
      longPressFired.current = false;
      if (zoomRef.current <= 1.02) {
        offsetRef.current = { x: 0, y: 0 };
        scheduleDom(true);
      }
      return;
    }

    if (zoomRef.current <= 1.02) {
      zoomRef.current = 1;
    }

    if (started.pinched) {
      if (zoomRef.current <= 1.02) {
        offsetRef.current = { x: 0, y: 0 };
        scheduleDom(true);
      }
      return;
    }

    const curOffset = offsetRef.current;
    const action = readSwipe(
      curOffset.x,
      curOffset.y,
      zoomRef.current > 1.02 && started.zoom > 1.02,
    );
    if (action === "pan") return;
    if (zoomRef.current <= 1.02) {
      offsetRef.current = { x: 0, y: 0 };
      scheduleDom(true);
    }

    if (action === "tap") {
      handleTap(pt);
      return;
    }
    if (action === "next") onNext();
    else if (action === "previous") onPrevious();
    else if (action === "close") onClose();
  };

  return {
    setTarget,
    handlers: enabled
      ? {
          onPointerDown,
          onPointerMove,
          onPointerUp,
          onPointerCancel: onPointerUp,
        }
      : {},
    touchAction: enabled ? ("none" as const) : ("auto" as const),
    reset,
  };
}
