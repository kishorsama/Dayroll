import type { RecurrenceRule, Semester, Session } from '../types';
import {
  addDays,
  addMonths,
  formatLocalDate,
  formatShortDateLabel,
  parseLocalDate,
  shiftMonths,
  startOfWeek,
} from './time';

export const MAX_RECURRENCE_OCCURRENCES = 180;
export const DEFAULT_NEVER_HORIZON_MONTHS = 6;
export const DEFAULT_COUNT_OCCURRENCES = 13;

export type RepeatPresetKey =
  | 'NONE'
  | 'DAILY'
  | 'WEEKLY_DAY'
  | 'MONTHLY_ORDINAL'
  | 'WEEKDAYS'
  | 'CUSTOM';

export const WEEKDAY_FULL = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const WEEKDAY_INITIAL = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;

const ORDINALS = ['first', 'second', 'third', 'fourth'] as const;

export function getOrdinalWeekdayInfo(dateStr: string): {
  weekday: number;
  weekdayName: string;
  dayOfMonth: number;
  ordinalIndex: number;
  ordinalLabel: string;
  isLast: boolean;
} {
  const date = parseLocalDate(dateStr);
  const weekday = date.getDay();
  const dayOfMonth = date.getDate();
  const ordinalIndex = Math.floor((dayOfMonth - 1) / 7);
  const isLast = ordinalIndex >= 4;
  return {
    weekday,
    weekdayName: WEEKDAY_FULL[weekday],
    dayOfMonth,
    ordinalIndex,
    ordinalLabel: isLast ? 'last' : ORDINALS[ordinalIndex],
    isLast,
  };
}

export function getRepeatPresetOptions(
  dateStr: string
): { key: RepeatPresetKey; label: string }[] {
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
  const info = valid ? getOrdinalWeekdayInfo(dateStr) : null;
  return [
    { key: 'NONE', label: 'Does not repeat' },
    { key: 'DAILY', label: 'Daily' },
    {
      key: 'WEEKLY_DAY',
      label: info ? `Weekly on ${info.weekdayName}` : 'Weekly',
    },
    {
      key: 'MONTHLY_ORDINAL',
      label: info
        ? `Monthly on the ${info.ordinalLabel} ${info.weekdayName}`
        : 'Monthly',
    },
    { key: 'WEEKDAYS', label: 'Every weekday (Monday to Friday)' },
    { key: 'CUSTOM', label: 'Custom...' },
  ];
}

export function buildRuleFromPreset(
  preset: RepeatPresetKey,
  startDate: string
): RecurrenceRule | null {
  if (preset === 'NONE') return null;
  const weekday = /^\d{4}-\d{2}-\d{2}$/.test(startDate)
    ? parseLocalDate(startDate).getDay()
    : 1;

  switch (preset) {
    case 'DAILY':
      return { frequency: 'DAILY', interval: 1, endType: 'NEVER' };
    case 'WEEKLY_DAY':
      return {
        frequency: 'WEEKLY',
        interval: 1,
        weekdays: [weekday],
        endType: 'NEVER',
      };
    case 'MONTHLY_ORDINAL':
      return {
        frequency: 'MONTHLY',
        interval: 1,
        monthlyMode: 'ORDINAL_WEEKDAY',
        endType: 'NEVER',
      };
    case 'WEEKDAYS':
      return {
        frequency: 'WEEKLY',
        interval: 1,
        weekdays: [1, 2, 3, 4, 5],
        endType: 'NEVER',
      };
    case 'CUSTOM':
      return {
        frequency: 'WEEKLY',
        interval: 1,
        weekdays: [weekday],
        endType: 'NEVER',
      };
  }
}

export function inferPresetFromRule(
  rule: RecurrenceRule | null | undefined,
  startDate: string
): RepeatPresetKey {
  if (!rule) return 'NONE';
  if (rule.endType !== 'NEVER' || rule.interval !== 1) return 'CUSTOM';

  if (rule.frequency === 'DAILY') return 'DAILY';

  if (rule.frequency === 'WEEKLY') {
    const days = [...(rule.weekdays ?? [])].sort((a, b) => a - b);
    if (
      days.length === 5 &&
      days[0] === 1 &&
      days[1] === 2 &&
      days[2] === 3 &&
      days[3] === 4 &&
      days[4] === 5
    ) {
      return 'WEEKDAYS';
    }
    const startDay = /^\d{4}-\d{2}-\d{2}$/.test(startDate)
      ? parseLocalDate(startDate).getDay()
      : -1;
    if (days.length === 1 && days[0] === startDay) {
      return 'WEEKLY_DAY';
    }
    return 'CUSTOM';
  }

  if (rule.frequency === 'MONTHLY' && rule.monthlyMode === 'ORDINAL_WEEKDAY') {
    return 'MONTHLY_ORDINAL';
  }

  return 'CUSTOM';
}

