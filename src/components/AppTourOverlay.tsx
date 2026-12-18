import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  autoUpdate,
  flip,
  offset,
  shift,
  useFloating,
  type Placement,
} from '@floating-ui/react';
import { ArrowLeft, ArrowRight, CheckCircle2, Compass, Hand, X } from 'lucide-react';

export interface TourStep {
  id: string;
  title: string;
  description: string;
  tryPrompt?: string;
  feedbackText?: string;
  subDialogHint?: string;
  tip?: string;
  targetSelectors: string[];
  /** Controls whether sidebar must be open on desktop/mobile for this step. */
  sidebarMode: 'open' | 'closed' | 'mobile-only-open';
  avoidTopSelector?: string;
  preferredPlacement?: Placement;
  blockTargetClick?: boolean;
  primaryButtonLabel?: string;
  onPrimaryAction?: () => void;
  actionLabel?: string;
  onAction?: () => void;
}

interface AppTourOverlayProps {
  open: boolean;
  steps: TourStep[];
  stepIndex: number;
  isBlankWorkspace: boolean;
  subDialogOpen: boolean;
  onStepChange: (nextIndex: number) => void;
  onClose: () => void;
  onComplete: () => void;
}

interface HighlightBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

function findVisibleTarget(selectors: readonly string[]): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  for (const selector of selectors) {
    const candidates = document.querySelectorAll<HTMLElement>(selector);
    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return el;
      }
    }
  }
  return null;
}

function isScrollableElement(el: HTMLElement): boolean {
  if (typeof window === 'undefined') return false;
  const style = window.getComputedStyle(el);
  return (
    style.overflowY === 'auto' ||
    style.overflowY === 'scroll' ||
    style.overflowX === 'auto' ||
    style.overflowX === 'scroll'
  );
}

function getScrollAncestorClipBounds(el: HTMLElement): {
  top: number;
  left: number;
  right: number;
  bottom: number;
} {
  let top = 0;
  let left = 0;
  let right = typeof window !== 'undefined' ? window.innerWidth : 1024;
  let bottom = typeof window !== 'undefined' ? window.innerHeight : 768;

  let cur = el.parentElement;
  while (cur && cur !== document.documentElement) {
    if (isScrollableElement(cur)) {
      const r = cur.getBoundingClientRect();
      top = Math.max(top, r.top);
      left = Math.max(left, r.left);
      right = Math.min(right, r.right);
      bottom = Math.min(bottom, r.bottom);
    }
    cur = cur.parentElement;
  }

  return { top, left, right, bottom };
}

