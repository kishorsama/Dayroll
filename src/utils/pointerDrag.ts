export interface DragPoint {
  clientX: number;
  clientY: number;
  ctrlKey: boolean;
  isTouch: boolean;
}

export interface DragEndPoint extends DragPoint {
  didDrag: boolean;
}

export interface EdgeAutoScrollInput {
  clientX: number;
  clientY: number;
  containerRect: {
    left: number;
    top: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  };
  leftInsetPx?: number;
  topInsetPx?: number;
  edgeSizePx?: number;
  maxStepPx?: number;
}

export interface StartPointerDragOptions {
  event: {
    pointerType: string;
    button: number;
    isPrimary?: boolean;
    pointerId: number;
    clientX: number;
    clientY: number;
    ctrlKey: boolean;
    preventDefault: () => void;
  };
  scrollContainer?: HTMLElement | null;
  scrollLeftInsetPx?: number;
  scrollTopInsetPx?: number;
  touchHoldDelayMs?: number;
  touchSlopPx?: number;
  mouseDragThresholdPx?: number;
  touchDragActiveRef?: { current: boolean };
  suppressClickUntilRef?: { current: number };
  cleanupRef?: { current: (() => void) | null };
  onStart?: (pt: DragPoint) => void;
  onMove: (pt: DragPoint) => void;
  onEnd: (pt: DragEndPoint) => void;
  onCancel: () => void;
  onModifierChange?: (ctrlKey: boolean) => void;
}

/**
 * Consumes a post-drag synthetic click suppression window if still active.
 */
export function consumeSuppressedClick(suppressClickUntilRef: { current: number }): boolean {
  if (Date.now() <= suppressClickUntilRef.current) {
    suppressClickUntilRef.current = 0;
    return true;
  }
  return false;
}

/**
 * Computes per-frame scroll deltas when a dragged pointer approaches edges of a scrollable container.
 */
export function computeEdgeAutoScrollDelta({
  clientX,
  clientY,
  containerRect,
  leftInsetPx = 0,
  topInsetPx = 0,
  edgeSizePx = 38,
  maxStepPx = 10,
}: EdgeAutoScrollInput): { dx: number; dy: number } {
  const effectiveW = Math.max(0, containerRect.width - leftInsetPx);
  const effectiveH = Math.max(0, containerRect.height - topInsetPx);
  const edgeX = Math.min(edgeSizePx, Math.floor(effectiveW / 3));
  const edgeY = Math.min(edgeSizePx, Math.floor(effectiveH / 3));

  let dx = 0;
  let dy = 0;

  if (edgeX > 0) {
    const leftBound = containerRect.left + leftInsetPx + edgeX;
    const rightBound = containerRect.right - edgeX;
    if (clientX < leftBound && clientX >= containerRect.left - 32) {
      const ratio = Math.min(1, (leftBound - clientX) / edgeX);
      dx = -Math.max(1, Math.ceil(ratio * maxStepPx));
    } else if (clientX > rightBound && clientX <= containerRect.right + 32) {
      const ratio = Math.min(1, (clientX - rightBound) / edgeX);
      dx = Math.max(1, Math.ceil(ratio * maxStepPx));
    }
  }

  if (edgeY > 0) {
    const topBound = containerRect.top + topInsetPx + edgeY;
    const bottomBound = containerRect.bottom - edgeY;
    if (clientY < topBound && clientY >= containerRect.top - 32) {
      const ratio = Math.min(1, (topBound - clientY) / edgeY);
      dy = -Math.max(1, Math.ceil(ratio * maxStepPx));
    } else if (clientY > bottomBound && clientY <= containerRect.bottom + 32) {
      const ratio = Math.min(1, (clientY - bottomBound) / edgeY);
      dy = Math.max(1, Math.ceil(ratio * maxStepPx));
    }
  }

  return { dx, dy };
}

/**
 * Registers a non-passive touchmove listener that only blocks native scrolling while a touch drag is active.
 */
