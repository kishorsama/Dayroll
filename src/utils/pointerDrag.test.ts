import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachTouchScrollLock,
  computeEdgeAutoScrollDelta,
  consumeSuppressedClick,
  startPointerDrag,
} from './pointerDrag';

type ListenerEntry = {
  fn: EventListenerOrEventListenerObject;
  capture: boolean;
};

function installMockWindow() {
  const listeners = new Map<string, ListenerEntry[]>();
  const mockWindow = {
    addEventListener: (
      type: string,
      fn: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions
    ) => {
      const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
      const list = listeners.get(type) ?? [];
      list.push({ fn, capture });
      listeners.set(type, list);
    },
    removeEventListener: (
      type: string,
      fn: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions
    ) => {
      const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
      const list = listeners.get(type) ?? [];
      listeners.set(
        type,
        list.filter((entry) => entry.fn !== fn || entry.capture !== capture)
      );
    },
    dispatch: (type: string, ev: Record<string, unknown>) => {
      const list = [...(listeners.get(type) ?? [])];
      for (const entry of list) {
        if (typeof entry.fn === 'function') {
          entry.fn(ev as unknown as Event);
        }
      }
    },
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    requestAnimationFrame: vi.fn(() => 1),
    cancelAnimationFrame: vi.fn(),
  };

  vi.stubGlobal('window', mockWindow);
  vi.stubGlobal('document', { body: { style: { cursor: '' } } });
  return mockWindow;
}

