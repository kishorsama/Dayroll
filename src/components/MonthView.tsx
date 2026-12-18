import { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarRange, Plus, Repeat, X } from 'lucide-react';
import { usePeriodTransition } from '../hooks/usePeriodTransition';
import type { Semester, Session, SlotType, Status, StatusCategory, Subject } from '../types';
import {
  calculateMonthAttendanceSummary,
  formatPercentage,
  formatPoints,
  getAttendanceGrade,
  isDateInSemester,
  isSessionExcludedBySubject,
  type DailyAttendanceStats,
} from '../utils/attendance';
import {
  DEFAULT_SUBJECT_COLOR,
  getPillContainerStyle,
  getStatusBadgeStyle,
} from '../utils/colors';
import {
  formatLocalDate,
  formatWeekdayShort,
  getMonthGridWeeks,
  parseLocalDate,
} from '../utils/time';
import {
  attachTouchScrollLock,
  consumeSuppressedClick,
  startPointerDrag,
} from '../utils/pointerDrag';
import { usePeriodSwipe } from '../utils/periodSwipe';
import { useTheme } from '../utils/theme';
import type {
  TimelineCreateRequest,
  TimelineEditRequest,
  TimelineSessionUpdateRequest,
} from './HorizontalTimeline';

interface MonthViewProps {
  anchorDate: Date;
  todayStr: string;
  weekStartsOn: 0 | 1;
  targetPercentage: number;
  sessionsByDate: Map<string, Session[]>;
  dailyStatsMap: Map<string, DailyAttendanceStats>;
  subjectMap: Map<string, Subject>;
  statusMap: Map<string, Status>;
  slotTypes: SlotType[];
  activeSemester?: Semester | null;
  editingSessionId?: string | null;
  popoverOpen?: boolean;
  pendingSuggestionsByDate?: Map<string, number>;
  onRequestCreate: (req: TimelineCreateRequest) => void;
  onRequestEdit: (req: TimelineEditRequest) => void;
  onUpdateSessionDate: (req: TimelineSessionUpdateRequest) => void | Promise<void>;
  onOpenWeekForDate: (date: Date) => void;
  onPrevPeriod?: () => void;
  onNextPeriod?: () => void;
  onOverflowOpenChange?: (open: boolean) => void;
  closeOverflowSignal?: number;
  tourBottomPadding?: boolean;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function MonthView({
  anchorDate,
  todayStr,
  weekStartsOn,
  targetPercentage,
  sessionsByDate,
  dailyStatsMap,
  subjectMap,
  statusMap,
  slotTypes,
  activeSemester,
  editingSessionId,
  popoverOpen,
  pendingSuggestionsByDate,
  onRequestCreate,
  onRequestEdit,
  onUpdateSessionDate,
  onOpenWeekForDate,
  onPrevPeriod,
  onNextPeriod,
  onOverflowOpenChange,
  closeOverflowSignal = 0,
  tourBottomPadding = false,
}: MonthViewProps) {
  const year = anchorDate.getFullYear();
  const month = anchorDate.getMonth();
  const anchorStr = formatLocalDate(anchorDate);
  const monthKey = `${year}-${String(month + 1).padStart(2, '0')}`;
  const monthTransition = usePeriodTransition(monthKey);
  const summarySwipeHandlers = usePeriodSwipe({
    onPrevPeriod,
    onNextPeriod,
  });
  const { isDark } = useTheme();

  const [overflowDay, setOverflowDay] = useState<{
    dateStr: string;
    anchorRect: { left: number; top: number };
  } | null>(null);
  const [dragState, setDragState] = useState<{
    sessionId: string;
    targetDate: string;
    isDuplicate: boolean;
    isTouch: boolean;
    clientX: number;
    clientY: number;
    pillWidth: number;
    subjectName: string;
    subjectColor: string;
    statusLabel: string;
    statusColor: string;
    statusCategory: StatusCategory;
  } | null>(null);

  const rootRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const touchDragActiveRef = useRef(false);
  const cellRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const cleanupDragRef = useRef<(() => void) | null>(null);
  const suppressClickUntilRef = useRef(0);

  useEffect(() => {
    const detachTouchLock = attachTouchScrollLock(rootRef.current, touchDragActiveRef);
    return () => {
      detachTouchLock();
      cleanupDragRef.current?.();
    };
  }, []);

  useEffect(() => {
    setOverflowDay(null);
  }, [year, month]);

  useEffect(() => {
    if (popoverOpen) {
      setOverflowDay(null);
    }
  }, [popoverOpen]);

  useEffect(() => {
    if (!overflowDay) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOverflowDay(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [overflowDay]);

  useEffect(() => {
    onOverflowOpenChange?.(Boolean(overflowDay));
  }, [overflowDay, onOverflowOpenChange]);

  useEffect(() => {
    if (closeOverflowSignal > 0) {
      setOverflowDay(null);
    }
  }, [closeOverflowSignal]);

  const weeks = useMemo(
    () => getMonthGridWeeks(year, month, weekStartsOn),
    [year, month, weekStartsOn]
  );

  const monthSummary = useMemo(
    () => calculateMonthAttendanceSummary(dailyStatsMap, year, month),
    [dailyStatsMap, year, month]
  );

  const weekdayHeaders =
    weekStartsOn === 1
      ? ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN']
      : ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

  const maxVisibleSlots = weeks.length >= 6 ? 2 : 3;

  const buildCreateRequest = (
    dateStr: string,
    rect: { left: number; top: number; width: number; height: number }
  ): TimelineCreateRequest => {
    const firstSlot = slotTypes[0];
    return {
      date: dateStr,
      start_time: firstSlot ? firstSlot.start_time : '09:00',
      end_time: firstSlot ? firstSlot.end_time : '10:00',
      slot_type_id: firstSlot?.id ?? null,
      anchorRect: rect,
    };
  };

  const monthGrade = getAttendanceGrade(monthSummary.percentage, targetPercentage, isDark);

  const overflowSessions = useMemo(() => {
    if (!overflowDay) return [];
    const raw = sessionsByDate.get(overflowDay.dateStr) ?? [];
    return [...raw].sort((a, b) => a.start_time.localeCompare(b.start_time));
  }, [overflowDay, sessionsByDate]);

  const overflowStat = overflowDay ? dailyStatsMap.get(overflowDay.dateStr) : undefined;

  const resolveDateFromPoint = (
    clientX: number,
    clientY: number,
    fallbackDate: string
  ): string => {
    for (const [dStr, el] of cellRefs.current.entries()) {
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return dStr;
      }
    }
    return fallbackDate;
  };

  const handleSessionPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    session: Session,
    pillEl: HTMLElement | null
  ) => {
    if (!pillEl) return;

    const pillRect = pillEl.getBoundingClientRect();
    const subject = subjectMap.get(session.subject_id);
    const subjectName = subject?.name ?? 'Subject';
    const subjectColor = subject?.color ?? DEFAULT_SUBJECT_COLOR;
    const status = statusMap.get(session.status_id);
    const statusLabel = status?.label ?? '?';
    const statusColor = status?.color ?? '#1e8e3e';
    const statusCategory = status?.category ?? 'ATTENDED';

    let targetDate = session.date;
    let lastClientX = e.clientX;
    let lastClientY = e.clientY;

    const syncPreview = (
      clientX: number,
      clientY: number,
      duplicate: boolean,
      isTouch: boolean
    ) => {
      if (!isTouch) {
        document.body.style.cursor = duplicate ? 'copy' : 'grabbing';
      }
      setDragState({
        sessionId: session.id,
        targetDate,
        isDuplicate: duplicate,
        isTouch,
        clientX,
        clientY,
        pillWidth: Math.max(110, pillRect.width),
        subjectName,
        subjectColor,
        statusLabel,
        statusColor,
        statusCategory,
      });
    };

    const started = startPointerDrag({
      event: e,
      scrollContainer: scrollContainerRef.current,
      scrollTopInsetPx: 30,
      touchDragActiveRef,
      suppressClickUntilRef,
      cleanupRef: cleanupDragRef,
      onStart: (pt) => {
        lastClientX = pt.clientX;
        lastClientY = pt.clientY;
        syncPreview(pt.clientX, pt.clientY, !pt.isTouch && pt.ctrlKey, pt.isTouch);
      },
      onMove: (pt) => {
        lastClientX = pt.clientX;
        lastClientY = pt.clientY;
        targetDate = resolveDateFromPoint(pt.clientX, pt.clientY, session.date);
        syncPreview(pt.clientX, pt.clientY, !pt.isTouch && pt.ctrlKey, pt.isTouch);
      },
      onModifierChange: (ctrlKey) => {
        syncPreview(lastClientX, lastClientY, ctrlKey, false);
      },
      onCancel: () => {
        setDragState(null);
        setOverflowDay(null);
      },
      onEnd: (pt) => {
        setDragState(null);
        setOverflowDay(null);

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

        const finalDuplicate = !pt.isTouch && pt.ctrlKey;
        const finalTargetDate = resolveDateFromPoint(pt.clientX, pt.clientY, targetDate);
        if (finalDuplicate || finalTargetDate !== session.date) {
          void onUpdateSessionDate({
            session,
            date: finalTargetDate,
            start_time: session.start_time,
            end_time: session.end_time,
            mode: finalDuplicate ? 'duplicate' : 'move',
          });
        }
      },
    });

    if (started) {
      e.stopPropagation();
    }
  };

  return (
    <div
      ref={rootRef}
      data-tour="month-view"
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-gcal-surface rounded-[24px] border border-gcal-border/80 overflow-hidden shadow-[0_1px_2px_rgba(60,64,67,0.08)] touch-callout-none select-none relative"
    >
      {/* Compact Month Attendance Summary Strip */}
      <div
        {...summarySwipeHandlers}
        className="px-4 py-2 border-b border-gcal-borderLight bg-gcal-shell/60 flex items-center justify-between gap-3 flex-wrap shrink-0 touch-pan-y"
      >
        <div className="flex items-center gap-3 flex-wrap text-[12px]">
          <div className="flex items-center gap-2">
            <span className="text-gcal-textMuted font-medium">Month attendance:</span>
            <span
              className="px-2 py-0.5 rounded-full font-semibold tabular-nums"
              style={{
                backgroundColor: monthGrade.pillBgHex,
                color: monthGrade.textHex,
              }}
              title={monthGrade.label}
            >
              {formatPercentage(monthSummary.percentage)}
            </span>
          </div>
          <span className="text-gcal-textMuted tabular-nums">
            {formatPoints(monthSummary.attendedPoints)} / {formatPoints(monthSummary.heldPoints)} pts
          </span>
          <span className="text-gcal-textSubtle tabular-nums">
            · {monthSummary.activeDayCount} active day
            {monthSummary.activeDayCount === 1 ? '' : 's'}
          </span>
          {monthSummary.excludedPoints > 0 && (
            <span className="text-gcal-textSubtle tabular-nums">
              · {formatPoints(monthSummary.excludedPoints)} pts excluded
            </span>
          )}
        </div>

        <span className="hidden md:inline text-[11px] text-gcal-textSubtle">
          {activeSemester
            ? `${activeSemester.name} (${activeSemester.start_date} – ${activeSemester.end_date}) · `
            : ''}
          Click date to log · Drag to move · Ctrl+Drag to duplicate
        </span>
        <span className="md:hidden text-[11px] text-gcal-textSubtle">
          Tap date to log · Hold &amp; drag pill to move
        </span>
      </div>

      {/* Scrollable wrapper for narrow screens */}
      <div
        ref={scrollContainerRef}
        className={`flex-1 min-h-0 overflow-auto gcal-scroll flex flex-col ${
          tourBottomPadding ? 'pb-40 md:pb-24' : ''
        }`}
      >
        <div className="min-w-[680px] flex-1 flex flex-col overflow-x-hidden">
          {/* Weekday Headers */}
          <div className="grid grid-cols-7 border-b border-gcal-border bg-gcal-surface sticky top-0 z-10 shrink-0">
            {weekdayHeaders.map((day) => (
              <div
                key={day}
                className="py-1.5 text-center text-[11px] font-medium tracking-wider text-gcal-textSubtle border-r last:border-r-0 border-gcal-borderLight"
              >
                {day}
              </div>
            ))}
          </div>

          {/* Month Calendar Grid */}
          <div
            key={monthTransition.transitionKey}
            className={`flex-1 grid grid-cols-7 divide-x divide-y divide-gcal-borderLight border-b border-gcal-borderLight ${monthTransition.slideClass}`}
            style={{
              gridTemplateRows: `repeat(${weeks.length}, minmax(108px, 1fr))`,
            }}
          >
            {weeks.flatMap((week) =>
              week.days.map((cell) => {
                const isToday = cell.dateStr === todayStr;
                const isAnchor = cell.dateStr === anchorStr;
                const inSemester = isDateInSemester(cell.dateStr, activeSemester);
                const dayStat = dailyStatsMap.get(cell.dateStr);
                const daySessions = (sessionsByDate.get(cell.dateStr) ?? [])
                  .slice()
                  .sort((a, b) => a.start_time.localeCompare(b.start_time));

                const hasOverflow = daySessions.length > maxVisibleSlots;
                const visibleCount = hasOverflow
                  ? Math.max(1, maxVisibleSlots - 1)
                  : daySessions.length;
                const visibleSessions = daySessions.slice(0, visibleCount);
                const hiddenCount = daySessions.length - visibleSessions.length;

                const pct = dayStat?.percentage ?? null;
                const dayGrade = getAttendanceGrade(pct, targetPercentage, isDark);
                const hasOnlyExcluded =
                  dayStat !== undefined &&
                  dayStat.totalSessionCount > 0 &&
                  pct === null;

                const dayLabel =
                  cell.date.getDate() === 1
                    ? `${MONTH_SHORT[cell.date.getMonth()]} 1`
                    : String(cell.date.getDate());

                const isDropTarget = dragState?.targetDate === cell.dateStr;

                return (
                  <div
                    key={cell.dateStr}
                    ref={(el) => {
                      if (el) {
                        cellRefs.current.set(cell.dateStr, el);
                      } else {
                        cellRefs.current.delete(cell.dateStr);
                      }
                    }}
                    data-date={cell.dateStr}
                    onClick={(e) => {
                      if (consumeSuppressedClick(suppressClickUntilRef)) {
                        return;
                      }
                      setOverflowDay(null);
                      const rect = e.currentTarget.getBoundingClientRect();
                      onRequestCreate(
                        buildCreateRequest(cell.dateStr, {
                          left: rect.left,
                          top: rect.top,
                          width: rect.width,
                          height: rect.height,
                        })
                      );
                    }}
                    title={
                      !inSemester && activeSemester
                        ? `Outside ${activeSemester.name} (${activeSemester.start_date} – ${activeSemester.end_date}) — Click to log`
                        : `Click to log session on ${cell.dateStr}`
                    }
                    className={`group/cell relative flex flex-col p-1.5 cursor-pointer transition-colors min-h-[108px] ${
                      isDropTarget
                        ? dragState?.isDuplicate
                          ? 'ring-2 ring-inset ring-gcal-green bg-gcal-greenBg/55'
                          : 'ring-2 ring-inset ring-gcal-blue bg-gcal-blueTint/25'
                        : !inSemester
                          ? 'bg-gcal-shell/85 opacity-75 hover:opacity-100 hover:bg-gcal-hover/40'
                          : isToday
                            ? 'bg-gcal-todayBg/85 hover:bg-gcal-todayBg'
                            : !cell.inMonth
                              ? 'bg-gcal-shell/55 hover:bg-gcal-hover/40'
                              : isAnchor
                                ? 'bg-gcal-subtleTint hover:bg-gcal-hover/40'
                                : 'bg-gcal-surface hover:bg-gcal-shell/70'
                    }`}
                  >
                    {/* Cell Top Bar: Day Number + Daily Attendance % */}
                    <div className="flex items-center justify-between gap-1 mb-1 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenWeekForDate(cell.date);
                        }}
                        title={`Open week timeline for ${cell.dateStr}`}
                        aria-label={`Open week timeline for ${cell.dateStr}`}
                        className={`h-6 min-w-[24px] px-1.5 rounded-full inline-flex items-center justify-center text-[12px] tabular-nums transition-colors ${
                          isToday
                            ? 'bg-gcal-blue text-gcal-onBlue font-semibold hover:bg-gcal-blueBright'
                            : isAnchor
                              ? 'bg-gcal-blueTint text-gcal-blue font-semibold hover:bg-gcal-blueTint/80'
                              : cell.inMonth
                                ? 'text-gcal-text font-medium hover:bg-gcal-hover'
                                : 'text-gcal-textSubtle hover:bg-gcal-hover'
                        }`}
                      >
                        {dayLabel}
                      </button>

                      <div className="flex items-center gap-1 min-w-0">
                        {(pendingSuggestionsByDate?.get(cell.dateStr) ?? 0) > 0 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOverflowDay(null);
                              onOpenWeekForDate(cell.date);
                            }}
                            title={`${pendingSuggestionsByDate!.get(cell.dateStr)} room suggestion${
                              pendingSuggestionsByDate!.get(cell.dateStr) === 1 ? '' : 's'
                            } — Open week timeline to review`}
                            className="px-1.5 py-[2px] rounded-full text-[10px] font-medium tabular-nums leading-none border border-dashed border-gcal-blue/60 bg-gcal-blueTint/50 text-gcal-blue hover:bg-gcal-blueTint shrink-0"
                          >
                            +{pendingSuggestionsByDate!.get(cell.dateStr)} sug
                          </button>
                        )}
                        {pct !== null ? (
                          <span
                            title={`${formatPoints(dayStat!.attendedPoints)} / ${formatPoints(
                              dayStat!.heldPoints
                            )} pts attended on ${cell.dateStr} (${dayGrade.label})`}
                            className="px-1.5 py-[2px] rounded-full text-[11px] font-semibold tabular-nums leading-none border"
                            style={{
                              backgroundColor: dayGrade.pillBgHex,
                              color: dayGrade.textHex,
                              borderColor: dayGrade.pillBorderHex,
                            }}
                          >
                            {formatPercentage(pct)}
                          </span>
                        ) : hasOnlyExcluded ? (
                          <span
                            title={`All ${dayStat!.totalSessionCount} session${
                              dayStat!.totalSessionCount === 1 ? '' : 's'
                            } excluded from attendance %`}
                            className="px-1.5 py-[2px] rounded-full text-[10px] font-medium tabular-nums leading-none bg-gcal-surfaceAlt text-gcal-textSubtle border border-gcal-borderLight"
                          >
                            Excl
                          </span>
                        ) : null}

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setOverflowDay(null);
                            const rect = e.currentTarget.getBoundingClientRect();
                            onRequestCreate(
                              buildCreateRequest(cell.dateStr, {
                                left: rect.left,
                                top: rect.top,
                                width: rect.width,
                                height: rect.height,
                              })
                            );
                          }}
                          title={`Log session on ${cell.dateStr}`}
                          aria-label={`Log session on ${cell.dateStr}`}
                          className="opacity-0 group-hover/cell:opacity-100 focus:opacity-100 w-5 h-5 rounded-full bg-gcal-surface border border-gcal-border text-gcal-blue hover:bg-gcal-blueTint flex items-center justify-center transition-opacity shrink-0"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    {/* Subtle Daily Attendance Progress Bar */}
                    {pct !== null && (
                      <div className="h-[2px] w-full rounded-full bg-gcal-borderLight overflow-hidden mb-1 shrink-0">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${Math.min(100, pct)}%`,
                            backgroundColor: dayGrade.barHex,
                          }}
                        />
                      </div>
                    )}

                    {/* Compact Session Pills */}
                    <div className="flex-1 min-h-0 flex flex-col gap-1 overflow-hidden">
                      {visibleSessions.map((session) => {
                        const subject = subjectMap.get(session.subject_id);
                        const status = statusMap.get(session.status_id);
                        const subjectColor = subject?.color ?? DEFAULT_SUBJECT_COLOR;
                        const statusColor = status?.color ?? '#1e8e3e';
                        const statusCategory = status?.category ?? 'ATTENDED';
                        const excludedBySubj = isSessionExcludedBySubject(
                          session.date,
                          subject
                        );
                        const isEditingThis = editingSessionId === session.id;
                        const isBeingMoved =
                          dragState?.sessionId === session.id && !dragState.isDuplicate;

                        return (
                          <div
                            key={session.id}
                            data-session-id={session.id}
                            role="button"
                            tabIndex={0}
                            onPointerDown={(e) =>
                              handleSessionPointerDown(e, session, e.currentTarget)
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              if (consumeSuppressedClick(suppressClickUntilRef)) {
                                return;
                              }
                              setOverflowDay(null);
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
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                e.stopPropagation();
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
                            title={`${subject?.name ?? 'Subject'} • ${status?.label ?? '?'} (${
                              session.start_time
                            }–${session.end_time}, ${formatPoints(session.points)} pt)${
                              session.recurrence_id ? ' • Repeating' : ''
                            } — Drag to move · Ctrl+Drag to duplicate${
                              excludedBySubj ? ' [Excluded by disabled subject]' : ''
                            }${session.note ? ` — ${session.note}` : ''}`}
                            className={`relative rounded-[5px] pl-2 pr-1.5 py-[3px] flex items-center justify-between gap-1 overflow-hidden text-left transition-all hover:brightness-[0.97] dark:hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-gcal-blue cursor-grab active:cursor-grabbing ${
                              isEditingThis ? 'ring-2 ring-gcal-blue' : ''
                            } ${
                              isBeingMoved
                                ? 'opacity-30'
                                : excludedBySubj
                                  ? 'opacity-50'
                                  : statusCategory === 'EXCLUDED'
                                    ? 'opacity-75'
                                    : ''
                            }`}
                            style={getPillContainerStyle(
                              subjectColor,
                              statusColor,
                              statusCategory,
                              isDark
                            )}
                          >
                            <span
                              className="absolute inset-y-0 left-0 w-[4px] pointer-events-none"
                              style={{ backgroundColor: statusColor }}
                            />
                            <span className="text-[11px] font-medium text-gcal-text truncate leading-tight">
                              {subject?.name ?? 'Subject'}
                            </span>
                            <div className="flex items-center gap-0.5 shrink-0">
                              {session.recurrence_id && (
                                <Repeat
                                  className="w-2.5 h-2.5 text-gcal-textSubtle"
                                  aria-label="Repeating session"
                                />
                              )}
                              <span
                                className="text-[9px] font-semibold px-1 py-[1px] rounded leading-tight"
                                style={getStatusBadgeStyle(statusColor, statusCategory, isDark)}
                              >
                                {status?.label ?? '?'}
                              </span>
                            </div>
                          </div>
                        );
                      })}

                      {hiddenCount > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            const cellRect = e.currentTarget
                              .closest('[data-date]')
                              ?.getBoundingClientRect();
                            setOverflowDay({
                              dateStr: cell.dateStr,
                              anchorRect: cellRect
                                ? {
                                    left: Math.min(
                                      window.innerWidth - 310,
                                      Math.max(12, cellRect.left)
                                    ),
                                    top: Math.min(
                                      window.innerHeight - 340,
                                      Math.max(72, cellRect.top)
                                    ),
                                  }
                                : { left: 120, top: 120 },
                            });
                          }}
                          className="text-left px-1.5 py-0.5 rounded text-[11px] font-medium text-gcal-textMuted hover:bg-gcal-hover transition-colors shrink-0"
                        >
                          +{hiddenCount} more
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Google Calendar-style "+N more" Day Overflow Popover */}
      {overflowDay && (
        <>
          <div
            className={`fixed inset-0 z-30 ${dragState ? 'pointer-events-none' : ''}`}
            onClick={() => setOverflowDay(null)}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label={`Sessions on ${overflowDay.dateStr}`}
            style={{
              left: `${overflowDay.anchorRect.left}px`,
              top: `${overflowDay.anchorRect.top}px`,
            }}
            className={`fixed z-40 w-[min(290px,calc(100vw-24px))] max-h-[340px] flex flex-col rounded-[20px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.06] dark:ring-white/10 overflow-hidden transition-opacity ${
              dragState ? 'opacity-0 pointer-events-none' : ''
            }`}
          >
            <div className="px-4 pt-3 pb-2 border-b border-gcal-borderLight flex items-center justify-between gap-2 bg-gcal-shell/60">
              <div>
                <div className="text-[11px] font-medium uppercase tracking-wider text-gcal-textSubtle">
                  {formatWeekdayShort(parseLocalDate(overflowDay.dateStr))}
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[18px] font-normal text-gcal-text tabular-nums">
                    {parseLocalDate(overflowDay.dateStr).getDate()}{' '}
                    {MONTH_SHORT[parseLocalDate(overflowDay.dateStr).getMonth()]}
                  </span>
                  {overflowStat && overflowStat.percentage !== null && (() => {
                    const overflowGrade = getAttendanceGrade(
                      overflowStat.percentage,
                      targetPercentage,
                      isDark
                    );
                    return (
                      <span
                        className="px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums"
                        style={{
                          backgroundColor: overflowGrade.pillBgHex,
                          color: overflowGrade.textHex,
                        }}
                      >
                        {formatPercentage(overflowStat.percentage)} ·{' '}
                        {formatPoints(overflowStat.attendedPoints)}/
                        {formatPoints(overflowStat.heldPoints)}
                      </span>
                    );
                  })()}
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const targetDate = parseLocalDate(overflowDay.dateStr);
                    setOverflowDay(null);
                    onOpenWeekForDate(targetDate);
                  }}
                  title="Open in Week Timeline"
                  aria-label="Open in Week Timeline"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
                >
                  <CalendarRange className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setOverflowDay(null)}
                  aria-label="Close"
                  className="w-7 h-7 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto gcal-scroll p-2.5 space-y-1.5">
              {overflowSessions.map((session) => {
                const subject = subjectMap.get(session.subject_id);
                const status = statusMap.get(session.status_id);
                const subjectColor = subject?.color ?? DEFAULT_SUBJECT_COLOR;
                const statusColor = status?.color ?? '#1e8e3e';
                const statusCategory = status?.category ?? 'ATTENDED';
                const excludedBySubj = isSessionExcludedBySubject(session.date, subject);

                return (
                  <button
                    key={session.id}
                    type="button"
                    data-session-id={session.id}
                    onPointerDown={(e) =>
                      handleSessionPointerDown(e, session, e.currentTarget)
                    }
                    onClick={(e) => {
                      if (consumeSuppressedClick(suppressClickUntilRef)) {
                        return;
                      }
                      const rect = e.currentTarget.getBoundingClientRect();
                      setOverflowDay(null);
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
                    className={`w-full relative rounded-[6px] pl-3 pr-2 py-1.5 text-left transition-all hover:brightness-[0.97] dark:hover:brightness-110 ${
                      excludedBySubj
                        ? 'opacity-50'
                        : statusCategory === 'EXCLUDED'
                          ? 'opacity-75'
                          : ''
                    }`}
                    style={getPillContainerStyle(
                      subjectColor,
                      statusColor,
                      statusCategory,
                      isDark
                    )}
                  >
                    <span
                      className="absolute inset-y-0 left-0 w-[4px] pointer-events-none"
                      style={{ backgroundColor: statusColor }}
                    />
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[12px] font-medium text-gcal-text truncate">
                        {subject?.name ?? 'Subject'}
                      </span>
                      <span
                        className="text-[10px] font-semibold px-1.5 py-[1px] rounded shrink-0"
                        style={getStatusBadgeStyle(statusColor, statusCategory, isDark)}
                      >
                        {status?.label ?? '?'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 text-[10px] text-gcal-textMuted tabular-nums mt-0.5">
                      <span>
                        {session.start_time}–{session.end_time} · {formatPoints(session.points)} pt
                      </span>
                      {session.recurrence_id && (
                        <Repeat
                          className="w-2.5 h-2.5 text-gcal-textSubtle shrink-0"
                          aria-label="Repeating session"
                        />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="px-3 py-2 border-t border-gcal-borderLight bg-gcal-shell/40">
              <button
                type="button"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const dateStr = overflowDay.dateStr;
                  setOverflowDay(null);
                  onRequestCreate(
                    buildCreateRequest(dateStr, {
                      left: rect.left,
                      top: rect.top,
                      width: rect.width,
                      height: rect.height,
                    })
                  );
                }}
                className="w-full h-8 rounded-full bg-gcal-blueTint/60 hover:bg-gcal-blueTint text-gcal-blue text-[12px] font-medium inline-flex items-center justify-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Log session
              </button>
            </div>
          </div>
        </>
      )}

      {/* Floating Cursor Ghost while Dragging / Ctrl+Dragging a Pill */}
      {dragState && (
        <div
          style={{
            left: `${Math.max(8, Math.min(window.innerWidth - dragState.pillWidth - 8, dragState.clientX - dragState.pillWidth / 2))}px`,
            top: `${Math.max(8, Math.min(window.innerHeight - 40, dragState.clientY - (dragState.isTouch ? 48 : 14)))}px`,
            width: `${dragState.pillWidth}px`,
            ...getPillContainerStyle(
              dragState.subjectColor,
              dragState.statusColor,
              dragState.statusCategory,
              isDark
            ),
          }}
          className={`fixed z-50 pointer-events-none rounded-[6px] pl-2.5 pr-1.5 py-1 flex items-center justify-between gap-1 shadow-gcal-event-active ${
            dragState.isDuplicate ? 'ring-2 ring-[#0b8043]/80 dark:ring-[#81c995]/80' : ''
          }`}
        >
          <span
            className="absolute inset-y-0 left-0 w-[4px]"
            style={{ backgroundColor: dragState.statusColor }}
          />
          <span className="text-[11px] font-medium text-gcal-text truncate leading-tight">
            {dragState.subjectName}
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <span
              className="text-[9px] font-semibold px-1 py-[1px] rounded leading-tight"
              style={getStatusBadgeStyle(dragState.statusColor, dragState.statusCategory, isDark)}
            >
              {dragState.statusLabel}
            </span>
            {dragState.isDuplicate && (
              <span className="px-1.5 py-[1px] rounded-full bg-[#0b8043] dark:bg-[#1e8e3e] text-white text-[9px] font-semibold leading-tight">
                + Copy
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