export function resolveRecurrenceEndBound(
  startDate: string,
  rule: RecurrenceRule,
  targetSemester?: Pick<Semester, 'start_date' | 'end_date'> | null
): { maxEndDate: string; boundedBySemester: boolean } {
  if (rule.endType === 'DATE') {
    return {
      maxEndDate: rule.endDate && rule.endDate >= startDate ? rule.endDate : startDate,
      boundedBySemester: false,
    };
  }
  if (rule.endType === 'COUNT') {
    const start = parseLocalDate(startDate);
    return {
      maxEndDate: formatLocalDate(shiftMonths(start, 60)),
      boundedBySemester: false,
    };
  }
  if (
    targetSemester &&
    targetSemester.end_date >= startDate &&
    targetSemester.start_date <= startDate
  ) {
    return {
      maxEndDate: targetSemester.end_date,
      boundedBySemester: true,
    };
  }
  const horizon = shiftMonths(parseLocalDate(startDate), DEFAULT_NEVER_HORIZON_MONTHS);
  return {
    maxEndDate: formatLocalDate(horizon),
    boundedBySemester: false,
  };
}

function resolveMonthlyOccurrenceDate(
  targetYear: number,
  targetMonth: number,
  startDay: number,
  monthlyMode: RecurrenceRule['monthlyMode'],
  ordinalInfo: ReturnType<typeof getOrdinalWeekdayInfo>
): string {
  const daysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  if (monthlyMode !== 'ORDINAL_WEEKDAY') {
    const clampedDay = Math.min(startDay, daysInMonth);
    return formatLocalDate(new Date(targetYear, targetMonth, clampedDay));
  }

  if (ordinalInfo.isLast) {
    const lastDate = new Date(targetYear, targetMonth, daysInMonth);
    const diff = (lastDate.getDay() - ordinalInfo.weekday + 7) % 7;
    return formatLocalDate(new Date(targetYear, targetMonth, daysInMonth - diff));
  }

  const firstOfMonth = new Date(targetYear, targetMonth, 1);
  const firstMatchOffset = (ordinalInfo.weekday - firstOfMonth.getDay() + 7) % 7;
  const targetDay = 1 + firstMatchOffset + ordinalInfo.ordinalIndex * 7;
  return formatLocalDate(
    new Date(targetYear, targetMonth, Math.min(targetDay, daysInMonth))
  );
}

/**
 * Expands a RecurrenceRule into sorted YYYY-MM-DD occurrence dates starting at or after `startDate`.
 */
export function expandRecurrenceDates(
  startDate: string,
  rule: RecurrenceRule,
  targetSemester?: Pick<Semester, 'start_date' | 'end_date'> | null,
  maxOccurrences = MAX_RECURRENCE_OCCURRENCES
): string[] {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate)) return [];

  const interval = Math.max(1, Math.min(52, Math.floor(rule.interval || 1)));
  const cap =
    rule.endType === 'COUNT'
      ? Math.max(1, Math.min(maxOccurrences, Math.floor(rule.count || 1)))
      : maxOccurrences;
  const { maxEndDate } = resolveRecurrenceEndBound(startDate, rule, targetSemester);
  if (maxEndDate < startDate) return [];

  const startObj = parseLocalDate(startDate);
  const results: string[] = [];

  if (rule.frequency === 'DAILY') {
    for (let step = 0; step < 2000 && results.length < cap; step++) {
      const candidate = formatLocalDate(addDays(startObj, step * interval));
      if (candidate > maxEndDate) break;
      results.push(candidate);
    }
    return results;
  }

  if (rule.frequency === 'WEEKLY') {
    const selectedDays = new Set(
      rule.weekdays && rule.weekdays.length > 0 ? rule.weekdays : [startObj.getDay()]
    );
    const baseWeekStart = startOfWeek(startObj, 0);
    for (let weekIdx = 0; weekIdx < 600 && results.length < cap; weekIdx++) {
      const weekStart = addDays(baseWeekStart, weekIdx * interval * 7);
      for (let d = 0; d < 7 && results.length < cap; d++) {
        const candidateObj = addDays(weekStart, d);
        if (!selectedDays.has(candidateObj.getDay())) continue;
        const candidate = formatLocalDate(candidateObj);
        if (candidate < startDate) continue;
        if (candidate > maxEndDate) return results;
        results.push(candidate);
      }
    }
    return results;
  }

  // MONTHLY
  const ordinalInfo = getOrdinalWeekdayInfo(startDate);
  const baseMonth = new Date(startObj.getFullYear(), startObj.getMonth(), 1);
  for (let mStep = 0; mStep < 240 && results.length < cap; mStep++) {
    const monthDate = addMonths(baseMonth, mStep * interval);
    const candidate = resolveMonthlyOccurrenceDate(
      monthDate.getFullYear(),
      monthDate.getMonth(),
      ordinalInfo.dayOfMonth,
      rule.monthlyMode ?? 'ORDINAL_WEEKDAY',
      ordinalInfo
    );
    if (candidate < startDate) continue;
    if (candidate > maxEndDate) break;
    results.push(candidate);
  }
  return results;
}

