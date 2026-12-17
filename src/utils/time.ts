import type { Session, SlotType, WeightingMode } from '../types';

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Formats a local Date into YYYY-MM-DD without UTC timezone shift. */
export function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  return `${y}-${m}-${d}`;
}

/** Parses YYYY-MM-DD into a local Date at midnight. */
export function parseLocalDate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function addDays(date: Date, days: number): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  copy.setDate(copy.getDate() + days);
  return copy;
}

export function addMonths(date: Date, months: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + months, 1);
}

/** Shifts a date by N months while keeping the day of month clamped to the target month length. */
export function shiftMonths(date: Date, months: number): Date {
  const targetStart = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const maxDay = new Date(targetStart.getFullYear(), targetStart.getMonth() + 1, 0).getDate();
  return new Date(
    targetStart.getFullYear(),
    targetStart.getMonth(),
    Math.min(date.getDate(), maxDay)
  );
}

export function startOfWeek(date: Date, weekStartsOn: 0 | 1 = 0): Date {
  const copy = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const day = copy.getDay();
  const diff = (day - weekStartsOn + 7) % 7;
  copy.setDate(copy.getDate() - diff);
  return copy;
}

export function getWeekDates(anchorDate: Date, weekStartsOn: 0 | 1 = 0): Date[] {
  const start = startOfWeek(anchorDate, weekStartsOn);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
}

