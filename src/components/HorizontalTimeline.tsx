import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import type { Session, SlotType, Status, Subject } from '../types';
import { formatPoints, isSessionExcludedBySubject } from '../utils/attendance';
import { getReadableTextColor } from '../utils/colors';
import {
  computeDragRange,
  computeMovedSessionTimes,
  computeResizedSessionTimes,
  findMatchingSlotType,
  formatDurationCompact,
  formatLocalDate,
  formatWeekdayShort,
  minutesToTime,
  packDaySessions,
  parseTimeToMinutes,
  snapMinutes,
} from '../utils/time';

export interface TimelineDraftSelection {
  date: string;
  start_time: string;
  end_time: string;
  subjectName?: string;
  statusLabel?: string;
  color?: string;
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
  mode: 'move' | 'resize';
}

interface HorizontalTimelineProps {
  weekDates: Date[];
  todayStr: string;
  timelineStartHour: number;
  timelineEndHour: number;
  sessionsByDate: Map<string, Session[]>;
  subjectMap: Map<string, Subject>;
  statusMap: Map<string, Status>;
  slotTypes: SlotType[];
  draftSelection?: TimelineDraftSelection | null;
  editingSessionId?: string | null;
  onRequestCreate: (req: TimelineCreateRequest) => void;
  onRequestEdit: (req: TimelineEditRequest) => void;
  onUpdateSessionTime: (req: TimelineSessionUpdateRequest) => void | Promise<void>;
  onDragStartDismiss?: () => void;
}