export function attachTouchScrollLock(
  element: HTMLElement | null,
  touchDragActiveRef: { current: boolean }
): () => void {
  if (!element) return () => {};
  const onTouchMove = (ev: TouchEvent) => {
    if (touchDragActiveRef.current) {
      ev.preventDefault();
    }
  };
  element.addEventListener('touchmove', onTouchMove, { passive: false });
  return () => {
    element.removeEventListener('touchmove', onTouchMove);
  };
}

/**
 * Orchestrates mouse (immediate drag on move) and touch/pen (press-and-hold then drag) interactions
 * without blocking quick taps or native scrolling on touch screens.
 */
export function startPointerDrag({
  event,
  scrollContainer,
  scrollLeftInsetPx = 0,
  scrollTopInsetPx = 0,
  touchHoldDelayMs = 200,
  touchSlopPx = 6,
  mouseDragThresholdPx = 5,
  touchDragActiveRef,
  suppressClickUntilRef,
  cleanupRef,
  onStart,
  onMove,
  onEnd,
  onCancel,
  onModifierChange,
}: StartPointerDragOptions): (() => void) | null {
  const isMouse = event.pointerType === 'mouse';
  if (isMouse && event.button !== 0) return null;
  if (event.isPrimary === false) return null;

  cleanupRef?.current?.();
  if (suppressClickUntilRef) {
    suppressClickUntilRef.current = 0;
  }

  if (isMouse) {
    event.preventDefault();
  }

  const pointerId = event.pointerId;
  const startX = event.clientX;
  const startY = event.clientY;
  let lastX = startX;
  let lastY = startY;
  let lastCtrlKey = event.ctrlKey;
  let activated = false;
  let holdTimer: number | null = null;
  let rafId: number | null = null;
  let cleanedUp = false;

  const stopAutoScroll = () => {
    if (rafId !== null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (holdTimer !== null) {
      window.clearTimeout(holdTimer);
      holdTimer = null;
    }
    stopAutoScroll();
    if (touchDragActiveRef) {
      touchDragActiveRef.current = false;
    }
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    window.removeEventListener('pointerdown', onSecondaryPointerDown, true);
    window.removeEventListener('scroll', onWindowScroll, true);
    window.removeEventListener('contextmenu', onContextMenu, true);
    window.removeEventListener('keydown', onKeyChange);
    window.removeEventListener('keyup', onKeyChange);
    document.body.style.cursor = '';
    if (cleanupRef && cleanupRef.current === cleanup) {
      cleanupRef.current = null;
    }
  };

  const stepAutoScroll = () => {
    rafId = null;
    if (cleanedUp || !activated || !scrollContainer) return;
    const { dx, dy } = computeEdgeAutoScrollDelta({
      clientX: lastX,
      clientY: lastY,
      containerRect: scrollContainer.getBoundingClientRect(),
      leftInsetPx: scrollLeftInsetPx,
      topInsetPx: scrollTopInsetPx,
    });
    if (dx === 0 && dy === 0) return;

    const prevLeft = scrollContainer.scrollLeft;
    const prevTop = scrollContainer.scrollTop;
    if (dx !== 0) scrollContainer.scrollLeft += dx;
    if (dy !== 0) scrollContainer.scrollTop += dy;

    if (scrollContainer.scrollLeft !== prevLeft || scrollContainer.scrollTop !== prevTop) {
      onMove({
        clientX: lastX,
        clientY: lastY,
        ctrlKey: lastCtrlKey,
        isTouch: !isMouse,
      });
      rafId = window.requestAnimationFrame(stepAutoScroll);
    }
  };

  const ensureAutoScroll = () => {
    if (!activated || !scrollContainer || rafId !== null) return;
    const { dx, dy } = computeEdgeAutoScrollDelta({
      clientX: lastX,
      clientY: lastY,
      containerRect: scrollContainer.getBoundingClientRect(),
      leftInsetPx: scrollLeftInsetPx,
      topInsetPx: scrollTopInsetPx,
    });
    if (dx !== 0 || dy !== 0) {
      rafId = window.requestAnimationFrame(stepAutoScroll);
    }
  };

  const activateTouchDrag = () => {
    if (cleanedUp || activated) return;
    holdTimer = null;
    activated = true;
    if (touchDragActiveRef) {
      touchDragActiveRef.current = true;
    }
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(12);
      }
    } catch {
      // Ignore vibration permission errors on restricted contexts.
    }
    const pt: DragPoint = {
      clientX: lastX,
      clientY: lastY,
      ctrlKey: false,
      isTouch: true,
    };
    onStart?.(pt);
  };

  const onPointerMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    lastX = ev.clientX;
    lastY = ev.clientY;
    lastCtrlKey = ev.ctrlKey;

    if (!isMouse) {
      if (!activated) {
        if (Math.hypot(ev.clientX - startX, ev.clientY - startY) >= touchSlopPx) {
          // Finger moved before hold delay elapsed: yield cleanly to native scrolling.
          cleanup();
        }
        return;
      }
      onMove({
        clientX: ev.clientX,
        clientY: ev.clientY,
        ctrlKey: false,
        isTouch: true,
      });
      ensureAutoScroll();
      return;
    }

    if (!activated && Math.hypot(ev.clientX - startX, ev.clientY - startY) >= mouseDragThresholdPx) {
      activated = true;
      onStart?.({
        clientX: ev.clientX,
        clientY: ev.clientY,
        ctrlKey: ev.ctrlKey,
        isTouch: false,
      });
    }
    if (!activated) return;

    onMove({
      clientX: ev.clientX,
      clientY: ev.clientY,
      ctrlKey: ev.ctrlKey,
      isTouch: false,
    });
    ensureAutoScroll();
  };

  const onPointerUp = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const wasActivated = activated;
    cleanup();

    if (!isMouse && !wasActivated) {
      // Quick touch tap: allow normal click handler to run.
      return;
    }

    if (suppressClickUntilRef) {
      suppressClickUntilRef.current = Date.now() + (isMouse ? 120 : 450);
    }

    onEnd({
      clientX: ev.clientX,
      clientY: ev.clientY,
      ctrlKey: isMouse ? ev.ctrlKey : false,
      didDrag: wasActivated,
      isTouch: !isMouse,
    });
  };

  const onPointerCancel = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return;
    const wasActivated = activated;
    cleanup();
    if (wasActivated) {
      onCancel();
    }
  };

  const onSecondaryPointerDown = (ev: PointerEvent) => {
    if (ev.pointerId === pointerId) return;
    const wasActivated = activated;
    cleanup();
    if (wasActivated) {
      onCancel();
    }
  };

  const onWindowScroll = () => {
    if (!isMouse && !activated) {
      cleanup();
    }
  };

  const onContextMenu = (ev: Event) => {
    if (!isMouse && (activated || holdTimer !== null)) {
      ev.preventDefault();
    }
  };

  const onKeyChange = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') {
      const wasActivated = activated;
      cleanup();
      if (wasActivated || isMouse) {
        onCancel();
      }
      return;
    }
    if (ev.key === 'Control' && isMouse && activated) {
      lastCtrlKey = ev.ctrlKey;
      onModifierChange?.(ev.ctrlKey);
    }
  };

  if (cleanupRef) {
    cleanupRef.current = cleanup;
  }

  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  window.addEventListener('pointerdown', onSecondaryPointerDown, true);
  window.addEventListener('scroll', onWindowScroll, true);
  window.addEventListener('contextmenu', onContextMenu, true);
  window.addEventListener('keydown', onKeyChange);
  window.addEventListener('keyup', onKeyChange);

  if (!isMouse) {
    holdTimer = window.setTimeout(activateTouchDrag, touchHoldDelayMs);
  }

  return cleanup;
}