export function getISOWeekNumber(date: Date): number {
  const temp = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const dayNum = temp.getUTCDay() || 7;
  temp.setUTCDate(temp.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(temp.getUTCFullYear(), 0, 1));
  return Math.ceil(((temp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

export interface MiniCalendarCell {
  date: Date;
  dateStr: string;
  inMonth: boolean;
}

export interface MiniCalendarWeek {
  weekNumber: number;
  days: MiniCalendarCell[];
}

function buildMonthWeeks(
  year: number,
  month: number,
  weekStartsOn: 0 | 1,
  fixedSixRows: boolean
): MiniCalendarWeek[] {
  const firstOfMonth = new Date(year, month, 1);
  const lastOfMonth = new Date(year, month + 1, 0);
  const gridStart = startOfWeek(firstOfMonth, weekStartsOn);
  const weeks: MiniCalendarWeek[] = [];
  const thursdayIndex = weekStartsOn === 1 ? 3 : 4;

  for (let w = 0; w < 6; w++) {
    const weekStart = addDays(gridStart, w * 7);
    if (!fixedSixRows && weekStart > lastOfMonth) break;
    const days: MiniCalendarCell[] = [];
    for (let d = 0; d < 7; d++) {
      const cellDate = addDays(weekStart, d);
      days.push({
        date: cellDate,
        dateStr: formatLocalDate(cellDate),
        inMonth: cellDate.getMonth() === month,
      });
    }
    weeks.push({
      weekNumber: getISOWeekNumber(days[thursdayIndex].date),
      days,
    });
  }

  return weeks;
}

export function getMiniMonthWeeks(
  year: number,
  month: number,
  weekStartsOn: 0 | 1 = 0
): MiniCalendarWeek[] {
  return buildMonthWeeks(year, month, weekStartsOn, true);
}

/** Returns only the 4-6 calendar weeks needed to display the given month (Google Calendar month grid). */
export function getMonthGridWeeks(
  year: number,
  month: number,
  weekStartsOn: 0 | 1 = 0
): MiniCalendarWeek[] {
  return buildMonthWeeks(year, month, weekStartsOn, false);
}

export function parseTimeToMinutes(timeStr: string): number {
  const [hStr, mStr] = timeStr.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

export function minutesToTime(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60 - 1, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${pad2(h)}:${pad2(m)}`;
}

export function snapMinutes(
  rawMinutes: number,
  step = 15,
  mode: 'floor' | 'round' = 'floor'
): number {
  if (mode === 'round') {
    return Math.round(rawMinutes / step) * step;
  }
  return Math.floor(rawMinutes / step) * step;
}

export function computeDragRange(
  anchorMinutes: number,
  currentMinutes: number,
  minBoundMinutes: number,
  maxBoundMinutes: number,
  step = 15
): { startMinutes: number; endMinutes: number } {
  const clampedAnchor = Math.max(
    minBoundMinutes,
    Math.min(maxBoundMinutes - step, anchorMinutes)
  );
  const clampedCurrent = Math.max(
    minBoundMinutes,
    Math.min(maxBoundMinutes, currentMinutes)
  );

  let startMinutes = Math.min(clampedAnchor, clampedCurrent);
  let endMinutes = Math.max(clampedAnchor, clampedCurrent);

  if (endMinutes - startMinutes < step) {
    if (clampedCurrent >= clampedAnchor) {
      endMinutes = Math.min(maxBoundMinutes, startMinutes + step);
    } else {
      startMinutes = Math.max(minBoundMinutes, endMinutes - step);
    }
  }

  return { startMinutes, endMinutes };
}

export function formatDurationCompact(startMinutes: number, endMinutes: number): string {
  const diff = Math.max(0, endMinutes - startMinutes);
  const hrs = Math.floor(diff / 60);
  const mins = diff % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${mins}m`;
}

export function computeMovedSessionTimes(
  origStartMin: number,
  origEndMin: number,
  newStartRawMin: number,
  minBoundMinutes: number,
  maxBoundMinutes: number,
  step = 15
): { startMinutes: number; endMinutes: number } {
  const duration = Math.max(step, origEndMin - origStartMin);
  const snapped = snapMinutes(newStartRawMin, step, 'round');
  const maxStart = Math.max(minBoundMinutes, maxBoundMinutes - duration);
  const startMinutes = Math.max(minBoundMinutes, Math.min(maxStart, snapped));
  const endMinutes = Math.min(maxBoundMinutes, startMinutes + duration);
  return { startMinutes, endMinutes };
}

export function computeResizedSessionTimes(
  edge: 'start' | 'end',
  origStartMin: number,
  origEndMin: number,
  newEdgeRawMin: number,
  minBoundMinutes: number,
  maxBoundMinutes: number,
  step = 15
): { startMinutes: number; endMinutes: number } {
  const snapped = snapMinutes(newEdgeRawMin, step, 'round');
  if (edge === 'start') {
    const startMinutes = Math.max(
      minBoundMinutes,
      Math.min(origEndMin - step, snapped)
    );
    return { startMinutes, endMinutes: origEndMin };
  }
  const endMinutes = Math.min(
    maxBoundMinutes,
    Math.max(origStartMin + step, snapped)
  );
  return { startMinutes: origStartMin, endMinutes };
}

export function computePointsAfterSessionUpdate(
  session: Pick<Session, 'start_time' | 'end_time' | 'points'>,
  newStartTime: string,
  newEndTime: string,
  mode: 'move' | 'resize' | 'duplicate',
  previousSlotType?: SlotType,
  matchedSlotType?: SlotType
): number {
  if (mode === 'move' || mode === 'duplicate') {
    return session.points;
  }

  // On resize: keep fixed 1pt slots fixed, and keep manually-overridden points untouched
  if (
    previousSlotType?.weighting_mode === 'FIXED' ||
    matchedSlotType?.weighting_mode === 'FIXED'
  ) {
    return session.points;
  }

  const oldHours = computeDurationHours(session.start_time, session.end_time);
  if (Math.abs(session.points - oldHours) < 0.01) {
    const newHours = computeDurationHours(newStartTime, newEndTime);
    return newHours > 0 ? newHours : session.points;
  }

  return session.points;
}

export function computeDurationHours(startTime: string, endTime: string): number {
  const start = parseTimeToMinutes(startTime);
  const end = parseTimeToMinutes(endTime);
  if (end <= start) return 0;
  return Math.round(((end - start) / 60) * 100) / 100;
}

export function isLabSubjectName(subjectName?: string | null): boolean {
  if (!subjectName) return false;
  return /(?:^|[^a-z0-9])lab(?:$|[^a-z0-9])/i.test(subjectName.trim());
}

export function getDefaultWeightModeForSubject(subjectName?: string | null): WeightingMode {
  return isLabSubjectName(subjectName) ? 'FIXED' : 'PER_HOUR';
}

export function computeDefaultPoints(
  weightingMode: WeightingMode,
  startTime: string,
  endTime: string
): number {
  if (weightingMode === 'FIXED') return 1;
  const hours = computeDurationHours(startTime, endTime);
  return hours > 0 ? hours : 1;
}

export function findMatchingSlotType(
  slotTypes: SlotType[],
  clickedMinutes: number
): SlotType | undefined {
  return slotTypes.find((slot) => {
    const start = parseTimeToMinutes(slot.start_time);
    const end = parseTimeToMinutes(slot.end_time);
    return clickedMinutes >= start && clickedMinutes < end;
  });
}

export interface PackedSession {
  session: Session;
  lane: number;
  laneCount: number;
  startMinutes: number;
  endMinutes: number;
}

export interface PackedInterval<T> {
  item: T;
  lane: number;
  laneCount: number;
  startMinutes: number;
  endMinutes: number;
}

/**
 * Packs overlapping time intervals within a single day row into non-overlapping horizontal lanes.
 */
export function packTimeIntervals<T>(
  items: readonly T[],
  getRange: (item: T) => { start_time: string; end_time: string }
): PackedInterval<T>[] {
  if (items.length === 0) return [];

  const sorted = [...items]
    .map((item) => {
      const range = getRange(item);
      const startMinutes = parseTimeToMinutes(range.start_time);
      const rawEnd = parseTimeToMinutes(range.end_time);
      const endMinutes = rawEnd > startMinutes ? rawEnd : startMinutes + 30;
      return { item, startMinutes, endMinutes };
    })
    .sort((a, b) => a.startMinutes - b.startMinutes || b.endMinutes - a.endMinutes);

  // Connected overlap clusters share the same laneCount
  const result: PackedInterval<T>[] = [];
  let cluster: typeof sorted = [];
  let clusterEnd = -1;

  const flushCluster = () => {
    if (cluster.length === 0) return;
    const laneEnds: number[] = [];
    const assigned: { item: (typeof sorted)[number]; lane: number }[] = [];

    for (const entry of cluster) {
      let laneIdx = laneEnds.findIndex((end) => end <= entry.startMinutes);
      if (laneIdx === -1) {
        laneIdx = laneEnds.length;
        laneEnds.push(entry.endMinutes);
      } else {
        laneEnds[laneIdx] = entry.endMinutes;
      }
      assigned.push({ item: entry, lane: laneIdx });
    }

    const laneCount = laneEnds.length;
    for (const { item: entry, lane } of assigned) {
      result.push({
        item: entry.item,
        lane,
        laneCount,
        startMinutes: entry.startMinutes,
        endMinutes: entry.endMinutes,
      });
    }
  };

  for (const entry of sorted) {
    if (cluster.length === 0 || entry.startMinutes < clusterEnd) {
      cluster.push(entry);
      clusterEnd = Math.max(clusterEnd, entry.endMinutes);
    } else {
      flushCluster();
      cluster = [entry];
      clusterEnd = entry.endMinutes;
    }
  }
  flushCluster();

  return result;
}

/**
 * Packs overlapping sessions within a single day row into non-overlapping horizontal lanes
 * so concurrent entries stack cleanly like Google Calendar events.
 */
export function packDaySessions(sessions: Session[]): PackedSession[] {
  return packTimeIntervals(sessions, (s) => s).map((entry) => ({
    session: entry.item,
    lane: entry.lane,
    laneCount: entry.laneCount,
    startMinutes: entry.startMinutes,
    endMinutes: entry.endMinutes,
  }));
}

const WEEKDAY_SHORT = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function formatWeekdayShort(date: Date): string {
  return WEEKDAY_SHORT[date.getDay()];
}

export function formatMonthYear(date: Date): string {
  return `${MONTH_NAMES[date.getMonth()]} ${date.getFullYear()}`;
}

export function formatShortDateLabel(dateStr: string): string {
  const date = parseLocalDate(dateStr);
  return `${date.getDate()} ${MONTH_NAMES[date.getMonth()].slice(0, 3)}`;
}

export function formatWeekRangeTitle(weekDates: Date[]): string {
  if (weekDates.length === 0) return '';
  const first = weekDates[0];
  const last = weekDates[weekDates.length - 1];
  if (first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear()) {
    return `${MONTH_NAMES[first.getMonth()]} ${first.getFullYear()}`;
  }
  if (first.getFullYear() === last.getFullYear()) {
    return `${MONTH_NAMES[first.getMonth()].slice(0, 3)} – ${MONTH_NAMES[last.getMonth()].slice(0, 3)} ${last.getFullYear()}`;
  }
  return `${MONTH_NAMES[first.getMonth()].slice(0, 3)} ${first.getFullYear()} – ${MONTH_NAMES[last.getMonth()].slice(0, 3)} ${last.getFullYear()}`;
}