export function HorizontalTimeline({
  weekDates,
  todayStr,
  timelineStartHour,
  timelineEndHour,
  sessionsByDate,
  subjectMap,
  statusMap,
  slotTypes,
  draftSelection,
  editingSessionId,
  onRequestCreate,
  onRequestEdit,
  onUpdateSessionTime,
  onDragStartDismiss,
}: HorizontalTimelineProps) {
  const [now, setNow] = useState(() => new Date());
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
    subjectName: string;
    statusLabel: string;
    color: string;
  } | null>(null);
  const suppressNextClickRef = useRef(false);
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const rowRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000);
    return () => {
      window.clearInterval(timer);
      cleanupDragRef.current?.();
    };
  }, []);

  // Automatically widen visible window if any session or slotType in the current week extends outside settings
  const { startHour, endHour } = useMemo(() => {
    let minH = timelineStartHour;
    let maxH = timelineEndHour;

    for (const d of weekDates) {
      const list = sessionsByDate.get(formatLocalDate(d)) ?? [];
      for (const s of list) {
        const sH = Math.floor(parseTimeToMinutes(s.start_time) / 60);
        const eH = Math.ceil(parseTimeToMinutes(s.end_time) / 60);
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
  }, [timelineStartHour, timelineEndHour, weekDates, sessionsByDate, slotTypes]);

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

  const minTimelineWidthPx = Math.max(760, (endHour - startHour) * 72);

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

  const attachWindowDrag = (handlers: {
    onMove: (ev: PointerEvent) => void;
    onUp: (ev: PointerEvent) => void;
    onCancel: () => void;
  }) => {
    cleanupDragRef.current?.();
    const cleanup = () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      cleanupDragRef.current = null;
    };
    const onPointerMove = (ev: PointerEvent) => handlers.onMove(ev);
    const onPointerUp = (ev: PointerEvent) => {
      cleanup();
      suppressNextClickRef.current = true;
      window.setTimeout(() => {
        suppressNextClickRef.current = false;
      }, 0);
      handlers.onUp(ev);
    };
    const onPointerCancel = () => {
      cleanup();
      handlers.onCancel();
    };
    cleanupDragRef.current = cleanup;
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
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

  const handleSessionPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    session: Session,
    pillEl: HTMLElement | null,
    dragMode: 'move' | 'resize-start' | 'resize-end'
  ) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const rowEl = rowRefs.current.get(session.date);
    if (!rowEl || !pillEl) return;

    const rowRect = rowEl.getBoundingClientRect();
    const pillRect = pillEl.getBoundingClientRect();
    const origStartMin = parseTimeToMinutes(session.start_time);
    const rawOrigEnd = parseTimeToMinutes(session.end_time);
    const origEndMin = rawOrigEnd > origStartMin ? rawOrigEnd : origStartMin + 30;

    const rawMouseStartMin = clientXToRawMinutes(e.clientX, rowRect);
    const grabOffsetMin = rawMouseStartMin - origStartMin;
    const startClientX = e.clientX;
    const startClientY = e.clientY;

    const subjectName = subjectMap.get(session.subject_id)?.name ?? 'Subject';
    const status = statusMap.get(session.status_id);
    const statusLabel = status?.label ?? '?';
    const color = status?.color ?? '#039be5';

    let hasDragged = false;
    let targetDate = session.date;
    let currentRange = { startMinutes: origStartMin, endMinutes: origEndMin };

    attachWindowDrag({
      onMove: (moveEvent) => {
        if (
          !hasDragged &&
          Math.hypot(moveEvent.clientX - startClientX, moveEvent.clientY - startClientY) >= 5
        ) {
          hasDragged = true;
          onDragStartDismiss?.();
        }
        if (!hasDragged) return;

        const rawMoveMin = clientXToRawMinutes(moveEvent.clientX, rowRect);
        if (dragMode === 'move') {
          targetDate = resolveDateFromClientY(moveEvent.clientY, session.date);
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
            dragMode === 'resize-start' ? 'start' : 'end',
            origStartMin,
            origEndMin,
            rawMoveMin,
            startTotalMin,
            endTotalMin,
            15
          );
        }

        setSessionDragPreview({
          sessionId: session.id,
          dateStr: targetDate,
          startMin: currentRange.startMinutes,
          endMin: currentRange.endMinutes,
          subjectName,
          statusLabel,
          color,
        });
      },
      onCancel: () => {
        setSessionDragPreview(null);
      },
      onUp: () => {
        setSessionDragPreview(null);
        if (!hasDragged) {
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

        const newStart = minutesToTime(currentRange.startMinutes);
        const newEnd = minutesToTime(currentRange.endMinutes);
        if (
          targetDate !== session.date ||
          newStart !== session.start_time ||
          newEnd !== session.end_time
        ) {
          void onUpdateSessionTime({
            session,
            date: targetDate,
            start_time: newStart,
            end_time: newEnd,
            mode: dragMode === 'move' ? 'move' : 'resize',
          });
        }
      },
    });
  };

  const handleCanvasPointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    dateStr: string
  ) => {
    // Only drag-select with primary mouse button; touch screens keep native horizontal scroll + tap onClick
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    e.preventDefault();

    const rect = e.currentTarget.getBoundingClientRect();
    const startClientX = e.clientX;
    const rawStartMin = clientXToRawMinutes(e.clientX, rect);
    const anchorMin = Math.max(
      startTotalMin,
      Math.min(endTotalMin - 15, snapMinutes(rawStartMin, 15, 'floor'))
    );

    let hasDragged = false;
    let currentRange = {
      startMinutes: anchorMin,
      endMinutes: Math.min(endTotalMin, anchorMin + 60),
    };

    attachWindowDrag({
      onMove: (moveEvent) => {
        if (!hasDragged && Math.abs(moveEvent.clientX - startClientX) >= 5) {
          hasDragged = true;
        }
        if (!hasDragged) return;

        const rawMoveMin = clientXToRawMinutes(moveEvent.clientX, rect);
        const snappedMoveMin = snapMinutes(rawMoveMin, 15, 'round');
        currentRange = computeDragRange(
          anchorMin,
          snappedMoveMin,
          startTotalMin,
          endTotalMin,
          15
        );
        setDragPreview({
          dateStr,
          startMin: currentRange.startMinutes,
          endMin: currentRange.endMinutes,
        });
      },
      onCancel: () => {
        setDragPreview(null);
      },
      onUp: (upEvent) => {
        setDragPreview(null);

        if (hasDragged) {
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
              rect,
              currentRange.startMinutes,
              currentRange.endMinutes
            ),
          });
          return;
        }

        const win = computeClickWindow(upEvent.clientX, rect);
        onRequestCreate({
          date: dateStr,
          start_time: minutesToTime(win.startMin),
          end_time: minutesToTime(win.endMin),
          slot_type_id: win.slot?.id ?? null,
          anchorRect: makeSelectionRect(rect, win.startMin, win.endMin),
        });
      },
    });
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-white rounded-[24px] border border-gcal-border/80 overflow-hidden shadow-[0_1px_2px_rgba(60,64,67,0.08)]">
      <div className="flex-1 overflow-auto gcal-scroll relative">
        <div
          className="min-h-full flex flex-col"
          style={{ minWidth: `${minTimelineWidthPx + 88}px` }}
        >
          {/* Sticky Top Time Ruler (matches Google Calendar hour labels) */}
          <div className="sticky top-0 z-20 bg-white border-b border-gcal-border flex">
            {/* Sticky Top-Left Corner ("IST" / Timezone label like GCal) */}
            <div className="w-[76px] sm:w-[88px] shrink-0 sticky left-0 z-30 bg-white border-r border-gcal-border flex flex-col justify-end items-center pb-1.5 px-1">
              <span className="text-[10px] font-medium text-gcal-textSubtle tracking-wider uppercase">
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
                <div className="h-6 border-t border-gcal-borderLight relative bg-gcal-shell/60">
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
            {weekDates.map((dateObj) => {
              const dateStr = formatLocalDate(dateObj);
              const isToday = dateStr === todayStr;
              const daySessions = sessionsByDate.get(dateStr) ?? [];
              const packed = packDaySessions(daySessions);
              const maxLanes = packed.reduce((m, p) => Math.max(m, p.laneCount), 1);
              const rowHeightPx = Math.max(82, maxLanes * 44 + 14);

              return (
                <div
                  key={dateStr}
                  className={`flex flex-1 min-h-[82px] ${
                    isToday ? 'bg-[#f8fbff]/65' : 'bg-white'
                  }`}
                  style={{ minHeight: `${rowHeightPx}px` }}
                >
                  {/* Left Sticky Date Cell (SUN 13, MON 14, WED 16...) */}
                  <div
                    className={`group/day w-[76px] sm:w-[88px] shrink-0 sticky left-0 z-10 border-r border-gcal-border flex flex-col items-center justify-center py-2 px-1 relative ${
                      isToday ? 'bg-[#f4f8ff]' : 'bg-white'
                    }`}
                  >
                    <span
                      className={`text-[11px] font-medium tracking-wide ${
                        isToday ? 'text-gcal-blue' : 'text-gcal-textSubtle'
                      }`}
                    >
                      {formatWeekdayShort(dateObj)}
                    </span>
                    <div
                      className={`mt-0.5 w-10 h-10 rounded-full flex items-center justify-center text-[21px] font-normal tabular-nums leading-none ${
                        isToday
                          ? 'bg-gcal-blue text-white font-medium'
                          : 'text-[#3c4043]'
                      }`}
                    >
                      {dateObj.getDate()}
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
                    className="flex-1 relative cursor-pointer select-none"
                    onPointerDown={(e) => handleCanvasPointerDown(e, dateStr)}
                    onClick={(e) => {
                      if (suppressNextClickRef.current) {
                        suppressNextClickRef.current = false;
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

                    {/* Active Drag Selection or Open Create Draft Block (Google Calendar style) */}
                    {(() => {
                      const activeSelection =
                        dragPreview && dragPreview.dateStr === dateStr
                          ? {
                              startMin: dragPreview.startMin,
                              endMin: dragPreview.endMin,
                              title: '(No title)',
                              color: '#5f6368',
                            }
                          : !dragPreview && draftSelection && draftSelection.date === dateStr
                            ? {
                                startMin: parseTimeToMinutes(draftSelection.start_time),
                                endMin: parseTimeToMinutes(draftSelection.end_time),
                                title: draftSelection.subjectName
                                  ? draftSelection.statusLabel
                                    ? `${draftSelection.subjectName} · ${draftSelection.statusLabel}`
                                    : draftSelection.subjectName
                                  : '(No title)',
                                color: draftSelection.color || '#5f6368',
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
                      const textCol = getReadableTextColor(activeSelection.color);

                      return (
                        <div
                          className="absolute top-1.5 bottom-1.5 z-20 rounded-[6px] shadow-gcal-event-active pointer-events-none px-2 py-1 flex flex-col justify-center overflow-hidden transition-colors"
                          style={{
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${widthPct}% - 4px)`,
                            backgroundColor: activeSelection.color,
                            color: textCol,
                          }}
                        >
                          <div className="text-[12px] font-medium leading-tight truncate">
                            {activeSelection.title}
                          </div>
                          <div className="text-[10px] opacity-95 truncate leading-tight mt-0.5 tabular-nums">
                            {minutesToTime(selStart)} – {minutesToTime(selEnd)} ·{' '}
                            {formatDurationCompact(selStart, selEnd)}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Current-time vertical red line on Today's row */}
                    {isToday && showNowLine && (
                      <div
                        className="absolute inset-y-0 z-20 pointer-events-none"
                        style={{ left: `${nowPct}%` }}
                      >
                        <div className="absolute -top-[5px] -left-[4px] w-2.5 h-2.5 rounded-full bg-gcal-red" />
                        <div className="absolute inset-y-0 left-0 w-[2px] bg-gcal-red" />
                      </div>
                    )}

                    {/* Logged Session Event Pills */}
                    {packed.map((item) => {
                      const { session, lane, laneCount, startMinutes, endMinutes } = item;
                      const subject = subjectMap.get(session.subject_id);
                      const status = statusMap.get(session.status_id);
                      const bgColor = status?.color ?? '#039be5';
                      const textColor = getReadableTextColor(bgColor);
                      const excludedBySubj = isSessionExcludedBySubject(session.date, subject);

                      const clampedStart = Math.max(startTotalMin, startMinutes);
                      const clampedEnd = Math.min(endTotalMin, endMinutes);
                      const leftPct = ((clampedStart - startTotalMin) / totalMinutes) * 100;
                      const widthPct = Math.max(
                        ((clampedEnd - clampedStart) / totalMinutes) * 100,
                        3.5
                      );

                      const topPct = (lane / laneCount) * 100;
                      const heightPct = 100 / laneCount;

                      const isEditingThis = editingSessionId === session.id;
                      const isBeingDragged = sessionDragPreview?.sessionId === session.id;

                      return (
                        <div
                          key={session.id}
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
                            if (suppressNextClickRef.current) {
                              suppressNextClickRef.current = false;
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
                          title={`${subject?.name ?? 'Unknown'} • ${status?.label ?? 'Status'} (${session.start_time}–${session.end_time}, ${formatPoints(session.points)} pt) — Drag to move or resize edges${
                            excludedBySubj ? ' [Excluded by disabled subject]' : ''
                          }${session.note ? ` — ${session.note}` : ''}`}
                          className={`group/pill absolute text-left rounded-[6px] px-2.5 py-1 transition-all hover:brightness-95 focus:outline-none flex flex-col justify-center overflow-hidden cursor-grab active:cursor-grabbing ${
                            isEditingThis
                              ? 'z-20 shadow-gcal-event-active'
                              : 'z-10 shadow-gcal-event'
                          } ${
                            isBeingDragged
                              ? 'opacity-30'
                              : excludedBySubj
                                ? 'opacity-50 border border-dashed border-white/70'
                                : ''
                          }`}
                          style={{
                            left: `calc(${leftPct}% + 2px)`,
                            width: `calc(${widthPct}% - 4px)`,
                            top: `calc(${topPct}% + 5px)`,
                            height: `calc(${heightPct}% - 10px)`,
                            backgroundColor: bgColor,
                            color: textColor,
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
                            className="absolute inset-y-0 left-0 w-2 cursor-ew-resize opacity-0 group-hover/pill:opacity-100 hover:bg-white/25 transition-opacity"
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
                            className="absolute inset-y-0 right-0 w-2 cursor-ew-resize opacity-0 group-hover/pill:opacity-100 hover:bg-white/25 transition-opacity"
                          />

                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[12px] font-medium leading-tight truncate">
                              {subject?.name ?? 'Subject'}
                            </span>
                            <span
                              className="text-[10px] font-semibold px-1.5 py-[1px] rounded shrink-0 leading-tight"
                              style={{
                                backgroundColor:
                                  textColor === '#ffffff'
                                    ? 'rgba(255,255,255,0.22)'
                                    : 'rgba(0,0,0,0.12)',
                              }}
                            >
                              {status?.label ?? '?'}
                            </span>
                          </div>
                          {laneCount === 1 && (
                            <div className="text-[10px] opacity-90 truncate leading-tight mt-0.5 tabular-nums">
                              {session.start_time}–{session.end_time} ·{' '}
                              {formatPoints(session.points)} pt
                              {excludedBySubj ? ' · off' : ''}
                            </div>
                          )}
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
                        const textCol = getReadableTextColor(sessionDragPreview.color);

                        return (
                          <div
                            className="absolute top-1.5 bottom-1.5 z-30 rounded-[6px] shadow-gcal-event-active pointer-events-none px-2.5 py-1 flex flex-col justify-center overflow-hidden"
                            style={{
                              left: `calc(${leftPct}% + 2px)`,
                              width: `calc(${widthPct}% - 4px)`,
                              backgroundColor: sessionDragPreview.color,
                              color: textCol,
                            }}
                          >
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[12px] font-medium leading-tight truncate">
                                {sessionDragPreview.subjectName}
                              </span>
                              <span
                                className="text-[10px] font-semibold px-1.5 py-[1px] rounded shrink-0 leading-tight"
                                style={{
                                  backgroundColor:
                                    textCol === '#ffffff'
                                      ? 'rgba(255,255,255,0.22)'
                                      : 'rgba(0,0,0,0.12)',
                                }}
                              >
                                {sessionDragPreview.statusLabel}
                              </span>
                            </div>
                            <div className="text-[10px] opacity-95 truncate leading-tight mt-0.5 tabular-nums">
                              {minutesToTime(sMin)} – {minutesToTime(eMin)} ·{' '}
                              {formatDurationCompact(sMin, eMin)}
                            </div>
                          </div>
                        );
                      })()}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

