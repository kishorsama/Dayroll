import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Info,
  Layers,
  Plus,
  RefreshCw,
  Repeat,
  X,
} from 'lucide-react';
import { usePeriodTransition } from '../hooks/usePeriodTransition';
import type {
  RoomSuggestion,
  Semester,
  Session,
  SlotType,
  Status,
  StatusCategory,
  Subject,
  SuggestionStack,
} from '../types';
import {
  formatPoints,
  isDateInSemester,
  isSessionExcludedBySubject,
} from '../utils/attendance';
import {
  DEFAULT_SUBJECT_COLOR,
  getPillContainerStyle,
  getStatusBadgeStyle,
} from '../utils/colors';
import {
  computeDragRange,
  computeMovedSessionTimes,
  computeResizedSessionTimes,
  findMatchingSlotType,
  formatDurationCompact,
  formatLocalDate,
  formatWeekdayShort,
  getISOWeekNumber,
  minutesToTime,
  packTimeIntervals,
  parseTimeToMinutes,
  snapMinutes,
} from '../utils/time';
import {
  attachTouchScrollLock,
  consumeSuppressedClick,
  startPointerDrag,
} from '../utils/pointerDrag';
import { usePeriodSwipe } from '../utils/periodSwipe';
import { useTheme } from '../utils/theme';

export interface TimelineDraftSelection {
  date: string;
  start_time: string;
  end_time: string;
  subjectName?: string;
  subjectColor?: string;
  statusLabel?: string;
  statusColor?: string;
  statusCategory?: StatusCategory;
}

function PillBody({
  subjectName,
  statusLabel,
  statusColor,
  statusCategory = 'ATTENDED',
  subtitle,
  sourceLabel,
  sourceCompactLabel,
  compact,
  isRecurring,
  isDark = false,
}: {
  subjectName: string;
  statusLabel?: string;
  statusColor: string;
  statusCategory?: StatusCategory;
  subtitle: string;
  sourceLabel?: string;
  sourceCompactLabel?: string;
  compact?: boolean;
  isRecurring?: boolean;
  isDark?: boolean;
}) {
  const isNotAttended = statusCategory === 'HELD_NOT_ATTENDED';
  const isExcluded = statusCategory === 'EXCLUDED';
  const badgeStyle = getStatusBadgeStyle(statusColor, statusCategory, isDark);

  return (
    <>
      <span
        className={`absolute inset-y-0 left-0 pointer-events-none ${
          isNotAttended ? 'w-[6px]' : 'w-[5px]'
        }`}
        style={{ backgroundColor: statusColor }}
      />
      <div className="flex items-center gap-1 min-w-0">
        <span
          className={`text-[12px] font-medium leading-tight truncate min-w-[26px] ${
            isExcluded ? 'text-gcal-textMuted' : 'text-gcal-text'
          }`}
        >
          {subjectName}
        </span>
        {statusLabel && (
          <span
            className="text-[10px] font-semibold px-1 py-[1px] rounded shrink-[2] min-w-0 max-w-[56%] truncate leading-tight"
            style={badgeStyle}
          >
            {statusLabel}
          </span>
        )}
        {compact && sourceCompactLabel && (
          <span className="text-[9px] font-medium text-gcal-textSubtle truncate shrink-[3] min-w-0 leading-tight">
            {sourceCompactLabel}
          </span>
        )}
      </div>
      {!compact && (
        <div className="flex items-center gap-1 text-[10px] text-gcal-textMuted leading-tight mt-0.5 tabular-nums min-w-0">
          <span className="truncate">{subtitle}</span>
          {isRecurring && (
            <Repeat
              className="w-2.5 h-2.5 shrink-0 text-gcal-textSubtle"
              aria-label="Repeating session"
            />
          )}
        </div>
      )}
      {!compact && sourceLabel && (
        <div className="text-[10px] text-gcal-textSubtle leading-tight truncate mt-0.5">
          {sourceLabel}
        </div>
      )}
    </>
  );
}

export interface TimelineCreateRequest {
  date: string;
  start_time: string;
  end_time: string;
  slot_type_id?: string | null;
  anchorRect: { left: number; top: number; width: number; height: number };
}

export interface TimelineEditRequest {
  session: Session;
  anchorRect: { left: number; top: number; width: number; height: number };
}

export interface TimelineSessionUpdateRequest {
  session: Session;
  date: string;
  start_time: string;
  end_time: string;
  mode: 'move' | 'resize' | 'duplicate';
}

export interface TimelineSuggestionInspectRequest {
  stack?: SuggestionStack;
  updateSuggestion?: RoomSuggestion;
  initialIndex?: number;
  anchorRect: { left: number; top: number; width: number; height: number };
}

interface HorizontalTimelineProps {
  weekDates: Date[];
  todayStr: string;
  timelineStartHour: number;
  timelineEndHour: number;
  sessionsByDate: Map<string, Session[]>;
  suggestionStacksByDate?: Map<string, SuggestionStack[]>;
  updateSuggestionsByDate?: Map<string, RoomSuggestion[]>;
  subjectMap: Map<string, Subject>;
  statusMap: Map<string, Status>;
  slotTypes: SlotType[];
  activeSemester?: Semester | null;
  draftSelection?: TimelineDraftSelection | null;
  editingSessionId?: string | null;
  onRequestCreate: (req: TimelineCreateRequest) => void;
  onRequestEdit: (req: TimelineEditRequest) => void;
  onUpdateSessionTime: (req: TimelineSessionUpdateRequest) => void | Promise<void>;
  onInspectSuggestion?: (req: TimelineSuggestionInspectRequest) => void;
  onAcceptSuggestion?: (suggestion: RoomSuggestion) => void | Promise<void>;
  onRejectSuggestion?: (suggestion: RoomSuggestion) => void | Promise<void>;
  onApplySuggestionUpdate?: (suggestion: RoomSuggestion) => void | Promise<void>;
  onDismissSuggestionUpdate?: (suggestion: RoomSuggestion) => void | Promise<void>;
  onDragStartDismiss?: () => void;
  onPrevPeriod?: () => void;
  onNextPeriod?: () => void;
}

