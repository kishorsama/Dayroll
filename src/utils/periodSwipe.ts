import { useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

export type PeriodSwipeDirection = 'prev' | 'next';

export interface ResolvePeriodSwipeInput {
  dx: number;
  dy: number;
  elapsedMs: number;
  minDistancePx?: number;
  maxDurationMs?: number;
  directionRatio?: number;
}

const DEFAULT_MIN_DISTANCE_PX = 40;
const DEFAULT_MAX_DURATION_MS = 700;
const DEFAULT_DIRECTION_RATIO = 1.3;

/**
 * Resolve whether a completed horizontal touch/pen gesture represents a
 * previous-period (swipe right) or next-period (swipe left) navigation.
 */
export function resolvePeriodSwipeDirection({
  dx,
  dy,
  elapsedMs,
  minDistancePx = DEFAULT_MIN_DISTANCE_PX,
  maxDurationMs = DEFAULT_MAX_DURATION_MS,
  directionRatio = DEFAULT_DIRECTION_RATIO,
}: ResolvePeriodSwipeInput): PeriodSwipeDirection | null {
  if (elapsedMs < 0 || elapsedMs > maxDurationMs) return null;

  const absX = Math.abs(dx);
  const absY = Math.abs(dy);
  if (absX < minDistancePx) return null;
  if (absX <= absY * directionRatio) return null;

  return dx < 0 ? 'next' : 'prev';
}

interface ActiveSwipeState {
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
}

export interface UsePeriodSwipeOptions {
  onPrevPeriod?: () => void;
  onNextPeriod?: () => void;
  /** Allow mouse drags in addition to touch/pen (default false to avoid interfering with text selection or clicks). */
  allowMouse?: boolean;
  /** CSS selector for interactive elements inside the container whose pointerdown should not start a swipe. */
  ignoreSelector?: string;
}

/**
 * Lightweight horizontal touch-swipe detector for period navigation.
 * Pair with `touch-pan-y` on the host element so vertical scrolling continues
 * natively while horizontal swipes reliably report pointerup.
 */
export function usePeriodSwipe<T extends HTMLElement = HTMLElement>({
  onPrevPeriod,
  onNextPeriod,
  allowMouse = false,
  ignoreSelector,
}: UsePeriodSwipeOptions) {
  const activeRef = useRef<ActiveSwipeState | null>(null);

  if (!onPrevPeriod && !onNextPeriod) {
    return {};
  }

  const onPointerDown = (e: ReactPointerEvent<T>) => {
    if (!allowMouse && e.pointerType === 'mouse') return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (ignoreSelector && e.target instanceof Element && e.target.closest(ignoreSelector)) {
      return;
    }

    activeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startTime: Date.now(),
    };
  };

  const onPointerUp = (e: ReactPointerEvent<T>) => {
    const start = activeRef.current;
    if (!start || start.pointerId !== e.pointerId) return;
    activeRef.current = null;

    const direction = resolvePeriodSwipeDirection({
      dx: e.clientX - start.startX,
      dy: e.clientY - start.startY,
      elapsedMs: Date.now() - start.startTime,
    });

    if (direction === 'prev') {
      onPrevPeriod?.();
    } else if (direction === 'next') {
      onNextPeriod?.();
    }
  };

  const onPointerCancel = (e: ReactPointerEvent<T>) => {
    if (activeRef.current?.pointerId === e.pointerId) {
      activeRef.current = null;
    }
  };

  return {
    onPointerDown,
    onPointerUp,
    onPointerCancel,
  };
}