export function filterNewOccurrenceDates(
  dates: string[],
  existingSessions: Pick<Session, 'date' | 'start_time' | 'end_time' | 'subject_id'>[],
  target: { start_time: string; end_time: string; subject_id: string }
): { newDates: string[]; skippedCount: number } {
  const occupied = new Set(
    existingSessions
      .filter(
        (s) =>
          s.start_time === target.start_time &&
          s.end_time === target.end_time &&
          s.subject_id === target.subject_id
      )
      .map((s) => s.date)
  );
  const newDates: string[] = [];
  let skippedCount = 0;
  for (const d of dates) {
    if (occupied.has(d)) {
      skippedCount += 1;
    } else {
      newDates.push(d);
    }
  }
  return { newDates, skippedCount };
}

export function formatRecurrenceSummary(
  rule: RecurrenceRule,
  referenceDate: string
): string {
  const interval = Math.max(1, Math.floor(rule.interval || 1));
  const info = /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)
    ? getOrdinalWeekdayInfo(referenceDate)
    : null;

  let base = '';
  if (rule.frequency === 'DAILY') {
    base = interval === 1 ? 'Daily' : `Every ${interval} days`;
  } else if (rule.frequency === 'WEEKLY') {
    const days = [...(rule.weekdays ?? [])].sort((a, b) => a - b);
    if (
      interval === 1 &&
      days.length === 5 &&
      days.join(',') === '1,2,3,4,5'
    ) {
      base = 'Every weekday (Mon–Fri)';
    } else if (interval === 1 && days.length === 1) {
      base = `Weekly on ${WEEKDAY_FULL[days[0]] ?? 'day'}`;
    } else {
      const names = days.map((d) => WEEKDAY_SHORT[d]).filter(Boolean);
      const prefix = interval === 1 ? 'Weekly' : `Every ${interval} weeks`;
      base = names.length > 0 ? `${prefix} on ${names.join(', ')}` : prefix;
    }
  } else {
    const prefix = interval === 1 ? 'Monthly' : `Every ${interval} months`;
    if (rule.monthlyMode === 'DAY_OF_MONTH' && info) {
      base = `${prefix} on day ${info.dayOfMonth}`;
    } else if (info) {
      base = `${prefix} on the ${info.ordinalLabel} ${info.weekdayName}`;
    } else {
      base = prefix;
    }
  }

  if (rule.endType === 'DATE' && rule.endDate) {
    return `${base} · until ${formatShortDateLabel(rule.endDate)}`;
  }
  if (rule.endType === 'COUNT' && rule.count) {
    return `${base} · ${rule.count} times`;
  }
  return base;
}

export function areRecurrenceRulesEqual(
  a: RecurrenceRule | null | undefined,
  b: RecurrenceRule | null | undefined
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  if (a.frequency !== b.frequency) return false;
  if (Math.max(1, Math.floor(a.interval || 1)) !== Math.max(1, Math.floor(b.interval || 1))) {
    return false;
  }
  if (a.endType !== b.endType) return false;

  if (a.frequency === 'WEEKLY') {
    const daysA = [...new Set(a.weekdays ?? [])].sort((x, y) => x - y);
    const daysB = [...new Set(b.weekdays ?? [])].sort((x, y) => x - y);
    if (daysA.length !== daysB.length || daysA.some((d, i) => d !== daysB[i])) {
      return false;
    }
  }

  if (a.frequency === 'MONTHLY') {
    if ((a.monthlyMode ?? 'ORDINAL_WEEKDAY') !== (b.monthlyMode ?? 'ORDINAL_WEEKDAY')) {
      return false;
    }
  }

  if (a.endType === 'DATE' && (a.endDate ?? '') !== (b.endDate ?? '')) {
    return false;
  }
  if (
    a.endType === 'COUNT' &&
    Math.max(1, Math.floor(a.count || 1)) !== Math.max(1, Math.floor(b.count || 1))
  ) {
    return false;
  }
  return true;
}

