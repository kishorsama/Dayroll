import { describe, expect, it } from 'vitest';
import type { Semester, Session, Status, Subject } from '../types';
import { calculateAttendanceSummary } from './attendance';
import {
  MAX_RECURRENCE_OCCURRENCES,
  areRecurrenceRulesEqual,
  buildRuleFromPreset,
  expandRecurrenceDates,
  filterNewOccurrenceDates,
  formatRecurrenceSummary,
  getOrdinalWeekdayInfo,
  getRepeatPresetOptions,
  inferPresetFromRule,
  planSeriesReconciliation,
} from './recurrence';

describe('recurrence helpers', () => {
  const sem8: Semester = {
    id: 'sem-8',
    name: 'Sem 8',
    start_date: '2026-12-07',
    end_date: '2027-01-15',
    created_at: 1,
  };

  it('computes dynamic Google Calendar repeat presets without annually', () => {
    // 2026-12-10 is the second Thursday of December 2026
    const info = getOrdinalWeekdayInfo('2026-12-10');
    expect(info).toMatchObject({
      weekday: 4,
      weekdayName: 'Thursday',
      ordinalLabel: 'second',
      isLast: false,
    });

    const options = getRepeatPresetOptions('2026-12-10');
    expect(options.map((o) => o.label)).toEqual([
      'Does not repeat',
      'Daily',
      'Weekly on Thursday',
      'Monthly on the second Thursday',
      'Every weekday (Monday to Friday)',
      'Custom...',
    ]);
    expect(options.some((o) => o.label.toLowerCase().includes('annual'))).toBe(false);

    // 5th weekday of a month uses "last"
    expect(getOrdinalWeekdayInfo('2026-12-31')).toMatchObject({
      weekdayName: 'Thursday',
      ordinalLabel: 'last',
      isLast: true,
    });
  });

  it('expands daily, weekly multi-day, weekday, and custom count rules accurately', () => {
    const dailyDates = expandRecurrenceDates(
      '2026-12-10',
      { frequency: 'DAILY', interval: 2, endType: 'COUNT', count: 4 },
      sem8
    );
    expect(dailyDates).toEqual([
      '2026-12-10',
      '2026-12-12',
      '2026-12-14',
      '2026-12-16',
    ]);

    // Weekly on Mon & Wed starting Thu 2026-12-10 -> starts Mon 14, Wed 16, Mon 21, Wed 23
    const monWedDates = expandRecurrenceDates(
      '2026-12-10',
      { frequency: 'WEEKLY', interval: 1, weekdays: [1, 3], endType: 'DATE', endDate: '2026-12-23' },
      sem8
    );
    expect(monWedDates).toEqual([
      '2026-12-14',
      '2026-12-16',
      '2026-12-21',
      '2026-12-23',
    ]);

    // Every weekday (Mon-Fri) starting Thu 2026-12-10 for 5 occurrences skips weekend Dec 12-13
    const weekdayRule = buildRuleFromPreset('WEEKDAYS', '2026-12-10')!;
    const weekdayDates = expandRecurrenceDates(
      '2026-12-10',
      { ...weekdayRule, endType: 'COUNT', count: 5 },
      sem8
    );
    expect(weekdayDates).toEqual([
      '2026-12-10',
      '2026-12-11',
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
    ]);
  });

  it('expands monthly by ordinal weekday and by day-of-month clamping short months', () => {
    // 2nd Thursday of Dec 2026 (Dec 10) -> 2nd Thursday of Jan 2027 (Jan 14) -> Feb 2027 (Feb 11)
    const ordinalDates = expandRecurrenceDates(
      '2026-12-10',
      { frequency: 'MONTHLY', interval: 1, monthlyMode: 'ORDINAL_WEEKDAY', endType: 'COUNT', count: 3 }
    );
    expect(ordinalDates).toEqual(['2026-12-10', '2027-01-14', '2027-02-11']);

    // Day 31 clamps to Feb 28 in non-leap year 2027
    const day31Dates = expandRecurrenceDates(
      '2026-12-31',
      { frequency: 'MONTHLY', interval: 1, monthlyMode: 'DAY_OF_MONTH', endType: 'COUNT', count: 3 }
    );
    expect(day31Dates).toEqual(['2026-12-31', '2027-01-31', '2027-02-28']);
  });

  it('bounds Never to active semester end and enforces hard max occurrence cap', () => {
    const semesterBounded = expandRecurrenceDates(
      '2026-12-10',
      buildRuleFromPreset('WEEKLY_DAY', '2026-12-10')!,
      sem8
    );
    expect(semesterBounded).toEqual([
      '2026-12-10',
      '2026-12-17',
      '2026-12-24',
      '2026-12-31',
      '2027-01-07',
      '2027-01-14',
    ]);

    const capped = expandRecurrenceDates(
      '2026-12-10',
      { frequency: 'DAILY', interval: 1, endType: 'COUNT', count: 500 }
    );
    expect(capped).toHaveLength(MAX_RECURRENCE_OCCURRENCES);
  });

  it('skips dates that already have matching subject and time slots and formats summaries', () => {
    const existing: Pick<Session, 'date' | 'start_time' | 'end_time' | 'subject_id'>[] = [
      { date: '2026-12-14', start_time: '08:15', end_time: '10:15', subject_id: 'dl-lab' },
      { date: '2026-12-16', start_time: '10:30', end_time: '11:30', subject_id: 'dl-lab' }, // different time
    ];
    const filtered = filterNewOccurrenceDates(
      ['2026-12-14', '2026-12-16', '2026-12-21'],
      existing,
      { start_time: '08:15', end_time: '10:15', subject_id: 'dl-lab' }
    );
    expect(filtered).toEqual({
      newDates: ['2026-12-16', '2026-12-21'],
      skippedCount: 1,
    });

    const weeklyPreset = buildRuleFromPreset('WEEKLY_DAY', '2026-12-10')!;
    expect(inferPresetFromRule(weeklyPreset, '2026-12-10')).toBe('WEEKLY_DAY');
    expect(formatRecurrenceSummary(weeklyPreset, '2026-12-10')).toBe('Weekly on Thursday');
    expect(
      formatRecurrenceSummary(
        { frequency: 'WEEKLY', interval: 2, weekdays: [1, 3], endType: 'COUNT', count: 8 },
        '2026-12-10'
      )
    ).toBe('Every 2 weeks on Mon, Wed · 8 times');
  });

  it('keeps Pending (EXCLUDED) future occurrences from affecting attendance percentage', () => {
    const subjects: Subject[] = [
      {
        id: 'dl-lab',
        name: 'DL Lab',
        color: '#3949ab',
        semester_id: 'sem-8',
        disabled_mode: 'none',
        disabled_from: null,
        created_at: 1,
      },
    ];
    const statuses: Status[] = [
      { id: 'present', label: 'Present', category: 'ATTENDED', color: '#0b8043', created_at: 1 },
      { id: 'pending', label: 'Pending', category: 'EXCLUDED', color: '#5f6368', created_at: 2 },
    ];
    const sessions: Session[] = [
      {
        id: '1',
        date: '2026-12-16',
        start_time: '08:15',
        end_time: '10:15',
        subject_id: 'dl-lab',
        status_id: 'present',
        points: 1,
        recurrence_id: 'rec-1',
        created_at: 1,
        updated_at: 1,
      },
      {
        id: '2',
        date: '2026-12-23',
        start_time: '08:15',
        end_time: '10:15',
        subject_id: 'dl-lab',
        status_id: 'pending',
        points: 1,
        recurrence_id: 'rec-1',
        created_at: 2,
        updated_at: 2,
      },
    ];
    const summary = calculateAttendanceSummary(sessions, subjects, statuses);
    expect(summary.overall.attendedPoints).toBe(1);
    expect(summary.overall.heldPoints).toBe(1);
    expect(summary.overall.excludedPoints).toBe(1);
    expect(summary.overall.percentage).toBe(100);
  });

  it('compares recurrence rules accurately across normalized fields', () => {
    expect(
      areRecurrenceRulesEqual(
        { frequency: 'WEEKLY', interval: 1, weekdays: [3, 1], endType: 'COUNT', count: 4 },
        { frequency: 'WEEKLY', interval: 1, weekdays: [1, 3, 1], endType: 'COUNT', count: 4 }
      )
    ).toBe(true);

    expect(
      areRecurrenceRulesEqual(
        { frequency: 'WEEKLY', interval: 1, weekdays: [3], endType: 'COUNT', count: 4 },
        { frequency: 'WEEKLY', interval: 1, weekdays: [3], endType: 'COUNT', count: 6 }
      )
    ).toBe(false);

    expect(
      areRecurrenceRulesEqual(
        { frequency: 'DAILY', interval: 1, endType: 'NEVER' },
        null
      )
    ).toBe(false);
  });

  it('reconciles series changes across following and all scopes while preserving existing statuses', () => {
    const oldRule = {
      frequency: 'WEEKLY' as const,
      interval: 1,
      weekdays: [3],
      endType: 'COUNT' as const,
      count: 3,
    };
    const series: Session[] = [
      {
        id: 's1',
        date: '2026-12-09',
        start_time: '08:15',
        end_time: '10:15',
        subject_id: 'dl-lab',
        status_id: 'present',
        points: 1,
        recurrence_id: 'rec-1',
        recurrence_rule: oldRule,
        created_at: 1,
        updated_at: 1,
      },
      {
        id: 's2',
        date: '2026-12-16',
        start_time: '08:15',
        end_time: '10:15',
        subject_id: 'dl-lab',
        status_id: 'absent',
        points: 1,
        recurrence_id: 'rec-1',
        recurrence_rule: oldRule,
        created_at: 2,
        updated_at: 2,
      },
      {
        id: 's3',
        date: '2026-12-23',
        start_time: '08:15',
        end_time: '10:15',
        subject_id: 'dl-lab',
        status_id: 'pending',
        points: 1,
        recurrence_id: 'rec-1',
        recurrence_rule: oldRule,
        created_at: 3,
        updated_at: 3,
      },
    ];

    // Extend Wed series to Mon & Wed for 4 occurrences starting at s2 ('following')
    const newRule = {
      frequency: 'WEEKLY' as const,
      interval: 1,
      weekdays: [1, 3],
      endType: 'COUNT' as const,
      count: 4,
    };
    const followingPlan = planSeriesReconciliation({
      seriesSessions: series,
      otherSessions: [],
      targetSession: series[1],
      patch: {
        date: '2026-12-16',
        start_time: '08:15',
        end_time: '10:15',
        slot_type_id: null,
        subject_id: 'dl-lab',
        status_id: 'absent',
        points: 1.5,
        note: undefined,
      },
      nextRule: newRule,
      nextRecurrenceId: 'rec-2',
      scope: 'following',
      nowMs: 100,
    });

    // Keeps s2 & s3 with their existing statuses (absent, pending), updates points & rule, inserts Mon Dec 21 & Mon Dec 28
    expect(followingPlan.toUpdate.map((s) => [s.id, s.date, s.status_id, s.points, s.recurrence_id])).toEqual([
      ['s2', '2026-12-16', 'absent', 1.5, 'rec-2'],
      ['s3', '2026-12-23', 'pending', 1.5, 'rec-2'],
    ]);
    expect(followingPlan.datesToInsert).toEqual(['2026-12-21', '2026-12-28']);
    expect(followingPlan.toDeleteIds).toEqual([]);
    // Earlier s1 was outside 'following' scope
    expect(followingPlan.previousSnapshots.map((s) => s.id)).toEqual(['s2', 's3']);

    // Turning off repeat on 'all' keeps targetSession standalone and deletes other series items
    const detachAllPlan = planSeriesReconciliation({
      seriesSessions: series,
      otherSessions: [],
      targetSession: series[1],
      patch: {
        date: '2026-12-16',
        start_time: '08:15',
        end_time: '10:15',
        slot_type_id: null,
        subject_id: 'dl-lab',
        status_id: 'present',
        points: 1,
        note: undefined,
      },
      nextRule: null,
      nextRecurrenceId: null,
      scope: 'all',
      nowMs: 200,
    });
    expect(detachAllPlan.toUpdate).toHaveLength(1);
    expect(detachAllPlan.toUpdate[0].recurrence_id).toBeNull();
    expect(detachAllPlan.toUpdate[0].status_id).toBe('present');
    expect(detachAllPlan.toDeleteIds).toEqual(['s1', 's3']);
  });
});
