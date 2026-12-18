import { describe, expect, it } from 'vitest';
import { getWeekDates, parseLocalDate } from './time';
import {
  buildTourDemoData,
  createInitialTourDemoSeed,
  deriveTourDemoData,
} from './tourDemo';

describe('tourDemo interactive state', () => {
  it('builds consistent subjects, statuses, slotTypes, semester, and week-scoped sessions', () => {
    const todayStr = '2026-12-17';
    const weekDates = getWeekDates(parseLocalDate(todayStr), 0);

    const demo = buildTourDemoData({
      weekDates,
      todayStr,
      targetPercentage: 75,
      weekStartsOn: 0,
      timelineStartHour: 7,
      timelineEndHour: 20,
    });

    expect(demo.subjects.map((s) => s.name)).toEqual([
      'DBMS',
      'DBMS Lab',
      'IOT',
      'ML',
    ]);
    expect(demo.statuses.map((st) => [st.label, st.category])).toEqual([
      ['Present', 'ATTENDED'],
      ['Absent', 'HELD_NOT_ATTENDED'],
      ['Off', 'EXCLUDED'],
      ['Pending', 'EXCLUDED'],
    ]);
    expect(demo.slotTypes.map((sl) => sl.name)).toEqual([
      'Lab',
      'Lecture 1',
      'Lecture 2',
    ]);
    expect(demo.semesters).toHaveLength(1);
    expect(demo.activeSemester?.name).toBe('Sem 4 (Demo)');

    const visibleDateSet = new Set(demo.sessions.map((s) => s.date));
    expect(visibleDateSet.has(todayStr)).toBe(true);
    expect((demo.sessionsByDate.get(todayStr) ?? []).length).toBeGreaterThanOrEqual(3);
    expect(demo.sessions.some((s) => Boolean(s.recurrence_id))).toBe(true);

    expect(demo.summary.overall.attendedPoints).toBe(10);
    expect(demo.summary.overall.heldPoints).toBe(12);
    expect(demo.summary.overall.excludedPoints).toBe(2);
    expect(demo.summary.overall.percentage).toBe(83.33);
  });

  it('recomputes live stats cleanly when demo subjects or sessions are modified in memory', () => {
    const todayStr = '2026-12-17';
    const weekDates = getWeekDates(parseLocalDate(todayStr), 0);
    const seed = createInitialTourDemoSeed({
      weekDates,
      todayStr,
      targetPercentage: 75,
      weekStartsOn: 0,
      timelineStartHour: 7,
      timelineEndHour: 20,
    });

    // Disabling DBMS (4 attended / 4 held) drops overall from 10/12 (83.33%) to 6/8 (75%)
    const disabledDbms = deriveTourDemoData({
      ...seed,
      subjects: seed.subjects.map((s) =>
        s.id === 'tour-subj-dbms' ? { ...s, disabled_mode: 'all' } : s
      ),
    });
    expect(disabledDbms.summary.overall.attendedPoints).toBe(6);
    expect(disabledDbms.summary.overall.heldPoints).toBe(8);
    expect(disabledDbms.summary.overall.percentage).toBe(75);

    // Switching activeSemesterId to null ("All time") clears activeSemester without losing sessions
    const allTime = deriveTourDemoData({
      ...seed,
      activeSemesterId: null,
    });
    expect(allTime.activeSemester).toBeNull();
    expect(allTime.summary.overall.attendedPoints).toBe(10);
  });

  it('places sessions inside weekDates even when todayStr is in a different week', () => {
    const todayStr = '2026-12-17';
    const otherWeekDates = getWeekDates(parseLocalDate('2026-11-10'), 1);

    const demo = buildTourDemoData({
      weekDates: otherWeekDates,
      todayStr,
      targetPercentage: 75,
      weekStartsOn: 1,
      timelineStartHour: 8,
      timelineEndHour: 18,
    });

    const weekSet = new Set(
      otherWeekDates.map(
        (d) =>
          `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
            d.getDate()
          ).padStart(2, '0')}`
      )
    );
    expect(demo.sessions.every((s) => weekSet.has(s.date))).toBe(true);
    expect(demo.settings.timeline_start_hour).toBe(7);
    expect(demo.settings.timeline_end_hour).toBe(18);
  });
});