export interface SeriesReconcilePlan {
  toUpdate: Session[];
  datesToInsert: string[];
  toDeleteIds: string[];
  previousSnapshots: Session[];
}

/**
 * Computes updates, insertions, and deletions when changing a recurring session's
 * fields and/or recurrence rule while preserving existing per-day attendance statuses.
 */
export function planSeriesReconciliation({
  seriesSessions,
  otherSessions,
  targetSession,
  patch,
  nextRule,
  nextRecurrenceId,
  scope,
  targetSemester,
  nowMs,
}: {
  seriesSessions: Session[];
  otherSessions: Pick<Session, 'date' | 'start_time' | 'end_time' | 'subject_id'>[];
  targetSession: Session;
  patch: Omit<Session, 'id' | 'created_at' | 'updated_at'>;
  nextRule: RecurrenceRule | null;
  nextRecurrenceId: string | null;
  scope: 'single' | 'following' | 'all';
  targetSemester?: Pick<Semester, 'start_date' | 'end_date'> | null;
  nowMs: number;
}): SeriesReconcilePlan {
  const scopedSessions =
    scope === 'single'
      ? [targetSession]
      : scope === 'following'
        ? seriesSessions.filter((s) => s.date >= targetSession.date)
        : seriesSessions;

  const previousSnapshots = scopedSessions.map((s) => ({ ...s }));
  const cleanNote = patch.note?.trim() || undefined;

  if (!nextRule) {
    const updatedAnchor: Session = {
      ...targetSession,
      date: patch.date,
      start_time: patch.start_time,
      end_time: patch.end_time,
      slot_type_id: patch.slot_type_id ?? null,
      subject_id: patch.subject_id,
      status_id: patch.status_id,
      points: patch.points,
      note: cleanNote,
      recurrence_id: null,
      recurrence_rule: null,
      updated_at: nowMs,
    };
    const toDeleteIds =
      scope === 'single'
        ? []
        : scopedSessions.filter((s) => s.id !== targetSession.id).map((s) => s.id);
    return {
      toUpdate: [updatedAnchor],
      datesToInsert: [],
      toDeleteIds,
      previousSnapshots,
    };
  }

  const earliestInSeries = seriesSessions.reduce(
    (min, s) => (s.date < min ? s.date : min),
    targetSession.date
  );
  const anchorDate =
    scope === 'following'
      ? patch.date
      : targetSession.date === earliestInSeries
        ? patch.date
        : earliestInSeries;

  const targetDates = expandRecurrenceDates(anchorDate, nextRule, targetSemester);
  const statusChanged = patch.status_id !== targetSession.status_id;

  const byDate = new Map<string, Session[]>();
  for (const s of scopedSessions) {
    const list = byDate.get(s.date);
    if (list) list.push(s);
    else byDate.set(s.date, [s]);
  }

  const consumedIds = new Set<string>();
  const toUpdate: Session[] = [];
  const candidateInsertDates: string[] = [];

  for (const d of targetDates) {
    const matches = byDate.get(d);
    let existing = matches?.find((s) => !consumedIds.has(s.id));

    if (!existing && d === patch.date && !consumedIds.has(targetSession.id)) {
      existing = targetSession;
    }

    if (existing) {
      consumedIds.add(existing.id);
      toUpdate.push({
        ...existing,
        date: d,
        start_time: patch.start_time,
        end_time: patch.end_time,
        slot_type_id: patch.slot_type_id ?? null,
        subject_id: patch.subject_id,
        status_id:
          existing.id === targetSession.id || statusChanged
            ? patch.status_id
            : existing.status_id,
        points: patch.points,
        note: cleanNote,
        recurrence_id: nextRecurrenceId,
        recurrence_rule: nextRule,
        updated_at: nowMs,
      });
    } else {
      candidateInsertDates.push(d);
    }
  }

  const { newDates: datesToInsert } = filterNewOccurrenceDates(
    candidateInsertDates,
    otherSessions,
    {
      start_time: patch.start_time,
      end_time: patch.end_time,
      subject_id: patch.subject_id,
    }
  );

  const toDeleteIds = scopedSessions
    .filter((s) => !consumedIds.has(s.id))
    .map((s) => s.id);

  return {
    toUpdate,
    datesToInsert,
    toDeleteIds,
    previousSnapshots,
  };
}