export function AppTourOverlay({
  open,
  steps,
  stepIndex,
  isBlankWorkspace,
  subDialogOpen,
  onStepChange,
  onClose,
  onComplete,
}: AppTourOverlayProps) {
  const currentStep = steps[stepIndex];
  const [targetEl, setTargetEl] = useState<HTMLElement | null>(null);
  const [highlightBox, setHighlightBox] = useState<HighlightBox | null>(null);
  const [avoidTopOffset, setAvoidTopOffset] = useState<number | null>(null);
  const [isSelfScrollableTarget, setIsSelfScrollableTarget] = useState(false);
  const [subDialogRect, setSubDialogRect] = useState<HighlightBox | null>(null);
  const [subDialogGuideHidden, setSubDialogGuideHidden] = useState(false);
  const [viewport, setViewport] = useState<{ width: number; height: number }>(() =>
    typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1024, height: 768 }
  );

  const isMobileViewport = viewport.width < 768;

  useEffect(() => {
    const onResize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    setSubDialogGuideHidden(false);
  }, [subDialogOpen, stepIndex]);

  useEffect(() => {
    if (!open || !subDialogOpen || typeof document === 'undefined') {
      setSubDialogRect(null);
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const measure = (attempt = 0) => {
      if (cancelled) return;
      const matches = Array.from(
        document.querySelectorAll<HTMLElement>('[data-tour-subdialog="true"]')
      );
      const visibleMatches = matches.filter((node) => {
        const r = node.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      const el = visibleMatches[visibleMatches.length - 1] ?? matches[matches.length - 1];
      if (!el) {
        if (attempt < 8) {
          retryTimer = setTimeout(() => measure(attempt + 1), 40);
        } else {
          setSubDialogRect(null);
        }
        return;
      }

      const update = () => {
        if (cancelled) return;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        setSubDialogRect({
          top: r.top,
          left: r.left,
          width: r.width,
          height: r.height,
        });
      };

      rafId = requestAnimationFrame(update);
      settleTimer = setTimeout(update, 80);

      if (typeof ResizeObserver !== 'undefined' && !resizeObserver) {
        resizeObserver = new ResizeObserver(update);
        resizeObserver.observe(el);
      }
    };

    measure();
    const onWindowChange = () => measure(8);
    window.addEventListener('resize', onWindowChange);
    window.addEventListener('scroll', onWindowChange, true);

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (retryTimer !== null) clearTimeout(retryTimer);
      if (settleTimer !== null) clearTimeout(settleTimer);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', onWindowChange);
      window.removeEventListener('scroll', onWindowChange, true);
    };
  }, [open, subDialogOpen]);

  const targetSelectorKey = currentStep?.targetSelectors.join('|') ?? '';

  useEffect(() => {
    if (!open || !currentStep || subDialogOpen) {
      if (!open) {
        setTargetEl(null);
        setHighlightBox(null);
        setAvoidTopOffset(null);
      }
      return;
    }

    let cancelled = false;
    let rafId = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let resizeObserver: ResizeObserver | null = null;

    const locateAndMeasure = (attempt = 0, shouldScroll = true) => {
      if (cancelled) return;
      const found = findVisibleTarget(currentStep.targetSelectors);
      if (!found) {
        if (attempt < 8) {
          retryTimer = setTimeout(() => locateAndMeasure(attempt + 1, shouldScroll), 40);
        } else {
          setTargetEl(null);
          setHighlightBox(null);
        }
        return;
      }

      const selfScrollable = isScrollableElement(found);
      setIsSelfScrollableTarget(selfScrollable);
      if (shouldScroll) {
        if (selfScrollable) {
          found.scrollTop = 0;
        } else {
          found.scrollIntoView({
            block: 'center',
            inline: 'start',
            behavior: 'auto',
          });
        }
      }
      setTargetEl(found);

      const updateBox = () => {
        if (cancelled) return;
        const r = found.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) {
          setHighlightBox(null);
          return;
        }
        const clip = getScrollAncestorClipBounds(found);
        const pad = selfScrollable ? 0 : 6;
        const minLeft = Math.max(4, clip.left);
        const minTop = Math.max(4, clip.top);
        const maxRight = Math.min(window.innerWidth - 4, clip.right);
        const maxBottom = Math.min(window.innerHeight - 4, clip.bottom);
        const left = Math.max(minLeft, r.left - pad);
        const top = Math.max(minTop, r.top - pad);
        const right = Math.min(maxRight, r.right + pad);
        const bottom = Math.min(maxBottom, r.bottom + pad);
        if (right <= left + 12 || bottom <= top + 12) {
          setHighlightBox(null);
          return;
        }
        setHighlightBox({
          left,
          top,
          width: right - left,
          height: bottom - top,
        });
        const avoidEl = currentStep.avoidTopSelector
          ? findVisibleTarget([currentStep.avoidTopSelector])
          : null;
        setAvoidTopOffset(
          avoidEl ? Math.max(12, Math.round(avoidEl.getBoundingClientRect().bottom + 8)) : null
        );
      };

      rafId = requestAnimationFrame(updateBox);
      if (shouldScroll) {
        settleTimer = setTimeout(() => {
          if (!cancelled) updateBox();
        }, 120);
      }

      if (typeof ResizeObserver !== 'undefined' && !resizeObserver) {
        resizeObserver = new ResizeObserver(() => {
          if (!cancelled) updateBox();
        });
        resizeObserver.observe(found);
      }
    };

    locateAndMeasure(0, true);

    const onReposition = () => locateAndMeasure(8, false);
    window.addEventListener('resize', onReposition);
    window.addEventListener('scroll', onReposition, true);

    return () => {
      cancelled = true;
      if (rafId) cancelAnimationFrame(rafId);
      if (retryTimer !== null) clearTimeout(retryTimer);
      if (settleTimer !== null) clearTimeout(settleTimer);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', onReposition);
      window.removeEventListener('scroll', onReposition, true);
    };
  }, [open, subDialogOpen, stepIndex, targetSelectorKey, currentStep]);

  useEffect(() => {
    if (!open || subDialogOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowRight' && stepIndex < steps.length - 1) {
        e.preventDefault();
        onStepChange(stepIndex + 1);
      } else if (e.key === 'ArrowLeft' && stepIndex > 0) {
        e.preventDefault();
        onStepChange(stepIndex - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, subDialogOpen, stepIndex, steps.length, onStepChange, onClose]);

  // Prevent swiping/scrolling inside non-scrollable spotlight targets (like Settings & Slots or Subjects)
  // from scrolling the underlying sidebar/page out from under the spotlight.
  useEffect(() => {
    if (!open || subDialogOpen || !targetEl || isSelfScrollableTarget) return;
    if (currentStep?.id === 'gestures') return;
    if (currentStep?.id === 'month' && targetEl.matches('[data-tour="month-view"]')) {
      return;
    }

    let touchStartX = 0;
    let touchStartY = 0;
    const isTimelineStep = currentStep?.id === 'timeline';

    const isInsideTourCard = (target: EventTarget | null) =>
      target instanceof Element && Boolean(target.closest('[data-tour-card="true"]'));

    const onWheel = (e: WheelEvent) => {
      if (isInsideTourCard(e.target)) return;
      if (isTimelineStep && Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      e.preventDefault();
    };

    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!t) return;
      touchStartX = t.clientX;
      touchStartY = t.clientY;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (isInsideTourCard(e.target)) return;
      const t = e.touches[0];
      if (isTimelineStep && t) {
        const dx = Math.abs(t.clientX - touchStartX);
        const dy = Math.abs(t.clientY - touchStartY);
        if (dx > dy) return;
      }
      e.preventDefault();
    };

    window.addEventListener('wheel', onWheel, { passive: false, capture: true });
    window.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    window.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });

    return () => {
      window.removeEventListener('wheel', onWheel, true);
      window.removeEventListener('touchstart', onTouchStart, true);
      window.removeEventListener('touchmove', onTouchMove, true);
    };
  }, [open, subDialogOpen, targetEl, isSelfScrollableTarget, currentStep?.id]);

  const virtualReference = useMemo(() => {
    if (!highlightBox) return null;
    const { left, top, width, height } = highlightBox;
    return {
      getBoundingClientRect: () => ({
        x: left,
        y: top,
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
      }),
    };
  }, [highlightBox]);

  const hasTargetNow = Boolean(targetEl && highlightBox);
  const isLargeTarget = Boolean(
    hasTargetNow &&
      highlightBox &&
      highlightBox.height > viewport.height * 0.58 &&
      highlightBox.width > viewport.width * 0.5
  );

  const placement = currentStep?.preferredPlacement ?? 'bottom';
  const useDesktopFloating =
    open &&
    !subDialogOpen &&
    !isMobileViewport &&
    !isLargeTarget &&
    Boolean(virtualReference);
  const { refs, floatingStyles, isPositioned } = useFloating({
    open: useDesktopFloating,
    strategy: 'fixed',
    placement,
    middleware: [
      offset(14),
      flip({ padding: 12 }),
      shift({ padding: 12, crossAxis: true }),
    ],
    whileElementsMounted: autoUpdate,
  });

  useLayoutEffect(() => {
    refs.setPositionReference(virtualReference);
  }, [refs, virtualReference]);

  const isFirst = stepIndex === 0;
  const isLast = stepIndex === steps.length - 1;
  const progressPct = useMemo(
    () => (steps.length > 0 ? ((stepIndex + 1) / steps.length) * 100 : 100),
    [stepIndex, steps.length]
  );

  if (!open || !currentStep) return null;

  // When a sub-dialog (e.g. SessionPopover or ManageModal) is open during the tour,
  // remove the spotlight dimming strips and position the compact guide bar away from the dialog's Save/Cancel controls.
  if (subDialogOpen) {
    if (subDialogGuideHidden) return null;

    let dockClass =
      'fixed top-2 left-1/2 -translate-x-1/2 w-[min(94vw,540px)] flex items-center justify-between gap-2.5 px-3.5 py-2';
    let sideStyle: { maxWidth?: string } | undefined;

    if (subDialogRect) {
      const spaceAbove = subDialogRect.top;
      const spaceBelow = viewport.height - (subDialogRect.top + subDialogRect.height);
      const spaceLeft = subDialogRect.left;
      const spaceRight = viewport.width - (subDialogRect.left + subDialogRect.width);

      if (isMobileViewport) {
        if (spaceBelow >= 68 && spaceAbove < 68) {
          dockClass =
            'fixed bottom-2 inset-x-2 flex items-center justify-between gap-2 px-3 py-2';
        } else {
          dockClass =
            'fixed top-2 inset-x-2 flex items-center justify-between gap-2 px-3 py-2';
        }
      } else if (spaceAbove >= 68) {
        dockClass =
          'fixed top-2.5 left-1/2 -translate-x-1/2 w-[min(92vw,540px)] flex items-center justify-between gap-3 px-4 py-2.5';
      } else if (spaceBelow >= 68) {
        dockClass =
          'fixed bottom-2.5 left-1/2 -translate-x-1/2 w-[min(92vw,540px)] flex items-center justify-between gap-3 px-4 py-2.5';
      } else if (spaceRight >= 250) {
        dockClass = 'fixed bottom-4 right-4 p-3.5 space-y-2';
        sideStyle = { maxWidth: `${Math.min(340, Math.floor(spaceRight - 24))}px` };
      } else if (spaceLeft >= 250) {
        dockClass = 'fixed bottom-4 left-4 p-3.5 space-y-2';
        sideStyle = { maxWidth: `${Math.min(340, Math.floor(spaceLeft - 24))}px` };
      } else {
        dockClass =
          'fixed top-2 left-1/2 -translate-x-1/2 w-[min(94vw,520px)] flex items-center justify-between gap-2.5 px-3.5 py-2';
      }
    } else if (isMobileViewport) {
      dockClass =
        'fixed top-2 inset-x-2 flex items-center justify-between gap-2 px-3 py-2';
    }

    return (
      <div
        role="region"
        aria-label="Interactive tour guide"
        style={sideStyle}
        className={`${dockClass} z-[65] pointer-events-auto rounded-2xl bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.08] dark:ring-white/15`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-gcal-blue">
            <Compass className="w-3 h-3 shrink-0" />
            <span>
              Step {stepIndex + 1}/{steps.length} · Interactive demo
            </span>
          </div>
          <p className="text-[12px] text-gcal-textMuted leading-snug mt-0.5">
            {currentStep.subDialogHint ?? currentStep.description}
          </p>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {!isLast ? (
            <button
              type="button"
              onClick={() => onStepChange(stepIndex + 1)}
              className="h-8 px-3 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium inline-flex items-center gap-1 transition-colors"
            >
              <span>Next step</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onComplete}
              className="h-8 px-3 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium inline-flex items-center gap-1 transition-colors"
            >
              <span>{isBlankWorkspace ? 'Finish tour' : 'Done'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setSubDialogGuideHidden(true)}
            aria-label="Hide tour hint"
            title="Hide hint while editing"
            className="w-7 h-7 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  const hasTarget = Boolean(targetEl && highlightBox);
  let mobileDockPosition: 'top' | 'bottom' | 'center' = 'center';
  let mobileTopPx: number | null = null;
  let mobileMaxHeightPx: number | null = null;

  if (hasTarget && highlightBox) {
    if (isLargeTarget) {
      mobileDockPosition = 'bottom';
    } else if (avoidTopOffset !== null) {
      const spaceAbove = highlightBox.top - avoidTopOffset - 8;
      const spaceBelow = viewport.height - (highlightBox.top + highlightBox.height) - 16;
      if (spaceAbove >= 220 && spaceAbove >= spaceBelow) {
        mobileDockPosition = 'top';
        mobileTopPx = avoidTopOffset;
        mobileMaxHeightPx = Math.max(160, spaceAbove);
      } else if (spaceBelow >= 170) {
        mobileDockPosition = 'bottom';
        mobileMaxHeightPx = Math.max(160, spaceBelow);
      } else if (spaceAbove >= spaceBelow) {
        mobileDockPosition = 'top';
        mobileTopPx = avoidTopOffset;
        mobileMaxHeightPx = Math.max(150, spaceAbove);
      } else {
        mobileDockPosition = 'bottom';
        mobileMaxHeightPx = Math.max(150, spaceBelow);
      }
    } else {
      mobileDockPosition =
        highlightBox.top + highlightBox.height / 2 < viewport.height * 0.48
          ? 'bottom'
          : 'top';
    }
  }

  const handlePrimaryClick = () => {
    if (currentStep.onPrimaryAction) {
      currentStep.onPrimaryAction();
      return;
    }
    if (!isLast) {
      onStepChange(stepIndex + 1);
    } else {
      onComplete();
    }
  };

  const primaryLabel =
    currentStep.primaryButtonLabel ??
    (!isLast ? 'Next' : isBlankWorkspace ? 'Finish tour' : 'Done');

  return (
    <div className="fixed inset-0 z-[60] pointer-events-none" aria-live="polite">
      {/* 4-panel click-through spotlight mask: blocks outside, passes clicks/taps inside highlightBox */}
      {hasTarget && highlightBox ? (
        <>
          <div
            aria-hidden="true"
            className="fixed left-0 right-0 top-0 bg-slate-950/50 dark:bg-black/60 pointer-events-auto transition-all duration-150"
            style={{ height: `${highlightBox.top}px` }}
          />
          <div
            aria-hidden="true"
            className="fixed left-0 right-0 bottom-0 bg-slate-950/50 dark:bg-black/60 pointer-events-auto transition-all duration-150"
            style={{ top: `${highlightBox.top + highlightBox.height}px` }}
          />
          <div
            aria-hidden="true"
            className="fixed left-0 bg-slate-950/50 dark:bg-black/60 pointer-events-auto transition-all duration-150"
            style={{
              top: `${highlightBox.top}px`,
              height: `${highlightBox.height}px`,
              width: `${highlightBox.left}px`,
            }}
          />
          <div
            aria-hidden="true"
            className="fixed right-0 bg-slate-950/50 dark:bg-black/60 pointer-events-auto transition-all duration-150"
            style={{
              top: `${highlightBox.top}px`,
              height: `${highlightBox.height}px`,
              left: `${highlightBox.left + highlightBox.width}px`,
            }}
          />

          {/* Optional click-blocker over spotlight-only targets so informational steps don't open live modals */}
          {currentStep.blockTargetClick && (
            <div
              aria-hidden="true"
              className="fixed rounded-2xl pointer-events-auto cursor-default"
              style={{
                top: `${highlightBox.top}px`,
                left: `${highlightBox.left}px`,
                width: `${highlightBox.width}px`,
                height: `${highlightBox.height}px`,
              }}
            />
          )}

          {/* Glowing spotlight outline (click-through) */}
          <div
            aria-hidden="true"
            className="fixed rounded-2xl pointer-events-none ring-2 ring-gcal-blueBright shadow-[0_0_0_1px_rgba(255,255,255,0.22)] transition-all duration-150"
            style={{
              top: `${highlightBox.top}px`,
              left: `${highlightBox.left}px`,
              width: `${highlightBox.width}px`,
              height: `${highlightBox.height}px`,
            }}
          />
        </>
      ) : (
        <div
          aria-hidden="true"
          className="fixed inset-0 bg-slate-950/50 dark:bg-black/60 pointer-events-auto"
        />
      )}

      {/* Floating Tour Card (Desktop: @floating-ui next to target or corner-docked for large panels; Mobile: top/bottom docked) */}
      <div
        ref={!isMobileViewport && !isLargeTarget && hasTarget ? refs.setFloating : undefined}
        data-tour-card="true"
        role="dialog"
        aria-modal="false"
        aria-labelledby="app-tour-step-title"
        style={
          isMobileViewport
            ? {
                ...(mobileDockPosition === 'top' && mobileTopPx !== null
                  ? { top: `${mobileTopPx}px` }
                  : {}),
                ...(mobileMaxHeightPx !== null
                  ? { maxHeight: `${mobileMaxHeightPx}px` }
                  : {}),
              }
            : !isMobileViewport && !isLargeTarget && hasTarget
              ? {
                  ...floatingStyles,
                  visibility: isPositioned ? 'visible' : 'hidden',
                }
              : undefined
        }
        className={
          isMobileViewport
            ? `fixed inset-x-3 z-[62] pointer-events-auto max-h-[44vh] overflow-y-auto gcal-scroll rounded-[22px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.08] dark:ring-white/15 p-3.5 space-y-2.5 ${
                mobileDockPosition === 'top'
                  ? mobileTopPx !== null
                    ? ''
                    : 'top-[max(0.75rem,env(safe-area-inset-top))]'
                  : mobileDockPosition === 'bottom'
                    ? 'bottom-[max(0.75rem,env(safe-area-inset-bottom))]'
                    : 'top-1/2 -translate-y-1/2'
              }`
            : isLargeTarget
              ? 'fixed bottom-5 right-5 z-[62] pointer-events-auto w-[min(92vw,375px)] rounded-[24px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.08] dark:ring-white/15 p-4 sm:p-5 space-y-3'
              : hasTarget
                ? 'z-[62] pointer-events-auto w-[min(92vw,375px)] rounded-[24px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.08] dark:ring-white/15 p-4 sm:p-5 space-y-3'
                : 'fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-[62] pointer-events-auto w-[min(92vw,385px)] rounded-[24px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.08] dark:ring-white/15 p-5 space-y-3.5'
        }
      >
        {/* Top bar: progress badge + demo preview tag + close */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-gcal-blue">
              <Compass className="w-3.5 h-3.5" />
              <span>
                Step {stepIndex + 1} of {steps.length}
              </span>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-gcal-blueTint/70 text-gcal-blue text-[10px] font-medium">
              Demo preview
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close tour"
            title="Exit tour (Esc)"
            className="w-7 h-7 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Thin progress track */}
        <div className="h-1 rounded-full bg-gcal-surfaceAlt overflow-hidden">
          <div
            className="h-full rounded-full bg-gcal-blue transition-all duration-200"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Content */}
        <div className="space-y-1.5">
          <h3
            id="app-tour-step-title"
            className="text-[15px] sm:text-[16px] font-medium text-gcal-text leading-snug"
          >
            {currentStep.title}
          </h3>
          <p className="text-[12.5px] sm:text-[13px] text-gcal-textMuted leading-relaxed">
            {currentStep.feedbackText ?? currentStep.description}
          </p>

          {currentStep.feedbackText ? (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-gcal-greenBg text-gcal-green text-[11.5px] font-medium">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Live demo updated! Try more or move to the next step.</span>
            </div>
          ) : (
            currentStep.tryPrompt && (
              <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-gcal-blueTint/55 text-gcal-blue text-[11.5px] font-medium">
                <Hand className="w-3.5 h-3.5 shrink-0" />
                <span>{currentStep.tryPrompt}</span>
              </div>
            )
          )}

          {currentStep.tip && (
            <p className="hidden sm:block text-[11px] text-gcal-textSubtle bg-gcal-shell/80 border border-gcal-borderLight rounded-xl px-2.5 py-1.5">
              {currentStep.tip}
            </p>
          )}
        </div>

        {currentStep.actionLabel && currentStep.onAction && (
          <div>
            <button
              type="button"
              onClick={currentStep.onAction}
              className="h-7 sm:h-8 px-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-blue transition-colors"
            >
              {currentStep.actionLabel}
            </button>
          </div>
        )}

        {/* Navigation Footer */}
        <div className="flex items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-2.5 rounded-full text-[12px] font-medium text-gcal-textSubtle hover:text-gcal-text hover:bg-gcal-hover transition-colors"
          >
            {isLast && !currentStep.onPrimaryAction ? 'Close' : 'Skip tour'}
          </button>

          <div className="flex items-center gap-1.5">
            {!isFirst && (
              <button
                type="button"
                onClick={() => onStepChange(stepIndex - 1)}
                className="h-8 px-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-text inline-flex items-center gap-1 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}

            <button
              type="button"
              onClick={handlePrimaryClick}
              className="h-8 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium inline-flex items-center gap-1 transition-colors"
            >
              <span>{primaryLabel}</span>
              {(!isLast || isBlankWorkspace || Boolean(currentStep.onPrimaryAction)) && (
                <ArrowRight className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