export function HorizontalTimeline({
  weekDates,
  todayStr,
  timelineStartHour,
  timelineEndHour,
  sessionsByDate,
  suggestionStacksByDate,
  updateSuggestionsByDate,
  subjectMap,
  statusMap,
  slotTypes,
  activeSemester,
  draftSelection,
  editingSessionId,
  onRequestCreate,
  onRequestEdit,
  onUpdateSessionTime,
  onInspectSuggestion,
  onAcceptSuggestion,
  onRejectSuggestion,
  onApplySuggestionUpdate,
  onDismissSuggestionUpdate,
  onDragStartDismiss,
  onPrevPeriod,
  onNextPeriod,
}: HorizontalTimelineProps) {
  const weekKey = weekDates[0] ? formatLocalDate(weekDates[0]) : '';
  const weekTransition = usePeriodTransition(weekKey);
  const weekNumSource = weekDates[3] ?? weekDates[0];
  const weekNum = weekNumSource ? getISOWeekNumber(weekNumSource) : 0;
  const dateRailSwipeHandlers = usePeriodSwipe({
    onPrevPeriod,
    onNextPeriod,
    ignoreSelector: 'button',
  });
  const { isDark } = useTheme();
  const [now, setNow] = useState(() => new Date());
  const [stackIndexById, setStackIndexById] = useState<Record<string, number>>({});
  const [dragPreview, setDragPreview] = useState<{
    dateStr: string;
    startMin: number;
    endMin: number;
  } | null>(null);
  const [sessionDragPreview, setSessionDragPreview] = useState<{
    sessionId: string;
    dateStr: string;
    startMin: number;
    endMin: number;
    isDuplicate: boolean;
    subjectName: string;
    subjectColor: string;
    statusLabel: string;
    statusColor: string;
    statusCategory: StatusCategory;
  } | null>(null);
  const [touchHud, setTouchHud] = useState<{
    clientX: number;
    clientY: number;
    label: string;
  } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const touchDragActiveRef = useRef(false);
  const suppressClickUntilRef = useRef(0);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    const detachTouchLock = attachTouchScrollLock(rootRef.current, touchDragActiveRef);
    return () => {
      window.clearInterval(timer);
      detachTouchLock();
      cleanupDragRef.current?.();
    };
  }, []);

  // Automatically widen visible window if any session, suggestion, or slotType in the current week extends outside settings
  const { startHour, endHour } = useMemo(() => {
    let minH = timelineStartHour;
    let maxH = timelineEndHour;

    for (const d of weekDates) {
      const dateStr = formatLocalDate(d);
      const list = sessionsByDate.get(dateStr) ?? [];
      for (const s of list) {
        const sH = Math.floor(parseTimeToMinutes(s.start_time) / 60);
        const eH = Math.ceil(parseTimeToMinutes(s.end_time) / 60);
        if (sH < minH) minH = sH;
        if (eH > maxH) maxH = eH;
      }
      const stacks = suggestionStacksByDate?.get(dateStr) ?? [];
      for (const st of stacks) {
        const sH = Math.floor(st.startMinutes / 60);
        const eH = Math.ceil(st.endMinutes / 60);
        if (sH < minH) minH = sH;
        if (eH > maxH) maxH = eH;
      }
      const updates = updateSuggestionsByDate?.get(dateStr) ?? [];
      for (const u of updates) {
        const sH = Math.floor(parseTimeToMinutes(u.start_time) / 60);
        const eH = Math.ceil(parseTimeToMinutes(u.end_time) / 60);
        if (sH < minH) minH = sH;
        if (eH > maxH) maxH = eH;
      }
    }
    for (const sl of slotTypes) {
      const sH = Math.floor(parseTimeToMinutes(sl.start_time) / 60);
      const eH = Math.ceil(parseTimeToMinutes(sl.end_time) / 60);
      if (sH < minH) minH = sH;
      if (eH > maxH) maxH = eH;
    }

    minH = Math.max(0, Math.min(22, minH));
    maxH = Math.max(minH + 2, Math.min(24, maxH));
    return { startHour: minH, endHour: maxH };
  }, [
    timelineStartHour,
    timelineEndHour,
    weekDates,
    sessionsByDate,
    suggestionStacksByDate,
    updateSuggestionsByDate,
    slotTypes,
  ]);

  const startTotalMin = startHour * 60;
  const endTotalMin = endHour * 60;
  const totalMinutes = endTotalMin - startTotalMin;
  const hours = useMemo(
    () => Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i),
    [startHour, endHour]
  );

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const showNowLine = nowMinutes >= startTotalMin && nowMinutes <= endTotalMin;
  const nowPct = ((nowMinutes - startTotalMin) / totalMinutes) * 100;

  const minTimelineWidthPx = Math.max(880, (endHour - startHour) * 84);

  const clientXToRawMinutes = (clientX: number, rect: DOMRect): number => {
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return startTotalMin + ratio * totalMinutes;
  };

  const computeClickWindow = (
    clientX: number,
    rect: DOMRect
  ): { startMin: number; endMin: number; slot?: SlotType } => {
    const rawMin = clientXToRawMinutes(clientX, rect);
    const snappedMin = snapMinutes(rawMin, 15, 'floor');
    const matchedSlot = findMatchingSlotType(slotTypes, rawMin);
    if (matchedSlot) {
      return {
        startMin: parseTimeToMinutes(matchedSlot.start_time),
        endMin: parseTimeToMinutes(matchedSlot.end_time),
        slot: matchedSlot,
      };
    }
    const clampedStart = Math.max(startTotalMin, Math.min(endTotalMin - 30, snappedMin));
    const clampedEnd = Math.min(endTotalMin, clampedStart + 60);
    return { startMin: clampedStart, endMin: clampedEnd };
  };

  const makeSelectionRect = (
    rect: DOMRect,
    selStartMin: number,
    selEndMin: number
  ) => {
    const left = rect.left + ((selStartMin - startTotalMin) / totalMinutes) * rect.width;
    const width = Math.max(
      24,
      ((selEndMin - selStartMin) / totalMinutes) * rect.width
    );
    return {
      left,
      top: rect.top,
      width,
      height: rect.height,
    };
  };

  const resolveDateFromClientY = (clientY: number, fallbackDateStr: string): string => {
    if (weekDates.length === 0) return fallbackDateStr;
    const firstDateStr = formatLocalDate(weekDates[0]);
    const lastDateStr = formatLocalDate(weekDates[weekDates.length - 1]);
    const firstRect = rowRefs.current.get(firstDateStr)?.getBoundingClientRect();
    const lastRect = rowRefs.current.get(lastDateStr)?.getBoundingClientRect();

    if (firstRect && clientY < firstRect.top) return firstDateStr;
    if (lastRect && clientY > lastRect.bottom) return lastDateStr;

    for (const d of weekDates) {
      const dStr = formatLocalDate(d);
      const r = rowRefs.current.get(dStr)?.getBoundingClientRect();
      if (r && clientY >= r.top && clientY <= r.bottom) {
        return dStr;
      }
    }
    return fallbackDateStr;
  };

  const formatHudDateLabel = (dateStr: string): string => {
    const d = weekDates.find((wd) => formatLocalDate(wd) === dateStr);
    return d ? `${formatWeekdayShort(d)} ${d.getDate()}` : dateStr;
  };

  const handleSessionPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    session: Session,
    pillEl: HTMLElement | null,
    dragMode: 'move' | 'resize-start' | 'resize-end'
  ) => {
    const rowEl = rowRefs.current.get(session.date);
    if (!rowEl || !pillEl) return;

    const initialRowRect = rowEl.getBoundingClientRect();
    const pillRect = pillEl.getBoundingClientRect();
    const origStartMin = parseTimeToMinutes(session.start_time);
    const rawOrigEnd = parseTimeToMinutes(session.end_time);
    const origEndMin = rawOrigEnd > origStartMin ? rawOrigEnd : origStartMin + 30;
    // On touch devices, short pills favor moving rather than accidental edge resizing.
    const effectiveDragMode =
      e.pointerType !== 'mouse' && dragMode !== 'move' && origEndMin - origStartMin < 45
        ? 'move'
        : dragMode;

    const rawMouseStartMin = clientXToRawMinutes(e.clientX, initialRowRect);
    const grabOffsetMin = rawMouseStartMin - origStartMin;

    const subject = subjectMap.get(session.subject_id);
    const subjectName = subject?.name ?? 'Subject';
    const subjectColor = subject?.color ?? DEFAULT_SUBJECT_COLOR;
    const status = statusMap.get(session.status_id);
    const statusLabel = status?.label ?? '?';
    const statusColor = status?.color ?? '#1e8e3e';
    const statusCategory = status?.category ?? 'ATTENDED';

    let isDuplicate = effectiveDragMode === 'move' && e.pointerType === 'mouse' && e.ctrlKey;
    let targetDate = session.date;
    let currentRange = { startMinutes: origStartMin, endMinutes: origEndMin };

    const updateDragCursor = (duplicate: boolean, isTouch: boolean) => {
      if (isTouch) return;
      if (effectiveDragMode === 'move') {
        document.body.style.cursor = duplicate ? 'copy' : 'grabbing';
      } else {
        document.body.style.cursor = 'ew-resize';
      }
    };

    const syncSessionPreview = (clientX: number, clientY: number, isTouch: boolean) => {
      setSessionDragPreview({
        sessionId: session.id,
        dateStr: targetDate,
        startMin: currentRange.startMinutes,
        endMin: currentRange.endMinutes,
        isDuplicate,
        subjectName,
        subjectColor,
        statusLabel,
        statusColor,
        statusCategory,
      });
      if (isTouch) {
        setTouchHud({
          clientX,
          clientY,
          label: `${subjectName} · ${formatHudDateLabel(targetDate)} · ${minutesToTime(
            currentRange.startMinutes
          )}–${minutesToTime(currentRange.endMinutes)}`,
        });
      }
    };

    const stickyLeftInset = typeof window !== 'undefined' && window.innerWidth >= 640 ? 88 : 72;
    const stickyTopInset = slotTypes.length > 0 ? 60 : 36;

    const started = startPointerDrag({
      event: e,
      scrollContainer: scrollContainerRef.current,
      scrollLeftInsetPx: stickyLeftInset,
      scrollTopInsetPx: stickyTopInset,
      touchDragActiveRef,
      suppressClickUntilRef,
      cleanupRef: cleanupDragRef,
      onStart: (pt) => {
        onDragStartDismiss?.();
        isDuplicate = effectiveDragMode === 'move' && !pt.isTouch && pt.ctrlKey;
        updateDragCursor(isDuplicate, pt.isTouch);
        syncSessionPreview(pt.clientX, pt.clientY, pt.isTouch);
      },
      onMove: (pt) => {
        isDuplicate = effectiveDragMode === 'move' && !pt.isTouch && pt.ctrlKey;
        updateDragCursor(isDuplicate, pt.isTouch);

        const activeRowRect =
          rowRefs.current.get(session.date)?.getBoundingClientRect() ?? initialRowRect;
        const rawMoveMin = clientXToRawMinutes(pt.clientX, activeRowRect);
        if (effectiveDragMode === 'move') {
          targetDate = resolveDateFromClientY(pt.clientY, session.date);
          currentRange = computeMovedSessionTimes(
            origStartMin,
            origEndMin,
            rawMoveMin - grabOffsetMin,
            startTotalMin,
            endTotalMin,
            15
          );
        } else {
          targetDate = session.date;
          currentRange = computeResizedSessionTimes(
            effectiveDragMode === 'resize-start' ? 'start' : 'end',
            origStartMin,
            origEndMin,
            rawMoveMin,
            startTotalMin,
            endTotalMin,
            15
          );
        }

        syncSessionPreview(pt.clientX, pt.clientY, pt.isTouch);
      },
      onModifierChange: (ctrlKey) => {
        if (effectiveDragMode !== 'move') return;
        isDuplicate = ctrlKey;
        updateDragCursor(ctrlKey, false);
        setSessionDragPreview((prev) =>
          prev ? { ...prev, isDuplicate: ctrlKey } : prev
        );
      },
      onCancel: () => {
        setSessionDragPreview(null);
        setTouchHud(null);
      },
      onEnd: (pt) => {
        setSessionDragPreview(null);
        setTouchHud(null);
        if (!pt.didDrag) {
          onRequestEdit({
            session,
            anchorRect: {
              left: pillRect.left,
              top: pillRect.top,
              width: pillRect.width,
              height: pillRect.height,
            },
          });
          return;
        }

        const finalDuplicate = effectiveDragMode === 'move' && !pt.isTouch && pt.ctrlKey;
        const newStart = minutesToTime(currentRange.startMinutes);
        const newEnd = minutesToTime(currentRange.endMinutes);
        if (
          finalDuplicate ||
          targetDate !== session.date ||
          newStart !== session.start_time ||
          newEnd !== session.end_time
        ) {
          void onUpdateSessionTime({
            session,
            date: targetDate,
            start_time: newStart,
            end_time: newEnd,
            mode: finalDuplicate
              ? 'duplicate'
              : effectiveDragMode === 'move'
                ? 'move'
                : 'resize',
          });
        }
      },
    });

    if (started) {
      e.stopPropagation();
    }
  };

  const handleCanvasPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    dateStr: string
  ) => {
    const initialRect = e.currentTarget.getBoundingClientRect();
    const rawStartMin = clientXToRawMinutes(e.clientX, initialRect);
    const anchorMin = Math.max(
      startTotalMin,
      Math.min(endTotalMin - 15, snapMinutes(rawStartMin, 15, 'floor'))
    );

    let currentRange = {
      startMinutes: anchorMin,
      endMinutes: Math.min(endTotalMin, anchorMin + 60),
    };

    const syncCreatePreview = (clientX: number, clientY: number, isTouch: boolean) => {
      setDragPreview({
        dateStr,
        startMin: currentRange.startMinutes,
        endMin: currentRange.endMinutes,
      });
      if (isTouch) {
        setTouchHud({
          clientX,
          clientY,
          label: `${formatHudDateLabel(dateStr)} · ${minutesToTime(
            currentRange.startMinutes
          )}–${minutesToTime(currentRange.endMinutes)} · ${formatDurationCompact(
            currentRange.startMinutes,
            currentRange.endMinutes
          )}`,
        });
      }
    };

    const stickyLeftInset = typeof window !== 'undefined' && window.innerWidth >= 640 ? 88 : 72;

    startPointerDrag({
      event: e,
      scrollContainer: scrollContainerRef.current,
      scrollLeftInsetPx: stickyLeftInset,
      scrollTopInsetPx: 0,
      touchDragActiveRef,
      suppressClickUntilRef,
      cleanupRef: cleanupDragRef,
      onStart: (pt) => {
        onDragStartDismiss?.();
        syncCreatePreview(pt.clientX, pt.clientY, pt.isTouch);
      },
      onMove: (pt) => {
        const activeRect =
          rowRefs.current.get(dateStr)?.getBoundingClientRect() ?? initialRect;
        const rawMoveMin = clientXToRawMinutes(pt.clientX, activeRect);
        const snappedMoveMin = snapMinutes(rawMoveMin, 15, 'round');
        currentRange = computeDragRange(
          anchorMin,
          snappedMoveMin,
          startTotalMin,
          endTotalMin,
          15
        );
        syncCreatePreview(pt.clientX, pt.clientY, pt.isTouch);
      },
      onCancel: () => {
        setDragPreview(null);
        setTouchHud(null);
      },
      onEnd: (pt) => {
        setDragPreview(null);
        setTouchHud(null);
        const activeRect =
          rowRefs.current.get(dateStr)?.getBoundingClientRect() ?? initialRect;

        if (pt.didDrag) {
          const startStr = minutesToTime(currentRange.startMinutes);
          const endStr = minutesToTime(currentRange.endMinutes);
          const exactSlot = slotTypes.find(
            (sl) => sl.start_time === startStr && sl.end_time === endStr
          );
          onRequestCreate({
            date: dateStr,
            start_time: startStr,
            end_time: endStr,
            slot_type_id: exactSlot?.id ?? null,
            anchorRect: makeSelectionRect(
              activeRect,
              currentRange.startMinutes,
              currentRange.endMinutes
            ),
          });
          return;
        }

        const win = computeClickWindow(pt.clientX, activeRect);
        onRequestCreate({
          date: dateStr,
          start_time: minutesToTime(win.startMin),
          end_time: minutesToTime(win.endMin),
          slot_type_id: win.slot?.id ?? null,
          anchorRect: makeSelectionRect(activeRect, win.startMin, win.endMin),
        });
      },
    });
  };

  return (
    <div
      ref={rootRef}
      data-tour="timeline-canvas"
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-gcal-surface rounded-[24px] border border-gcal-border/80 overflow-hidden shadow-[0_1px_2px_rgba(60,64,67,0.08)] touch-callout-none select-none relative"
    >
      <div ref={scrollContainerRef} className="flex-1 overflow-auto gcal-scroll relative">
        <div
          className="min-h-full flex flex-col"
          style={{ minWidth: `${minTimelineWidthPx + 88}px` }}
        >
          {/* Sticky Top Time Ruler (matches Google Calendar hour labels) */}
          <div
            data-tour="timeline-header"
            className="sticky top-0 z-30 bg-gcal-surface border-b border-gcal-border flex"
          >
            {/* Sticky Top-Left Corner ("IST" / Timezone label like GCal) */}
            <div
              {...dateRailSwipeHandlers}
              className="w-[72px] sm:w-[88px] shrink-0 sticky left-0 z-40 bg-gcal-surface border-r border-gcal-border flex flex-col justify-end items-center px-1 touch-pan-y"
            >
              {weekNum > 0 && (
                <div className="xl:hidden flex-1 flex items-center justify-center w-full">
                  <span
                    className="inline-flex items-center px-1.5 py-0.5 rounded bg-gcal-surfaceAlt text-gcal-textMuted text-[10px] font-medium tabular-nums leading-none"
                    title={`Week ${weekNum}`}
                  >
                    Week {weekNum}
                  </span>
                </div>
              )}
              <span className="pb-1.5 text-[10px] font-medium text-gcal-textSubtle tracking-wider uppercase leading-none">
                {Intl.DateTimeFormat().resolvedOptions().timeZone.includes('Calcutta') ||
                Intl.DateTimeFormat().resolvedOptions().timeZone.includes('Kolkata')
                  ? 'IST'
                  : 'LOCAL'}
              </span>
            </div>

            {/* Proportional Time Axis + SlotType guide chips */}
            <div className="flex-1 relative">
              <div className="h-9 relative">
                {hours.map((h, idx) => {
                  const leftPct = ((h * 60 - startTotalMin) / totalMinutes) * 100;
                  const alignClass =
                    idx === 0
                      ? 'translate-x-1.5'
                      : idx === hours.length - 1
                        ? '-translate-x-full -ml-1.5'
                        : '-translate-x-1/2';
                  return (
                    <div
                      key={h}
                      className={`absolute bottom-1.5 text-[11px] text-gcal-textSubtle font-normal tabular-nums ${alignClass}`}
                      style={{ left: `${leftPct}%` }}
                    >
                      {String(h).padStart(2, '0')}:00
                    </div>
                  );
                })}
              </div>

              {/* Optional configured SlotType strip right beneath the hour numbers */}
              {slotTypes.length > 0 && (
                <div
                  data-tour="timeline-slot-guides"
                  className="h-6 border-t border-gcal-borderLight relative bg-gcal-shell/60"
                >
                  {slotTypes.map((slot) => {
                    const sMin = Math.max(startTotalMin, parseTimeToMinutes(slot.start_time));
                    const eMin = Math.min(endTotalMin, parseTimeToMinutes(slot.end_time));
                    if (eMin <= sMin) return null;
                    const leftPct = ((sMin - startTotalMin) / totalMinutes) * 100;
                    const widthPct = ((eMin - sMin) / totalMinutes) * 100;
                    return (
                      <div
                        key={slot.id}
                        title={`${slot.name} (${slot.start_time}–${slot.end_time}, ${
                          slot.weighting_mode === 'FIXED' ? 'Fixed 1 pt' : '1 pt/hr'
                        })`}
                        className="absolute top-0.5 bottom-0.5 px-1.5 rounded bg-gcal-surfaceAlt border border-gcal-border/80 flex items-center justify-between gap-1 overflow-hidden"
                        style={{
                          left: `${leftPct}%`,
                          width: `${widthPct}%`,
                        }}
                      >
                        <span className="text-[10px] font-medium text-gcal-textMuted truncate">
                          {slot.name}
                        </span>
                        <span className="text-[9px] text-gcal-textSubtle shrink-0 hidden sm:inline">
                          {slot.weighting_mode === 'FIXED' ? '1pt' : '/hr'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* 7 Day Rows (Horizontal Google Calendar layout) */}
          <div className="flex-1 flex flex-col divide-y divide-gcal-border">
            {weekDates.map((dateObj, rowIndex) => {
              const dateStr = formatLocalDate(dateObj);
              const isToday = dateStr === todayStr;
              const hasTodayInWeek = weekDates.some(
                (d) => formatLocalDate(d) === todayStr
              );
              const isTourRow = isToday || (!hasTodayInWeek && rowIndex === 0);
              const inSemester = isDateInSemester(dateStr, activeSemester);
              const daySessions = sessionsByDate.get(dateStr) ?? [];
              const dayStacks = suggestionStacksByDate?.get(dateStr) ?? [];
              const dayUpdates = updateSuggestionsByDate?.get(dateStr) ?? [];
              const combinedEntries = [
                ...daySessions.map((session) => ({
                  kind: 'session' as const,
                  session,
                  start_time: session.start_time,
                  end_time: session.end_time,
                })),
                ...dayStacks.map((stack) => ({
                  kind: 'stack' as const,
                  stack,
                  start_time: minutesToTime(stack.startMinutes),
                  end_time: minutesToTime(stack.endMinutes),
                })),
                ...dayUpdates.map((suggestion) => ({
                  kind: 'update' as const,
                  suggestion,
                  start_time: suggestion.start_time,
                  end_time: suggestion.end_time,
                })),
              ];
              const packedEntries = packTimeIntervals(combinedEntries, (e) => e);
              const maxLanes = packedEntries.reduce(
                (m, p) => Math.max(m, p.laneCount),
                1
              );
              const rowHeightPx = Math.max(82, maxLanes * 44 + 14);

              return (
                <div
                  key={dateStr}
                  data-tour={isTourRow ? 'timeline-active-row' : undefined}
                  className={`flex flex-1 min-h-[82px] ${
                    !inSemester
                      ? 'bg-gcal-shell/80'
                      : isToday
                        ? 'bg-gcal-subtleTint/75'
                        : 'bg-gcal-surface'
                  }`}
                  style={{ minHeight: `${rowHeightPx}px` }}
                >
                  {/* Left Sticky Date Cell (SUN 13, MON 14, WED 16...) */}
                  <div
                    {...dateRailSwipeHandlers}
                    title={
                      !inSemester && activeSemester
                        ? `Outside ${activeSemester.name} (${activeSemester.start_date} – ${activeSemester.end_date})`
                        : undefined
                    }
                    className={`group/day w-[72px] sm:w-[88px] shrink-0 sticky left-0 z-20 border-r border-gcal-border flex flex-col items-center justify-center py-2 px-1 relative overflow-hidden touch-pan-y ${
                      !inSemester
                        ? 'bg-gcal-surfaceAlt/85'
                        : isToday
                          ? 'bg-gcal-todayBg'
                          : 'bg-gcal-surface'
                    }`}
                  >
                    <div
                      key={weekTransition.transitionKey}
                      className={`flex flex-col items-center ${weekTransition.slideClass}`}
                    >
                      <span
                        className={`text-[11px] font-medium tracking-wide ${
                          !inSemester
                            ? 'text-gcal-textSubtle/70'
                            : isToday
                              ? 'text-gcal-blue'
                              : 'text-gcal-textSubtle'
                        }`}
                      >
                        {formatWeekdayShort(dateObj)}
                      </span>
                      <div
                        className={`mt-0.5 w-10 h-10 rounded-full flex items-center justify-center text-[21px] font-normal tabular-nums leading-none ${
                          isToday
                            ? 'bg-gcal-blue text-gcal-onBlue font-medium'
                            : !inSemester
                              ? 'text-gcal-textSubtle/75'
                              : 'text-gcal-text'
                        }`}
                      >
                        {dateObj.getDate()}
                      </div>
                      {!inSemester && activeSemester && (
                        <span className="mt-0.5 text-[9px] text-gcal-textSubtle/80 leading-none">
                          Out
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        const firstSlot = slotTypes[0];
                        onRequestCreate({
                          date: dateStr,
                          start_time: firstSlot ? firstSlot.start_time : '09:00',
                          end_time: firstSlot ? firstSlot.end_time : '10:00',
                          slot_type_id: firstSlot?.id ?? null,
                          anchorRect: {
                            left: rect.right + 8,
                            top: rect.top,
                            width: rect.width,
                            height: rect.height,
                          },
                        });
                      }}
                      title={`Log session on ${dateStr}`}
                      aria-label={`Log session on ${dateStr}`}
                      className="opacity-0 group-hover/day:opacity-100 focus:opacity-100 transition-opacity absolute right-1 top-1 w-5 h-5 rounded-full bg-gcal-surfaceAlt hover:bg-gcal-blueTint text-gcal-blue flex items-center justify-center"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Proportional Timeline Canvas for this Day */}
                  <div
                    ref={(el) => {
                      if (el) {
                        rowRefs.current.set(dateStr, el);
                      } else {
                        rowRefs.current.delete(dateStr);
                      }
                    }}
                    data-date={dateStr}
                    className="flex-1 relative cursor-pointer select-none overflow-hidden"
                    onPointerDown={(e) => handleCanvasPointerDown(e, dateStr)}
                    onClick={(e) => {
                      if (consumeSuppressedClick(suppressClickUntilRef)) {
                        return;
                      }
                      const rect = e.currentTarget.getBoundingClientRect();
                      const win = computeClickWindow(e.clientX, rect);
                      onRequestCreate({
                        date: dateStr,
                        start_time: minutesToTime(win.startMin),
                        end_time: minutesToTime(win.endMin),
                        slot_type_id: win.slot?.id ?? null,
                        anchorRect: makeSelectionRect(rect, win.startMin, win.endMin),
                      });
                    }}
                  >
                    {/* Faint SlotType lane backgrounds */}
                    {slotTypes.map((slot) => {
                      const sMin = Math.max(startTotalMin, parseTimeToMinutes(slot.start_time));
                      const eMin = Math.min(endTotalMin, parseTimeToMinutes(slot.end_time));
                      if (eMin <= sMin) return null;
                      const leftPct = ((sMin - startTotalMin) / totalMinutes) * 100;
                      const widthPct = ((eMin - sMin) / totalMinutes) * 100;
                      return (
                        <div
                          key={slot.id}
                          className="absolute inset-y-0 bg-gcal-shell/40 border-x border-dashed border-gcal-borderLight pointer-events-none"
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                        />
                      );
                    })}

                    {/* Vertical Hour Gridlines */}
                    {hours.slice(1, -1).map((h) => {
                      const leftPct = ((h * 60 - startTotalMin) / totalMinutes) * 100;
                      return (
                        <div
                          key={h}
                          className="absolute inset-y-0 w-px bg-gcal-borderLight pointer-events-none"
                          style={{ left: `${leftPct}%` }}
                        />
                      );
                    })}

                    {/* Half-hour ultra-faint guide lines */}
                    {hours.slice(0, -1).map((h) => {
                      const leftPct = (((h + 0.5) * 60 - startTotalMin) / totalMinutes) * 100;
                      return (
                        <div
                          key={`${h}-half`}
                          className="absolute inset-y-0 w-px border-l border-dotted border-gcal-borderLight/70 pointer-events-none"
                          style={{ left: `${leftPct}%` }}
                        />
                      );
                    })}

                    <div
                      key={weekTransition.transitionKey}
                      className={`absolute inset-0 ${weekTransition.slideClass}`}
                    >
                    {/* Active Drag Selection or Open Create Draft Block (Option 1 pastel + left stripe) */}
                    {(() => {
                      const activeSelection =
                        dragPreview && dragPreview.dateStr === dateStr
                          ? {
                              startMin: dragPreview.startMin,
                              endMin: dragPreview.endMin,
                              subjectName: '(No title)',
                              subjectColor: '#5f6368',
                              statusLabel: undefined,
                              statusColor: '#5f6368',
                              statusCategory: 'ATTENDED' as StatusCategory,
                            }
                          : !dragPreview && draftSelection && draftSelection.date === dateStr
                            ? {
                                startMin: parseTimeToMinutes(draftSelection.start_time),
                                endMin: parseTimeToMinutes(draftSelection.end_time),
                                subjectName: draftSelection.subjectName || '(No title)',
                                subjectColor:
                                  draftSelection.subjectColor || DEFAULT_SUBJECT_COLOR,
                                statusLabel: draftSelection.statusLabel,
                                statusColor: draftSelection.statusColor || '#5f6368',
                                statusCategory:
                                  draftSelection.statusCategory ?? ('ATTENDED' as StatusCategory),
                              }
                            : null;
                      if (!activeSelection) return null;
                      const selStart = Math.max(startTotalMin, activeSelection.startMin);
                      const selEnd = Math.min(endTotalMin, activeSelection.endMin);
                      if (selEnd <= selStart) return null;

                      const leftPct = ((selStart - startTotalMin) / totalMinutes) * 100;
                      const widthPct = Math.max(
                        ((selEnd - selStart) / totalMinutes) * 100,
                        2
                      );

                      return (
                        <div
                          className="absolute top-1.5 bottom-1.5 z-[14] rounded-[6px] shadow-gcal-event-active pointer-events-none pl-3 pr-2 py-1 flex flex-col justify-center overflow-hidden transition-colors"
                          style={{
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${widthPct}% - 4px)`,
                            ...getPillContainerStyle(
                              activeSelection.subjectColor,
                              activeSelection.statusColor,
                              activeSelection.statusCategory,
                              isDark
                            ),
                          }}
                        >
                          <PillBody
                            subjectName={activeSelection.subjectName}
                            statusLabel={activeSelection.statusLabel}
                            statusColor={activeSelection.statusColor}
                            statusCategory={activeSelection.statusCategory}
                            subtitle={`${minutesToTime(selStart)} – ${minutesToTime(selEnd)} · ${formatDurationCompact(selStart, selEnd)}`}
                            isDark={isDark}
                          />
                        </div>
                      );
                    })()}

                    {/* Current-time vertical red line on Today's row */}
                    {isToday && showNowLine && (
                      <div
                        className="absolute inset-y-0 z-[15] pointer-events-none"
                        style={{ left: `${nowPct}%` }}
                      >
                        <div className="absolute -top-[5px] -left-[4px] w-2.5 h-2.5 rounded-full bg-gcal-red" />
                        <div className="absolute inset-y-0 left-0 w-[2px] bg-gcal-red" />
                      </div>
                    )}

                    {/* Logged Session Event Pills + Room Suggested Session / Stack Widgets */}
                    {packedEntries.map((packedItem) => {
                      const { item: entry, lane, laneCount, startMinutes, endMinutes } =
                        packedItem;
                      const clampedStart = Math.max(startTotalMin, startMinutes);
                      const clampedEnd = Math.min(endTotalMin, endMinutes);
                      const leftPct = ((clampedStart - startTotalMin) / totalMinutes) * 100;
                      const widthPct = Math.max(
                        ((clampedEnd - clampedStart) / totalMinutes) * 100,
                        entry.kind === 'session' ? 3.5 : 5
                      );
                      const topPct = (lane / laneCount) * 100;
                      const heightPct = 100 / laneCount;

                      if (entry.kind === 'stack') {
                        const { stack } = entry;
                        const activeIdx = Math.min(
                          stack.items.length - 1,
                          Math.max(0, stackIndexById[stack.id] ?? 0)
                        );
                        const active = stack.items[activeIdx];
                        if (!active) return null;
                        const subj = subjectMap.get(active.localSubjectId);
                        const subjName = subj?.name ?? active.sourceSubjectName;
                        const subjColor = subj?.color ?? DEFAULT_SUBJECT_COLOR;
                        const isMulti = stack.items.length > 1;
                        const compact = laneCount > 1;

                        return (
                          <div
                            key={stack.id}
                            className="absolute z-[7]"
                            style={{
                              left: `calc(${leftPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                              top: `calc(${topPct}% + 5px)`,
                              height: `calc(${heightPct}% - 10px)`,
                            }}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              onInspectSuggestion?.({
                                stack,
                                initialIndex: activeIdx,
                                anchorRect: {
                                  left: rect.left,
                                  top: rect.top,
                                  width: rect.width,
                                  height: rect.height,
                                },
                              });
                            }}
                          >
                            {/* Physical stack deck layers when multiple competing suggestions overlap */}
                            {isMulti && stack.items.length >= 3 && (
                              <div
                                aria-hidden="true"
                                className="absolute inset-0 translate-x-[5px] translate-y-[4px] rounded-[7px] border border-dashed border-gcal-border bg-gcal-surfaceAlt/80 pointer-events-none"
                              />
                            )}
                            {isMulti && (
                              <div
                                aria-hidden="true"
                                className="absolute inset-0 translate-x-[2.5px] translate-y-[2px] rounded-[7px] border border-dashed border-gcal-blue/40 bg-gcal-surface/90 pointer-events-none"
                              />
                            )}

                            <div
                              role="button"
                              tabIndex={0}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  onInspectSuggestion?.({
                                    stack,
                                    initialIndex: activeIdx,
                                    anchorRect: {
                                      left: rect.left,
                                      top: rect.top,
                                      width: rect.width,
                                      height: rect.height,
                                    },
                                  });
                                }
                              }}
                              title={`${
                                isMulti
                                  ? `${stack.items.length} competing suggestions — `
                                  : 'Suggested: '
                              }${subjName} (${active.start_time}–${active.end_time}) from ${
                                active.sourceUser.displayName
                              } · Click to inspect`}
                              className="relative h-full w-full rounded-[7px] border-[1.5px] border-dashed bg-gcal-surface/95 dark:bg-gcal-surfaceAlt/95 pl-2.5 pr-1 py-0.5 flex items-center justify-between gap-1 overflow-hidden cursor-pointer hover:bg-gcal-blueTint/25 transition-colors shadow-xs"
                              style={{
                                borderColor: isMulti
                                  ? 'var(--gcal-blue, #1a73e8)'
                                  : subjColor,
                              }}
                            >
                              <span
                                className="absolute inset-y-0 left-0 w-[4px] pointer-events-none opacity-85"
                                style={{ backgroundColor: subjColor }}
                              />

                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1 min-w-0">
                                  {isMulti && (
                                    <span className="inline-flex items-center gap-0.5 px-1 py-[1px] rounded bg-gcal-blueTint text-gcal-blue text-[9px] font-semibold shrink-0 tabular-nums">
                                      <Layers className="w-2.5 h-2.5" />
                                      <span>
                                        {activeIdx + 1}/{stack.items.length}
                                      </span>
                                    </span>
                                  )}
                                  <span className="text-[11px] font-medium text-gcal-text truncate">
                                    {subjName}
                                  </span>
                                </div>
                                {!compact && (
                                  <div className="text-[10px] text-gcal-textMuted truncate leading-tight">
                                    @{active.sourceUser.username} · {active.start_time}–
                                    {active.end_time}
                                    {(() => {
                                      const mappedSt = active.localStatusId
                                        ? statusMap.get(active.localStatusId)
                                        : undefined;
                                      if (mappedSt) return ` · → ${mappedSt.label}`;
                                      return active.isExcluded
                                        ? ` · ${active.sourceStatusLabel}`
                                        : '';
                                    })()}
                                  </div>
                                )}
                              </div>

                              <div
                                className="flex items-center gap-0.5 shrink-0"
                                onPointerDown={(e) => e.stopPropagation()}
                              >
                                {isMulti && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setStackIndexById((prev) => ({
                                          ...prev,
                                          [stack.id]:
                                            (activeIdx - 1 + stack.items.length) %
                                            stack.items.length,
                                        }));
                                      }}
                                      title="Previous suggestion in stack"
                                      aria-label="Previous suggestion in stack"
                                      className="hidden sm:flex w-5 h-5 rounded-full items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
                                    >
                                      <ChevronLeft className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setStackIndexById((prev) => ({
                                          ...prev,
                                          [stack.id]: (activeIdx + 1) % stack.items.length,
                                        }));
                                      }}
                                      title="Next suggestion in stack"
                                      aria-label="Next suggestion in stack"
                                      className="hidden sm:flex w-5 h-5 rounded-full items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
                                    >
                                      <ChevronRight className="w-3 h-3" />
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void onAcceptSuggestion?.(active);
                                  }}
                                  title={
                                    isMulti
                                      ? 'Accept this suggestion & discard remaining'
                                      : 'Accept suggestion'
                                  }
                                  aria-label="Accept suggested session"
                                  className="w-5 h-5 rounded-full flex items-center justify-center bg-gcal-greenBg text-gcal-green hover:brightness-95"
                                >
                                  <Check className="w-3 h-3 stroke-[2.5]" />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void onRejectSuggestion?.(active);
                                  }}
                                  title="Reject suggestion"
                                  aria-label="Reject suggested session"
                                  className="w-5 h-5 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-red-100 hover:text-red-700 dark:hover:bg-red-950/70 dark:hover:text-red-300"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      }

                      if (entry.kind === 'update') {
                        const { suggestion } = entry;
                        const subj = subjectMap.get(suggestion.localSubjectId);
                        const subjName = subj?.name ?? suggestion.sourceSubjectName;
                        const compact = laneCount > 1;
                        const isDeleteNotice = suggestion.kind === 'delete';
                        return (
                          <div
                            key={`upd:${suggestion.key}`}
                            role="button"
                            tabIndex={0}
                            onPointerDown={(e) => e.stopPropagation()}
                            onClick={(e) => {
                              e.stopPropagation();
                              const rect = e.currentTarget.getBoundingClientRect();
                              onInspectSuggestion?.({
                                updateSuggestion: suggestion,
                                anchorRect: {
                                  left: rect.left,
                                  top: rect.top,
                                  width: rect.width,
                                  height: rect.height,
                                },
                              });
                            }}
                            title={
                              isDeleteNotice
                                ? `${suggestion.sourceUser.displayName} removed ${subjName} (${suggestion.start_time}–${suggestion.end_time}) from their side — your copy stays`
                                : `Update suggested by ${suggestion.sourceUser.displayName}: ${subjName} (${suggestion.start_time}–${suggestion.end_time})`
                            }
                            className={`absolute z-[7] rounded-[7px] pl-2 pr-1 py-0.5 flex items-center justify-between gap-1 overflow-hidden cursor-pointer hover:brightness-95 ${
                              isDeleteNotice
                                ? 'border border-gcal-blue/45 bg-gcal-blueTint/75'
                                : 'border-[1.5px] border-dashed border-amber-500/75 bg-amber-50/90 dark:bg-amber-950/60'
                            }`}
                            style={{
                              left: `calc(${leftPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                              top: `calc(${topPct}% + 5px)`,
                              height: `calc(${heightPct}% - 10px)`,
                            }}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1 min-w-0">
                                {isDeleteNotice ? (
                                  <Info className="w-2.5 h-2.5 text-gcal-blue shrink-0" />
                                ) : (
                                  <RefreshCw className="w-2.5 h-2.5 text-amber-700 dark:text-amber-300 shrink-0" />
                                )}
                                <span
                                  className={`text-[11px] font-medium truncate ${
                                    isDeleteNotice
                                      ? 'text-gcal-text'
                                      : 'text-amber-950 dark:text-amber-100'
                                  }`}
                                >
                                  {isDeleteNotice
                                    ? `${suggestion.sourceUser.displayName} removed ${subjName}`
                                    : `Update: ${subjName}`}
                                </span>
                              </div>
                              {!compact && (
                                <div
                                  className={`text-[10px] truncate ${
                                    isDeleteNotice
                                      ? 'text-gcal-textMuted'
                                      : 'text-amber-800 dark:text-amber-200'
                                  }`}
                                >
                                  {isDeleteNotice
                                    ? `Removed on @${suggestion.sourceUser.username}'s side · your copy kept`
                                    : `@${suggestion.sourceUser.username} · ${suggestion.start_time}–${suggestion.end_time}`}
                                </div>
                              )}
                            </div>
                            <div
                              className="flex items-center gap-0.5 shrink-0"
                              onPointerDown={(e) => e.stopPropagation()}
                            >
                              {!isDeleteNotice && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void onApplySuggestionUpdate?.(suggestion);
                                  }}
                                  title="Apply update"
                                  aria-label="Apply suggested update"
                                  className="w-5 h-5 rounded-full flex items-center justify-center bg-amber-200/80 dark:bg-amber-800 text-amber-950 dark:text-amber-100 hover:brightness-95"
                                >
                                  <Check className="w-3 h-3 stroke-[2.5]" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void onDismissSuggestionUpdate?.(suggestion);
                                }}
                                title={isDeleteNotice ? 'Dismiss notice' : 'Keep mine'}
                                aria-label={
                                  isDeleteNotice ? 'Dismiss removal notice' : 'Keep my session'
                                }
                                className={`w-5 h-5 rounded-full flex items-center justify-center ${
                                  isDeleteNotice
                                    ? 'text-gcal-textMuted hover:bg-gcal-hover'
                                    : 'text-amber-800 dark:text-amber-200 hover:bg-amber-200/60 dark:hover:bg-amber-900'
                                }`}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      }

                      const { session } = entry;
                      const subject = subjectMap.get(session.subject_id);
                      const status = statusMap.get(session.status_id);
                      const subjectColor = subject?.color ?? DEFAULT_SUBJECT_COLOR;
                      const statusColor = status?.color ?? '#1e8e3e';
                      const statusCategory = status?.category ?? 'ATTENDED';
                      const excludedBySubj = isSessionExcludedBySubject(session.date, subject);

                      const isEditingThis = editingSessionId === session.id;
                      const isBeingDragged =
                        sessionDragPreview?.sessionId === session.id &&
                        !sessionDragPreview.isDuplicate;
                      const subtitle = `${session.start_time}–${session.end_time} · ${formatPoints(session.points)} pt${excludedBySubj ? ' · off' : ''}`;

                      return (
                        <div
                          key={session.id}
                          data-session-id={session.id}
                          role="button"
                          tabIndex={0}
                          onPointerDown={(e) =>
                            handleSessionPointerDown(e, session, e.currentTarget, 'move')
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              const rect = e.currentTarget.getBoundingClientRect();
                              onRequestEdit({
                                session,
                                anchorRect: {
                                  left: rect.left,
                                  top: rect.top,
                                  width: rect.width,
                                  height: rect.height,
                                },
                              });
                            }
                          }}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (consumeSuppressedClick(suppressClickUntilRef)) {
                              return;
                            }
                            const rect = e.currentTarget.getBoundingClientRect();
                            onRequestEdit({
                              session,
                              anchorRect: {
                                left: rect.left,
                                top: rect.top,
                                width: rect.width,
                                height: rect.height,
                              },
                            });
                          }}
                          title={`${subject?.name ?? 'Unknown'} • ${status?.label ?? 'Status'} (${session.start_time}–${session.end_time}, ${formatPoints(session.points)} pt)${
                            session.room_source
                              ? ` • From ${session.room_source.displayName} (@${session.room_source.username}) · ${session.room_source.roomName}`
                              : ''
                          }${
                            session.recurrence_id ? ' • Repeating' : ''
                          } — Drag to move · Ctrl+Drag to duplicate · Drag edges to resize${
                            excludedBySubj ? ' [Excluded by disabled subject]' : ''
                          }${session.note ? ` — ${session.note}` : ''}`}
                          className={`group/pill absolute text-left rounded-[6px] pl-2.5 pr-1.5 py-1 transition-all hover:brightness-[0.97] dark:hover:brightness-110 focus:outline-none flex flex-col justify-center overflow-hidden cursor-grab active:cursor-grabbing ${
                            isEditingThis
                              ? 'z-[12] shadow-gcal-event-active'
                              : 'z-[5] shadow-gcal-event'
                          } ${
                            isBeingDragged
                              ? 'opacity-30'
                              : excludedBySubj
                                ? 'opacity-50'
                                : statusCategory === 'EXCLUDED'
                                  ? 'opacity-75'
                                  : ''
                          }`}
                          style={{
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${widthPct}% - 4px)`,
                            top: `calc(${topPct}% + 5px)`,
                            height: `calc(${heightPct}% - 10px)`,
                            ...getPillContainerStyle(
                              subjectColor,
                              statusColor,
                              statusCategory,
                              isDark
                            ),
                          }}
                        >
                          {/* Left edge resize handle */}
                          <div
                            onPointerDown={(e) =>
                              handleSessionPointerDown(
                                e,
                                session,
                                e.currentTarget.parentElement,
                                'resize-start'
                              )
                            }
                            onClick={(e) => e.stopPropagation()}
                            title="Drag to adjust start time"
                            className={`absolute inset-y-0 left-0 z-10 cursor-ew-resize opacity-0 group-hover/pill:opacity-100 hover:bg-black/15 dark:hover:bg-white/20 transition-opacity ${
                              clampedEnd - clampedStart >= 45
                                ? 'w-2 [@media(pointer:coarse)]:w-3'
                                : 'w-2'
                            }`}
                          />

                          {/* Right edge resize handle */}
                          <div
                            onPointerDown={(e) =>
                              handleSessionPointerDown(
                                e,
                                session,
                                e.currentTarget.parentElement,
                                'resize-end'
                              )
                            }
                            onClick={(e) => e.stopPropagation()}
                            title="Drag to adjust end time"
                            className={`absolute inset-y-0 right-0 z-10 cursor-ew-resize opacity-0 group-hover/pill:opacity-100 hover:bg-black/15 dark:hover:bg-white/20 transition-opacity ${
                              clampedEnd - clampedStart >= 45
                                ? 'w-2 [@media(pointer:coarse)]:w-3'
                                : 'w-2'
                            }`}
                          />

                          <PillBody
                            subjectName={subject?.name ?? 'Subject'}
                            statusLabel={status?.label ?? '?'}
                            statusColor={statusColor}
                            statusCategory={statusCategory}
                            subtitle={subtitle}
                            sourceLabel={
                              session.room_source
                                ? `From ${session.room_source.displayName} (@${session.room_source.username})`
                                : undefined
                            }
                            sourceCompactLabel={
                              session.room_source
                                ? `@${session.room_source.username}`
                                : undefined
                            }
                            compact={laneCount > 1}
                            isRecurring={Boolean(session.recurrence_id)}
                            isDark={isDark}
                          />
                        </div>
                      );
                    })}

                    {/* Floating Drag/Resize Ghost for Existing Session */}
                    {sessionDragPreview &&
                      sessionDragPreview.dateStr === dateStr &&
                      (() => {
                        const sMin = Math.max(startTotalMin, sessionDragPreview.startMin);
                        const eMin = Math.min(endTotalMin, sessionDragPreview.endMin);
                        if (eMin <= sMin) return null;
                        const leftPct = ((sMin - startTotalMin) / totalMinutes) * 100;
                        const widthPct = Math.max(
                          ((eMin - sMin) / totalMinutes) * 100,
                          3.5
                        );

                        return (
                          <div
                            className={`absolute top-1.5 bottom-1.5 z-[18] rounded-[6px] shadow-gcal-event-active pointer-events-none pl-2.5 pr-1.5 py-1 flex flex-col justify-center overflow-hidden ${
                              sessionDragPreview.isDuplicate
                                ? 'ring-2 ring-[#0b8043]/70 dark:ring-[#81c995]/75'
                                : 'ring-2 ring-gcal-blue/65'
                            }`}
                            style={{
                              left: `calc(${leftPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                              ...getPillContainerStyle(
                                sessionDragPreview.subjectColor,
                                sessionDragPreview.statusColor,
                                sessionDragPreview.statusCategory,
                                isDark
                              ),
                            }}
                          >
                            {sessionDragPreview.isDuplicate && (
                              <span className="absolute top-1 right-1 px-1.5 py-[1px] rounded-full bg-[#0b8043] dark:bg-[#1e8e3e] text-white text-[9px] font-semibold leading-tight shadow-xs">
                                + Copy
                              </span>
                            )}
                            <PillBody
                              subjectName={sessionDragPreview.subjectName}
                              statusLabel={sessionDragPreview.statusLabel}
                              statusColor={sessionDragPreview.statusColor}
                              statusCategory={sessionDragPreview.statusCategory}
                              subtitle={`${minutesToTime(sMin)} – ${minutesToTime(eMin)} · ${formatDurationCompact(sMin, eMin)}`}
                              isDark={isDark}
                            />
                          </div>
                        );
                      })()}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Floating touch HUD above finger during active touch drag */}
      {touchHud && (
        <div
          style={{
            left: `${Math.max(12, Math.min(window.innerWidth - 220, touchHud.clientX - 100))}px`,
            top: `${Math.max(8, touchHud.clientY - 56)}px`,
          }}
          className="fixed z-50 pointer-events-none px-3 py-1 rounded-full bg-[#1f1f1f]/90 dark:bg-[#e3e3e3]/95 text-white dark:text-[#131314] text-[11px] font-medium tabular-nums shadow-lg whitespace-nowrap"
        >
          {touchHud.label}
        </div>
      )}
    </div>
  );
}