describe('pointerDrag utilities', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('computes edge auto-scroll deltas respecting sticky insets', () => {
    const rect = { left: 0, top: 0, right: 400, bottom: 600, width: 400, height: 600 };

    // Inside central area (with 72px left sticky inset) -> no scroll
    expect(
      computeEdgeAutoScrollDelta({
        clientX: 200,
        clientY: 300,
        containerRect: rect,
        leftInsetPx: 72,
        topInsetPx: 36,
      })
    ).toEqual({ dx: 0, dy: 0 });

    // Near left edge of canvas (right beside 72px sticky date column)
    const leftEdge = computeEdgeAutoScrollDelta({
      clientX: 80,
      clientY: 300,
      containerRect: rect,
      leftInsetPx: 72,
      topInsetPx: 36,
    });
    expect(leftEdge.dx).toBeLessThan(0);
    expect(leftEdge.dy).toBe(0);

    // Near right & bottom edges
    const bottomRight = computeEdgeAutoScrollDelta({
      clientX: 390,
      clientY: 590,
      containerRect: rect,
      leftInsetPx: 72,
      topInsetPx: 36,
    });
    expect(bottomRight.dx).toBeGreaterThan(0);
    expect(bottomRight.dy).toBeGreaterThan(0);
  });

  it('consumes suppressed click window once and expires automatically', () => {
    const ref = { current: Date.now() + 300 };
    expect(consumeSuppressedClick(ref)).toBe(true);
    expect(consumeSuppressedClick(ref)).toBe(false);

    ref.current = Date.now() + 300;
    vi.advanceTimersByTime(350);
    expect(consumeSuppressedClick(ref)).toBe(false);
  });

  it('handles mouse click vs drag and Escape cancellation', () => {
    const mockWin = installMockWindow();
    const suppressRef = { current: 0 };
    const cleanupRef = { current: null as (() => void) | null };

    const onStart = vi.fn();
    const onMove = vi.fn();
    const onEnd = vi.fn();
    const onCancel = vi.fn();
    const onModifierChange = vi.fn();

    // Non-primary mouse button is ignored
    expect(
      startPointerDrag({
        event: {
          pointerType: 'mouse',
          button: 2,
          isPrimary: true,
          pointerId: 1,
          clientX: 100,
          clientY: 100,
          ctrlKey: false,
          preventDefault: vi.fn(),
        },
        onStart,
        onMove,
        onEnd,
        onCancel,
      })
    ).toBeNull();

    // Mouse click without movement >= 5px -> didDrag: false
    startPointerDrag({
      event: {
        pointerType: 'mouse',
        button: 0,
        isPrimary: true,
        pointerId: 1,
        clientX: 100,
        clientY: 100,
        ctrlKey: false,
        preventDefault: vi.fn(),
      },
      suppressClickUntilRef: suppressRef,
      cleanupRef,
      onStart,
      onMove,
      onEnd,
      onCancel,
      onModifierChange,
    });

    mockWin.dispatch('keydown', { key: 'Control', ctrlKey: true });
    expect(onModifierChange).not.toHaveBeenCalled(); // not dragging yet

    mockWin.dispatch('pointerup', {
      pointerId: 1,
      clientX: 102,
      clientY: 101,
      ctrlKey: false,
    });
    expect(onStart).not.toHaveBeenCalled();
    expect(onEnd).toHaveBeenCalledWith(expect.objectContaining({ didDrag: false, isTouch: false }));
    expect(consumeSuppressedClick(suppressRef)).toBe(true);

    // Mouse drag >= 5px and Escape cancel
    onEnd.mockClear();
    startPointerDrag({
      event: {
        pointerType: 'mouse',
        button: 0,
        isPrimary: true,
        pointerId: 2,
        clientX: 100,
        clientY: 100,
        ctrlKey: false,
        preventDefault: vi.fn(),
      },
      cleanupRef,
      onStart,
      onMove,
      onEnd,
      onCancel,
      onModifierChange,
    });

    mockWin.dispatch('pointermove', { pointerId: 2, clientX: 120, clientY: 100, ctrlKey: false });
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledTimes(1);

    mockWin.dispatch('keydown', { key: 'Control', ctrlKey: true });
    expect(onModifierChange).toHaveBeenCalledWith(true);

    mockWin.dispatch('keydown', { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('distinguishes touch tap, touch scroll swipe, and long-press touch drag', () => {
    const mockWin = installMockWindow();
    const touchDragActiveRef = { current: false };
    const suppressRef = { current: 0 };
    const cleanupRef = { current: null as (() => void) | null };

    const onStart = vi.fn();
    const onMove = vi.fn();
    const onEnd = vi.fn();
    const onCancel = vi.fn();

    // 1. Quick touch tap (< 200ms) leaves click unsuppressed and skips drag callbacks
    const preventDown = vi.fn();
    startPointerDrag({
      event: {
        pointerType: 'touch',
        button: 0,
        isPrimary: true,
        pointerId: 10,
        clientX: 100,
        clientY: 100,
        ctrlKey: false,
        preventDefault: preventDown,
      },
      touchDragActiveRef,
      suppressClickUntilRef: suppressRef,
      cleanupRef,
      onStart,
      onMove,
      onEnd,
      onCancel,
    });
    expect(preventDown).not.toHaveBeenCalled();

    vi.advanceTimersByTime(80);
    mockWin.dispatch('pointerup', { pointerId: 10, clientX: 101, clientY: 101 });
    expect(onStart).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
    expect(touchDragActiveRef.current).toBe(false);
    expect(consumeSuppressedClick(suppressRef)).toBe(false);

    // 2. Quick swipe before 200ms (>= 6px slop) yields to native scroll
    startPointerDrag({
      event: {
        pointerType: 'touch',
        button: 0,
        isPrimary: true,
        pointerId: 11,
        clientX: 100,
        clientY: 100,
        ctrlKey: false,
        preventDefault: vi.fn(),
      },
      touchDragActiveRef,
      suppressClickUntilRef: suppressRef,
      cleanupRef,
      onStart,
      onMove,
      onEnd,
      onCancel,
    });

    vi.advanceTimersByTime(50);
    mockWin.dispatch('pointermove', { pointerId: 11, clientX: 118, clientY: 100 });
    vi.advanceTimersByTime(300);
    expect(onStart).not.toHaveBeenCalled();
    expect(touchDragActiveRef.current).toBe(false);

    // 3. Long-press (>= 200ms within slop) activates touch drag, locks scroll, and completes on pointerup
    startPointerDrag({
      event: {
        pointerType: 'touch',
        button: 0,
        isPrimary: true,
        pointerId: 12,
        clientX: 100,
        clientY: 100,
        ctrlKey: false,
        preventDefault: vi.fn(),
      },
      touchDragActiveRef,
      suppressClickUntilRef: suppressRef,
      cleanupRef,
      onStart,
      onMove,
      onEnd,
      onCancel,
    });

    vi.advanceTimersByTime(200);
    expect(onStart).toHaveBeenCalledTimes(1);
    expect(touchDragActiveRef.current).toBe(true);

    // Context menu during active touch drag is suppressed
    const preventContext = vi.fn();
    mockWin.dispatch('contextmenu', { preventDefault: preventContext });
    expect(preventContext).toHaveBeenCalledTimes(1);

    mockWin.dispatch('pointermove', { pointerId: 12, clientX: 180, clientY: 120 });
    expect(onMove).toHaveBeenCalledWith({
      clientX: 180,
      clientY: 120,
      ctrlKey: false,
      isTouch: true,
    });

    mockWin.dispatch('pointerup', { pointerId: 12, clientX: 180, clientY: 120 });
    expect(touchDragActiveRef.current).toBe(false);
    expect(onEnd).toHaveBeenCalledWith({
      clientX: 180,
      clientY: 120,
      ctrlKey: false,
      didDrag: true,
      isTouch: true,
    });
    expect(consumeSuppressedClick(suppressRef)).toBe(true);
  });

  it('touch scroll lock only calls preventDefault while touch drag is active', () => {
    let registered: ((ev: TouchEvent) => void) | null = null;
    const fakeEl = {
      addEventListener: (_type: string, fn: (ev: TouchEvent) => void) => {
        registered = fn;
      },
      removeEventListener: vi.fn(),
    } as unknown as HTMLElement;

    const activeRef = { current: false };
    const detach = attachTouchScrollLock(fakeEl, activeRef);

    const preventIdle = vi.fn();
    registered!({ preventDefault: preventIdle } as unknown as TouchEvent);
    expect(preventIdle).not.toHaveBeenCalled();

    activeRef.current = true;
    const preventActive = vi.fn();
    registered!({ preventDefault: preventActive } as unknown as TouchEvent);
    expect(preventActive).toHaveBeenCalledTimes(1);

    detach();
    expect(fakeEl.removeEventListener).toHaveBeenCalled();
  });
});

