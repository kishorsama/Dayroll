import { describe, expect, it } from 'vitest';
import { sanitizeBackupPayload } from '../../shared/backupPayload.mjs';
import type { Semester, Session, SlotType, Status, Subject } from '../types';
import {
  buildSubjectDetailReport,
  calculateAttendanceSummary,
  calculateDailyAttendanceMap,
  calculateMonthAttendanceSummary,
  calculateSemesterSummaries,
  filterSessionsBySemester,
  filterSubjectsBySemester,
  findDuplicateStatusLabel,
  findOverlappingSemester,
  findPendingStatus,
  getAttendanceGrade,
  getAttendanceGradeThresholds,
  getNextStatusSortOrder,
  getSemesterProgress,
  getTargetGuidance,
  isDateInSemester,
  isPendingStatus,
  isSessionExcludedBySubject,
  isSubjectInSemester,
  pickAutoExcludedStatusLabel,
  pickUniqueStatusLabel,
  reorderStatusIds,
  resolveSubjectIdOnDateChange,
  simulateSubjectWhatIf,
  sortStatuses,
  sortSubjectsAlphabetically,
} from './attendance';
import {
  hexToRgba,
  mixHexWithWhite,
  normalizeSubjectColors,
  pickNextSubjectColor,
} from './colors';
import {
  computeDefaultPoints,
  computeDragRange,
  computeMovedSessionTimes,
  computePointsAfterSessionUpdate,
  computeResizedSessionTimes,
  formatDurationCompact,
  formatLocalDate,
  formatShortDateLabel,
  getDefaultWeightModeForSubject,
  getMonthGridWeeks,
  isLabSubjectName,
  packDaySessions,
  parseLocalDate,
  shiftMonths,
  snapMinutes,
} from './time';

const subjects: Subject[] = [
  { id: 's1', name: 'DBMS', color: '#1a73e8', disabled_mode: 'none', disabled_from: null, created_at: 1 },
  { id: 's2', name: 'DBMS Lab', color: '#3949ab', disabled_mode: 'none', disabled_from: null, created_at: 2 },
  { id: 's3', name: 'Elective', color: '#7986cb', disabled_mode: 'all', disabled_from: null, created_at: 3 },
  {
    id: 's4',
    name: 'AI Audit',
    color: '#8e24aa',
    disabled_mode: 'from_date',
    disabled_from: '2026-12-10',
    created_at: 4,
  },
];

const statuses: Status[] = [
  { id: 'st-p', label: 'P', category: 'ATTENDED', color: '#0b8043', created_at: 1 },
  { id: 'st-ab', label: 'AB', category: 'HELD_NOT_ATTENDED', color: '#d50000', created_at: 2 },
  { id: 'st-h', label: 'H', category: 'EXCLUDED', color: '#616161', created_at: 3 },
];

function makeSession(overrides: Partial<Session>): Session {
  return {
    id: Math.random().toString(),
    date: '2026-12-08',
    start_time: '09:00',
    end_time: '10:00',
    subject_id: 's1',
    status_id: 'st-p',
    points: 1,
    created_at: 1,
    updated_at: 1,
    ...overrides,
  };
}

describe('attendance calculation engine', () => {
  it('computes attended, held_not_attended, and excluded status categories accurately', () => {
    const sessions: Session[] = [
      makeSession({ id: '1', subject_id: 's1', status_id: 'st-p', points: 2 }), // 2-hr lecture
      makeSession({ id: '2', subject_id: 's1', status_id: 'st-ab', points: 1 }),
      makeSession({ id: '3', subject_id: 's1', status_id: 'st-h', points: 2 }), // holiday -> excluded
      makeSession({ id: '4', subject_id: 's2', status_id: 'st-p', points: 1 }), // 2-hr lab worth 1 fixed pt
    ];

    const summary = calculateAttendanceSummary(sessions, subjects, statuses);
    expect(summary.overall.attendedPoints).toBe(3);
    expect(summary.overall.heldPoints).toBe(4);
    expect(summary.overall.excludedPoints).toBe(2);
    expect(summary.overall.percentage).toBe(75);

    const dbms = summary.subjectMap.get('s1')!;
    expect(dbms.attendedPoints).toBe(2);
    expect(dbms.heldPoints).toBe(3);
    expect(dbms.percentage).toBe(66.67);
  });

  it('excludes all history when disabled_mode is all, and only >= cutoff when from_date', () => {
    const sessions: Session[] = [
      // Excluded entirely (s3 disabled_mode = 'all')
      makeSession({ id: '1', subject_id: 's3', status_id: 'st-ab', points: 5, date: '2026-12-01' }),
      // s4 disabled from 2026-12-10: Dec 08 counts, Dec 10 and Dec 12 do NOT count
      makeSession({ id: '2', subject_id: 's4', status_id: 'st-p', points: 2, date: '2026-12-08' }),
      makeSession({ id: '3', subject_id: 's4', status_id: 'st-ab', points: 4, date: '2026-12-10' }),
      makeSession({ id: '4', subject_id: 's4', status_id: 'st-ab', points: 3, date: '2026-12-12' }),
    ];

    expect(isSessionExcludedBySubject('2026-12-08', subjects[3])).toBe(false);
    expect(isSessionExcludedBySubject('2026-12-10', subjects[3])).toBe(true);
    expect(isSessionExcludedBySubject('2026-12-12', subjects[3])).toBe(true);

    const summary = calculateAttendanceSummary(sessions, subjects, statuses);
    expect(summary.overall.attendedPoints).toBe(2);
    expect(summary.overall.heldPoints).toBe(2);
    expect(summary.overall.percentage).toBe(100);

    const aiAudit = summary.subjectMap.get('s4')!;
    expect(aiAudit.activeSessionCount).toBe(1);
    expect(aiAudit.totalSessionCount).toBe(3);
    expect(aiAudit.excludedByDisablePoints).toBe(7);
    expect(aiAudit.percentage).toBe(100);
  });

  it('computes default points for FIXED vs PER_HOUR weighting and detects lab subjects', () => {
    expect(computeDefaultPoints('FIXED', '08:15', '10:15')).toBe(1);
    expect(computeDefaultPoints('PER_HOUR', '08:15', '10:15')).toBe(2);
    expect(computeDefaultPoints('PER_HOUR', '10:30', '12:00')).toBe(1.5);

    expect(isLabSubjectName('DL Lab')).toBe(true);
    expect(isLabSubjectName('AAI lab')).toBe(true);
    expect(isLabSubjectName('DBMS_Lab')).toBe(true);
    expect(isLabSubjectName('Lab')).toBe(true);
    expect(isLabSubjectName('DL')).toBe(false);
    expect(isLabSubjectName('Syllabus')).toBe(false);
    expect(getDefaultWeightModeForSubject('SSMA Lab')).toBe('FIXED');
    expect(getDefaultWeightModeForSubject('SSMA')).toBe('PER_HOUR');
  });

  it('calculates target guidance cleanly', () => {
    // 6 / 8 = 75% -> can miss 0
    expect(getTargetGuidance(6, 8, 75)).toEqual({
      kind: 'on_track',
      canMissPoints: 0,
      needAttendPoints: 0,
    });
    // 9 / 10 = 90% -> can miss 2 (9 / 12 = 75%)
    expect(getTargetGuidance(9, 10, 75)).toEqual({
      kind: 'on_track',
      canMissPoints: 2,
      needAttendPoints: 0,
    });
    // 2 / 4 = 50% -> need 4 more to get 6 / 8 = 75%
    expect(getTargetGuidance(2, 4, 75)).toEqual({
      kind: 'below_target',
      canMissPoints: 0,
      needAttendPoints: 4,
    });
  });

  it('packs overlapping sessions into lanes and preserves local YYYY-MM-DD dates', () => {
    const d = parseLocalDate('2026-12-16');
    expect(formatLocalDate(d)).toBe('2026-12-16');

    const packed = packDaySessions([
      makeSession({ id: 'a', start_time: '09:00', end_time: '11:00' }),
      makeSession({ id: 'b', start_time: '10:00', end_time: '11:30' }),
      makeSession({ id: 'c', start_time: '12:00', end_time: '13:00' }),
    ]);
    expect(packed).toHaveLength(3);
    const a = packed.find((p) => p.session.id === 'a')!;
    const b = packed.find((p) => p.session.id === 'b')!;
    const c = packed.find((p) => p.session.id === 'c')!;
    expect(a.laneCount).toBe(2);
    expect(b.laneCount).toBe(2);
    expect(a.lane).not.toBe(b.lane);
    expect(c.laneCount).toBe(1);
    expect(c.lane).toBe(0);
  });

  it('computes snapped forward and backward drag time ranges', () => {
    expect(snapMinutes(492, 15, 'floor')).toBe(480); // 08:12 -> 08:00
    expect(snapMinutes(503, 15, 'round')).toBe(510); // 08:23 -> 08:30

    // Forward drag 08:15 -> 10:15
    expect(computeDragRange(495, 615, 420, 1200)).toEqual({
      startMinutes: 495,
      endMinutes: 615,
    });
    // Backward drag 10:30 -> 08:30
    expect(computeDragRange(630, 510, 420, 1200)).toEqual({
      startMinutes: 510,
      endMinutes: 630,
    });
    // Zero-length drag enforces minimum 15-min span
    expect(computeDragRange(540, 540, 420, 1200)).toEqual({
      startMinutes: 540,
      endMinutes: 555,
    });

    expect(formatDurationCompact(495, 615)).toBe('2h');
    expect(formatDurationCompact(540, 630)).toBe('1h 30m');
    expect(formatDurationCompact(540, 585)).toBe('45m');
  });

  it('computes moved, resized session times and updates PER_HOUR points cleanly', () => {
    // Move 2-hour block (08:15-10:15 -> 495..615) to ~10:30 (630)
    expect(computeMovedSessionTimes(495, 615, 628, 420, 1200)).toEqual({
      startMinutes: 630,
      endMinutes: 750,
    });
    // Clamp move at end boundary
    expect(computeMovedSessionTimes(495, 615, 1180, 420, 1200)).toEqual({
      startMinutes: 1080,
      endMinutes: 1200,
    });

    // Resize right edge of 10:30-11:30 (630..690) to 12:30 (750)
    expect(computeResizedSessionTimes('end', 630, 690, 748, 420, 1200)).toEqual({
      startMinutes: 630,
      endMinutes: 750,
    });
    // Resize left edge enforces min 15-min duration
    expect(computeResizedSessionTimes('start', 630, 690, 700, 420, 1200)).toEqual({
      startMinutes: 675,
      endMinutes: 690,
    });

    // Move & duplicate preserve points
    const lecSession = { start_time: '10:30', end_time: '11:30', points: 1 };
    expect(computePointsAfterSessionUpdate(lecSession, '13:00', '14:00', 'move')).toBe(1);
    expect(computePointsAfterSessionUpdate(lecSession, '13:00', '14:00', 'duplicate')).toBe(1);

    // Resize updates auto PER_HOUR points (1h -> 2h => 2 pts)
    expect(computePointsAfterSessionUpdate(lecSession, '10:30', '12:30', 'resize')).toBe(2);

    // Resize preserves manually overridden points (2h slot with manual 1.5 pts -> keep 1.5)
    const customSession = { start_time: '10:30', end_time: '12:30', points: 1.5 };
    expect(computePointsAfterSessionUpdate(customSession, '10:30', '13:30', 'resize')).toBe(1.5);

    // Resize preserves FIXED lab slot points (1 pt)
    const fixedSlot = {
      id: 'lab',
      name: 'Lab',
      start_time: '08:15',
      end_time: '10:15',
      weighting_mode: 'FIXED' as const,
      default_duration_hours: 2,
      created_at: 1,
    };
    const labSession = { start_time: '08:15', end_time: '10:15', points: 1 };
    expect(
      computePointsAfterSessionUpdate(labSession, '08:15', '11:15', 'resize', fixedSlot)
    ).toBe(1);

    expect(formatShortDateLabel('2026-12-10')).toBe('10 Dec');
  });

  it('auto-assigns paired Google Calendar subject colors avoiding status colors', () => {
    const legacy = [
      { id: '1', name: 'DL Lab', disabled_mode: 'none' as const, disabled_from: null, created_at: 1 },
      { id: '2', name: 'DL', disabled_mode: 'none' as const, disabled_from: null, created_at: 2 },
      { id: '3', name: 'AAI', disabled_mode: 'none' as const, disabled_from: null, created_at: 3 },
      { id: '4', name: 'AAI Lab', disabled_mode: 'none' as const, disabled_from: null, created_at: 4 },
    ];
    const { subjects: normalized, changed } = normalizeSubjectColors(legacy, statuses);
    expect(changed).toBe(true);
    expect(normalized.map((s) => s.color)).toEqual([
      '#3949ab', // DL Lab -> Indigo
      '#1a73e8', // DL -> Cobalt
      '#5c6bc0', // AAI -> Periwinkle
      '#546e7a', // AAI Lab -> Steel
    ]);

    // Adding a sibling Lab pairs with existing lecture and skips status colors
    expect(
      pickNextSubjectColor([{ name: 'SSMA', color: '#fb8c00' }], 'SSMA Lab', statuses)
    ).toBe('#8d6e63');

    // Never picks a color used by a status even if a user-defined status took a subject hue
    const customStatuses = [{ color: '#1a73e8' }];
    expect(pickNextSubjectColor([], 'OS', customStatuses)).not.toBe('#1a73e8');

    // Pastel tint and rgba helper
    expect(mixHexWithWhite('#1a73e8', 0.85)).toMatch(/^#[0-9a-f]{6}$/);
    expect(hexToRgba('#d50000', 0.09)).toBe('rgba(213, 0, 0, 0.09)');
  });

  it('computes per-day and per-month attendance percentages respecting disabled subjects and excluded statuses', () => {
    const sessions: Session[] = [
      // Dec 08: 2pt lecture attended + 1pt lab absent + 2pt holiday excluded => 2/3 = 66.67%
      makeSession({ id: 'd1-a', date: '2026-12-08', subject_id: 's1', status_id: 'st-p', points: 2 }),
      makeSession({ id: 'd1-b', date: '2026-12-08', subject_id: 's2', status_id: 'st-ab', points: 1 }),
      makeSession({ id: 'd1-c', date: '2026-12-08', subject_id: 's1', status_id: 'st-h', points: 2 }),
      // Dec 09: s4 (AI Audit) disabled from 2026-12-10, so Dec 09 counts (1pt attended => 100%)
      makeSession({ id: 'd2-a', date: '2026-12-09', subject_id: 's4', status_id: 'st-p', points: 1 }),
      // Dec 10: s4 disabled from 2026-12-10 + Holiday => percentage null, totalSessionCount = 2
      makeSession({ id: 'd3-a', date: '2026-12-10', subject_id: 's4', status_id: 'st-ab', points: 2 }),
      makeSession({ id: 'd3-b', date: '2026-12-10', subject_id: 's1', status_id: 'st-h', points: 1 }),
      // Nov 30 (previous month): should not leak into December monthly summary
      makeSession({ id: 'prev-m', date: '2026-11-30', subject_id: 's1', status_id: 'st-ab', points: 4 }),
    ];

    const dailyMap = calculateDailyAttendanceMap(sessions, subjects, statuses);
    const dec08 = dailyMap.get('2026-12-08')!;
    expect(dec08.attendedPoints).toBe(2);
    expect(dec08.heldPoints).toBe(3);
    expect(dec08.excludedByStatusPoints).toBe(2);
    expect(dec08.percentage).toBe(66.67);
    expect(dec08.attendedCount).toBe(1);
    expect(dec08.missedCount).toBe(1);
    expect(dec08.excludedCount).toBe(1);

    const dec09 = dailyMap.get('2026-12-09')!;
    expect(dec09.percentage).toBe(100);

    const dec10 = dailyMap.get('2026-12-10')!;
    expect(dec10.percentage).toBeNull();
    expect(dec10.totalSessionCount).toBe(2);
    expect(dec10.excludedByDisablePoints).toBe(2);
    expect(dec10.excludedByStatusPoints).toBe(1);

    const decSummary = calculateMonthAttendanceSummary(dailyMap, 2026, 11); // December = 11
    expect(decSummary.attendedPoints).toBe(3);
    expect(decSummary.heldPoints).toBe(4);
    expect(decSummary.percentage).toBe(75);
    expect(decSummary.activeDayCount).toBe(2);
    expect(decSummary.loggedDayCount).toBe(3);
  });

  it('builds dynamic month grid weeks and shifts months with day clamping', () => {
    // Feb 2026 starts on Sunday Feb 1 and ends on Saturday Feb 28 -> exactly 4 weeks
    expect(getMonthGridWeeks(2026, 1, 0)).toHaveLength(4);
    // Dec 2026 -> 5 weeks
    expect(getMonthGridWeeks(2026, 11, 0)).toHaveLength(5);
    // Aug 2026 starts on Saturday Aug 1 and ends Monday Aug 31 -> 6 weeks
    expect(getMonthGridWeeks(2026, 7, 0)).toHaveLength(6);

    expect(formatLocalDate(shiftMonths(parseLocalDate('2026-01-31'), 1))).toBe('2026-02-28');
    expect(formatLocalDate(shiftMonths(parseLocalDate('2024-01-31'), 1))).toBe('2024-02-29');
    expect(formatLocalDate(shiftMonths(parseLocalDate('2026-12-16'), -1))).toBe('2026-11-16');
  });

  it('sorts subjects alphabetically (case-insensitive, natural order) in lists and summary', () => {
    const unsorted: Subject[] = [
      { id: '1', name: 'DL Lab', color: '#3949ab', disabled_mode: 'none', disabled_from: null, created_at: 1 },
      { id: '2', name: 'DL', color: '#1a73e8', disabled_mode: 'none', disabled_from: null, created_at: 2 },
      { id: '3', name: 'SSMA Lab', color: '#8d6e63', disabled_mode: 'none', disabled_from: null, created_at: 3 },
      { id: '4', name: 'aai', color: '#fb8c00', disabled_mode: 'none', disabled_from: null, created_at: 4 },
      { id: '5', name: 'SSMA', color: '#5e35b1', disabled_mode: 'none', disabled_from: null, created_at: 5 },
      { id: '6', name: 'AAI Lab', color: '#0097a7', disabled_mode: 'none', disabled_from: null, created_at: 6 },
    ];

    expect(sortSubjectsAlphabetically(unsorted).map((s) => s.name)).toEqual([
      'aai',
      'AAI Lab',
      'DL',
      'DL Lab',
      'SSMA',
      'SSMA Lab',
    ]);

    const summary = calculateAttendanceSummary([], unsorted, statuses);
    expect(summary.bySubject.map((b) => b.subject.name)).toEqual([
      'aai',
      'AAI Lab',
      'DL',
      'DL Lab',
      'SSMA',
      'SSMA Lab',
    ]);
  });

  it('assigns multi-tier grading colors relative to target percentage', () => {
    expect(getAttendanceGradeThresholds(75)).toEqual({ target: 75, good: 60, low: 45 });

    expect(getAttendanceGrade(null, 75).tier).toBe('none');
    expect(getAttendanceGrade(75, 75).tier).toBe('target');
    expect(getAttendanceGrade(100, 75).tier).toBe('target');
    expect(getAttendanceGrade(63.6, 75).tier).toBe('good');
    expect(getAttendanceGrade(60, 75).tier).toBe('good');
    expect(getAttendanceGrade(50, 75).tier).toBe('low');
    expect(getAttendanceGrade(45, 75).tier).toBe('low');
    expect(getAttendanceGrade(44.9, 75).tier).toBe('critical');
    expect(getAttendanceGrade(0, 75).tier).toBe('critical');

    // Edge case: low target (10%) does not treat 0% as 'good'
    expect(getAttendanceGrade(0, 10).tier).toBe('critical');
    expect(getAttendanceGrade(10, 10).tier).toBe('target');
  });

  it('filters sessions by semester date windows and computes semester summaries', () => {
    const semesters: Semester[] = [
      {
        id: 'sem-7',
        name: 'Sem 7',
        start_date: '2026-07-01',
        end_date: '2026-11-30',
        created_at: 1,
      },
      {
        id: 'sem-8',
        name: 'Sem 8',
        start_date: '2026-12-14',
        end_date: '2027-04-30',
        created_at: 2,
      },
    ];

    const sessions: Session[] = [
      makeSession({ id: 's7-1', date: '2026-07-01', subject_id: 's1', status_id: 'st-p', points: 2 }),
      makeSession({ id: 's7-2', date: '2026-11-30', subject_id: 's1', status_id: 'st-ab', points: 2 }),
      makeSession({ id: 'gap', date: '2026-12-05', subject_id: 's1', status_id: 'st-ab', points: 5 }),
      makeSession({ id: 's8-1', date: '2026-12-14', subject_id: 's1', status_id: 'st-p', points: 3 }),
      makeSession({ id: 's8-2', date: '2026-12-16', subject_id: 's2', status_id: 'st-ab', points: 1 }),
    ];

    expect(isDateInSemester('2026-07-01', semesters[0])).toBe(true);
    expect(isDateInSemester('2026-12-05', semesters[0])).toBe(false);
    expect(filterSessionsBySemester(sessions, semesters[1]).map((s) => s.id)).toEqual([
      's8-1',
      's8-2',
    ]);

    expect(
      findOverlappingSemester(
        { start_date: '2026-11-15', end_date: '2026-12-10' },
        semesters
      )?.id
    ).toBe('sem-7');
    expect(
      findOverlappingSemester(
        { id: 'sem-7', start_date: '2026-07-01', end_date: '2026-11-30' },
        semesters
      )
    ).toBeUndefined();

    expect(getSemesterProgress(semesters[0], '2026-12-16').status).toBe('completed');
    expect(getSemesterProgress(semesters[1], '2026-12-16')).toMatchObject({
      status: 'active',
      elapsedDays: 3,
    });

    const semSummaries = calculateSemesterSummaries(sessions, subjects, statuses, semesters);
    expect(semSummaries[0]).toMatchObject({
      attendedPoints: 2,
      heldPoints: 4,
      percentage: 50,
      loggedDayCount: 2,
    });
    expect(semSummaries[1]).toMatchObject({
      attendedPoints: 3,
      heldPoints: 4,
      percentage: 75,
      loggedDayCount: 2,
    });
  });

  it('scopes subjects by semester_id while keeping shared subjects visible across semesters', () => {
    const semesters: Semester[] = [
      { id: 'sem-7', name: 'Sem 7', start_date: '2026-07-01', end_date: '2026-11-30', created_at: 1 },
      { id: 'sem-8', name: 'Sem 8', start_date: '2026-12-14', end_date: '2027-04-30', created_at: 2 },
    ];
    const scopedSubjects: Subject[] = [
      { id: 'os', name: 'OS', color: '#1a73e8', semester_id: 'sem-7', disabled_mode: 'none', disabled_from: null, created_at: 1 },
      { id: 'aai', name: 'AAI', color: '#fb8c00', semester_id: 'sem-8', disabled_mode: 'none', disabled_from: null, created_at: 2 },
      { id: 'shared', name: 'Project', color: '#0097a7', semester_id: null, disabled_mode: 'none', disabled_from: null, created_at: 3 },
    ];

    expect(isSubjectInSemester(scopedSubjects[0], 'sem-7')).toBe(true);
    expect(isSubjectInSemester(scopedSubjects[0], 'sem-8')).toBe(false);
    expect(isSubjectInSemester(scopedSubjects[2], 'sem-8')).toBe(true);

    expect(filterSubjectsBySemester(scopedSubjects, 'sem-7').map((s) => s.id)).toEqual(['os', 'shared']);
    expect(filterSubjectsBySemester(scopedSubjects, 'sem-8').map((s) => s.id)).toEqual(['aai', 'shared']);
    expect(filterSubjectsBySemester(scopedSubjects, null).map((s) => s.id)).toEqual(['os', 'aai', 'shared']);

    const sessions: Session[] = [
      makeSession({ id: '1', date: '2026-08-10', subject_id: 'os', status_id: 'st-p', points: 2 }),
      makeSession({ id: '2', date: '2026-12-15', subject_id: 'aai', status_id: 'st-p', points: 1 }),
      makeSession({ id: '3', date: '2026-12-16', subject_id: 'shared', status_id: 'st-ab', points: 1 }),
    ];

    const summaries = calculateSemesterSummaries(sessions, scopedSubjects, statuses, semesters);
    expect(summaries[0]).toMatchObject({ attendedPoints: 2, heldPoints: 2, percentage: 100 });
    expect(summaries[1]).toMatchObject({ attendedPoints: 1, heldPoints: 2, percentage: 50 });
  });

  it('preserves existing/duplicated subject on date edits and recovers from empty-semester intermediate dates', () => {
    const semesters: Semester[] = [
      { id: 'sem-7', name: 'Sem 7', start_date: '2026-06-15', end_date: '2026-12-01', created_at: 1 },
      { id: 'sem-8', name: 'Sem 8', start_date: '2026-12-07', end_date: '2027-04-30', created_at: 2 },
    ];
    const sem8Subjects: Subject[] = [
      { id: 'aai', name: 'AAI', color: '#fb8c00', semester_id: 'sem-8', disabled_mode: 'none', disabled_from: null, created_at: 1 },
      { id: 'dl-lab', name: 'DL Lab', color: '#3949ab', semester_id: 'sem-8', disabled_mode: 'none', disabled_from: null, created_at: 2 },
    ];

    // Edit/duplicate flow preserves DL Lab even if date passes through empty Sem 7 (2026-12-01)
    const step1 = resolveSubjectIdOnDateChange({
      nextDate: '2026-12-01',
      currentSubjectId: 'dl-lab',
      preserveExistingSubject: true,
      subjects: sem8Subjects,
      semesters,
      activeSemester: semesters[1],
    });
    expect(step1).toBe('dl-lab');

    const step2 = resolveSubjectIdOnDateChange({
      nextDate: '2026-12-10',
      currentSubjectId: step1,
      preserveExistingSubject: true,
      subjects: sem8Subjects,
      semesters,
      activeSemester: semesters[1],
    });
    expect(step2).toBe('dl-lab');

    // Create flow clears on empty Sem 7 and recovers to Sem 8 fallback when valid date returns
    const createEmptySem = resolveSubjectIdOnDateChange({
      nextDate: '2026-12-01',
      currentSubjectId: 'dl-lab',
      preserveExistingSubject: false,
      subjects: sem8Subjects,
      semesters,
      activeSemester: semesters[1],
    });
    expect(createEmptySem).toBe('');

    const createRecovered = resolveSubjectIdOnDateChange({
      nextDate: '2026-12-10',
      currentSubjectId: createEmptySem,
      preserveExistingSubject: false,
      subjects: sem8Subjects,
      semesters,
      activeSemester: semesters[1],
    });
    expect(createRecovered).toBe('aai');
  });

  it('returns readable dark-mode attendance grade colors when isDark is true', () => {
    const targetDark = getAttendanceGrade(85, 75, true);
    expect(targetDark.tier).toBe('target');
    expect(targetDark.textHex).toBe('#81c995');
    expect(targetDark.pillBgHex).toBe('#183324');

    const noneDark = getAttendanceGrade(null, 75, true);
    expect(noneDark.tier).toBe('none');
    expect(noneDark.pillBgHex).toBe('#282a2e');

    const criticalDark = getAttendanceGrade(20, 75, true);
    expect(criticalDark.tier).toBe('critical');
    expect(criticalDark.textHex).toBe('#f28b82');
  });

  it('clamps non-finite session points to 0 and strictly validates backup payloads', () => {
    const weirdSessions = [
      makeSession({ id: 'inf', subject_id: 's1', status_id: 'st-p', points: Infinity }),
      makeSession({ id: 'nan', subject_id: 's1', status_id: 'st-ab', points: Number.NaN }),
      makeSession({ id: 'ok', subject_id: 's1', status_id: 'st-p', points: 2 }),
    ];
    const summary = calculateAttendanceSummary(weirdSessions, subjects, statuses);
    expect(summary.overall.attendedPoints).toBe(2);
    expect(summary.overall.heldPoints).toBe(2);
    expect(summary.overall.percentage).toBe(100);

    // Strips unknown fields on valid payloads
    const clean = sanitizeBackupPayload({
      version: 1,
      extraTopLevel: 'should-be-stripped',
      subjects: [
        {
          id: 's1',
          name: '  DBMS  ',
          color: '#1a73e8',
          disabled_mode: 'none',
          disabled_from: null,
          created_at: 1,
          unexpected: true,
        },
      ],
      statuses: [{ id: 'st1', label: 'P', category: 'ATTENDED', color: '#1e8e3e', created_at: 1 }],
      slotTypes: [],
      sessions: [],
    });
    expect(clean).not.toBeNull();
    expect((clean as Record<string, unknown>).extraTopLevel).toBeUndefined();
    expect((clean!.subjects as Array<Record<string, unknown>>)[0].unexpected).toBeUndefined();
    expect((clean!.subjects as Array<Record<string, unknown>>)[0].name).toBe('DBMS');

    // Rejects corrupted elements, invalid dates/colors, or duplicate IDs
    expect(
      sanitizeBackupPayload({
        version: 1,
        subjects: [{ id: 's1', name: null, disabled_mode: 'none', created_at: 1 }],
        statuses: [],
        slotTypes: [],
        sessions: [],
      })
    ).toBeNull();

    expect(
      sanitizeBackupPayload({
        version: 1,
        subjects: [],
        statuses: [{ id: 'st1', label: 'P', category: 'ATTENDED', color: 'red;background:url(x)', created_at: 1 }],
        slotTypes: [],
        sessions: [],
      })
    ).toBeNull();
  });

  it('prevents duplicate status labels and picks non-conflicting fallback labels', () => {
    const existing: Status[] = [
      { id: 's1', label: 'Present', category: 'ATTENDED', color: '#0b8043', created_at: 1 },
      { id: 's2', label: 'Off', category: 'HELD_NOT_ATTENDED', color: '#1a73e8', created_at: 2 },
    ];

    expect(findDuplicateStatusLabel('  off ', existing)?.id).toBe('s2');
    expect(findDuplicateStatusLabel('off', existing, 's2')).toBeUndefined();
    expect(findDuplicateStatusLabel('Cancelled', existing)).toBeUndefined();

    // Since "Off" is already used as Missed, excluded fallback skips "Off" and chooses "Class Off"
    expect(pickAutoExcludedStatusLabel('off', existing)).toBe('Class Off');
    expect(pickAutoExcludedStatusLabel('pending', existing)).toBe('Pending');

    // Unique inherited creation label disambiguates when name is already taken
    expect(pickUniqueStatusLabel('Off', existing, 'EXCLUDED')).toBe('Off (Excluded)');
    expect(pickUniqueStatusLabel('Holiday', existing, 'EXCLUDED')).toBe('Holiday');
  });

  it('sorts, appends, and reorders statuses by sort_order with created_at fallback', () => {
    const statuses: Status[] = [
      { id: 'pending', label: 'Pending', category: 'EXCLUDED', color: '#5f6368', created_at: 10 },
      { id: 'off', label: 'Off', category: 'EXCLUDED', color: '#5f6368', created_at: 20, sort_order: 2 },
      { id: 'present', label: 'Present', category: 'ATTENDED', color: '#1e8e3e', created_at: 30, sort_order: 0 },
      { id: 'absent', label: 'Absent', category: 'HELD_NOT_ATTENDED', color: '#d93025', created_at: 40, sort_order: 1 },
    ];

    // Items with explicit sort_order appear first in sort_order, followed by unnumbered items by created_at
    expect(sortStatuses(statuses).map((s) => s.id)).toEqual([
      'present',
      'absent',
      'off',
      'pending',
    ]);
    expect(getNextStatusSortOrder(statuses)).toBe(3);
    expect(getNextStatusSortOrder([])).toBe(0);

    const ordered = sortStatuses(statuses);
    expect(reorderStatusIds(ordered, 3, 1)).toEqual(['present', 'pending', 'absent', 'off']);
    expect(reorderStatusIds(ordered, 0, 2)).toEqual(['absent', 'off', 'present', 'pending']);
    expect(reorderStatusIds(ordered, 0, 0)).toBeNull();
    expect(reorderStatusIds(ordered, -1, 1)).toBeNull();
    expect(reorderStatusIds(ordered, 0, 10)).toBeNull();

    // Backup payload sanitizer preserves valid sort_order and rejects negative sort_order
    const cleanWithOrder = sanitizeBackupPayload({
      version: 1,
      subjects: [],
      statuses: [
        { id: 'st1', label: 'Present', category: 'ATTENDED', color: '#1e8e3e', sort_order: 0, created_at: 1 },
        { id: 'st2', label: 'Absent', category: 'HELD_NOT_ATTENDED', color: '#d93025', sort_order: 2, created_at: 2 },
      ],
      slotTypes: [],
      sessions: [],
    });
    expect(cleanWithOrder).not.toBeNull();
    expect((cleanWithOrder!.statuses as Array<Record<string, unknown>>)[0].sort_order).toBe(0);
    expect((cleanWithOrder!.statuses as Array<Record<string, unknown>>)[1].sort_order).toBe(2);

    expect(
      sanitizeBackupPayload({
        version: 1,
        subjects: [],
        statuses: [
          { id: 'st1', label: 'Present', category: 'ATTENDED', color: '#1e8e3e', sort_order: -1, created_at: 1 },
        ],
        slotTypes: [],
        sessions: [],
      })
    ).toBeNull();
  });

  it('identifies and finds the reserved default Pending status', () => {
    const statuses: Status[] = [
      { id: 'st-p', label: 'Present', category: 'ATTENDED', color: '#1e8e3e', created_at: 1 },
      { id: 'st-att-pend', label: 'Pending', category: 'ATTENDED', color: '#1a73e8', created_at: 2 },
      { id: 'st-pend', label: ' Pending ', category: 'EXCLUDED', color: '#5f6368', created_at: 3 },
    ];

    expect(isPendingStatus(statuses[0])).toBe(false);
    expect(isPendingStatus(statuses[1])).toBe(false);
    expect(isPendingStatus(statuses[2])).toBe(true);
    expect(findPendingStatus(statuses)?.id).toBe('st-pend');
  });

  it('builds subject detail breakdown, logged vs upcoming split, streak, and what-if simulation', () => {
    const subj: Subject = {
      id: 'sub-ssma',
      name: 'SSMA',
      color: '#5e35b1',
      disabled_mode: 'from_date',
      disabled_from: '2026-12-19',
      created_at: 1,
    };
    const slotTypes: SlotType[] = [
      {
        id: 'slot-lec',
        name: 'Lecture 1',
        start_time: '09:00',
        end_time: '10:00',
        weighting_mode: 'PER_HOUR',
        default_duration_hours: 1,
        created_at: 1,
      },
      {
        id: 'slot-lab',
        name: 'Lab',
        start_time: '10:00',
        end_time: '12:00',
        weighting_mode: 'FIXED',
        default_duration_hours: 2,
        created_at: 2,
      },
    ];
    const customStatuses: Status[] = [
      ...statuses,
      {
        id: 'st-duty',
        label: 'Duty Leave',
        category: 'ATTENDED',
        color: '#1a73e8',
        created_at: 4,
      },
    ];
    const subjSessions: Session[] = [
      makeSession({
        id: 'l1',
        date: '2026-12-14',
        start_time: '09:00',
        end_time: '10:00',
        slot_type_id: 'slot-lec',
        subject_id: 'sub-ssma',
        status_id: 'st-ab',
        points: 1,
      }),
      makeSession({
        id: 'l2',
        date: '2026-12-15',
        start_time: '10:00',
        end_time: '12:00',
        slot_type_id: 'slot-lab',
        subject_id: 'sub-ssma',
        status_id: 'st-p',
        points: 2,
      }),
      makeSession({
        id: 'l3',
        date: '2026-12-17',
        start_time: '09:00',
        end_time: '10:00',
        slot_type_id: 'slot-lec',
        subject_id: 'sub-ssma',
        status_id: 'st-duty',
        points: 1,
      }),
      makeSession({
        id: 'l4',
        date: '2026-12-18',
        start_time: '09:00',
        end_time: '10:00',
        subject_id: 'sub-ssma',
        status_id: 'st-h',
        points: 1,
      }),
      // Future sessions (>= 2026-12-19) are excluded by disabled_from and marked upcoming
      makeSession({
        id: 'u1',
        date: '2026-12-21',
        start_time: '09:00',
        end_time: '10:00',
        subject_id: 'sub-ssma',
        status_id: 'st-p',
        points: 1,
      }),
    ];

    const report = buildSubjectDetailReport(
      subj,
      subjSessions,
      customStatuses,
      slotTypes,
      '2026-12-18'
    );

    expect(report.loggedEntries.map((e) => e.session.id)).toEqual(['l4', 'l3', 'l2', 'l1']);
    expect(report.upcomingEntries.map((e) => e.session.id)).toEqual(['u1']);
    expect(report.disabledSessionCount).toBe(1);
    expect(report.disabledPoints).toBe(1);
    expect(report.attendedSessionCount).toBe(2);
    expect(report.missedSessionCount).toBe(1);
    expect(report.excludedStatusSessionCount).toBe(1);
    expect(report.countedSessionCount).toBe(3);
    expect(report.streak).toEqual({ kind: 'ATTENDED', count: 2 });
    expect(report.recentCountedEntries.map((e) => e.session.id)).toEqual(['l1', 'l2', 'l3']);
    expect(
      report.statusBreakdown.map((b) => ({
        label: b.status.label,
        count: b.sessionCount,
        pts: b.points,
      }))
    ).toEqual([
      { label: 'P', count: 1, pts: 2 },
      { label: 'AB', count: 1, pts: 1 },
      { label: 'H', count: 1, pts: 1 },
      { label: 'Duty Leave', count: 1, pts: 1 },
    ]);

    // Simulated what-if: currently 3/4 (75%), attending +1 -> 4/5 (80%, can miss 0), missing +1 -> 3/5 (60%, need +3)
    const plusAttend = simulateSubjectWhatIf(3, 4, 1, 0, 75);
    expect(plusAttend.projectedPercentage).toBe(80);
    expect(plusAttend.guidance).toEqual({
      kind: 'on_track',
      canMissPoints: 0,
      needAttendPoints: 0,
    });

    const plusMiss = simulateSubjectWhatIf(3, 4, 0, 1, 75);
    expect(plusMiss.projectedPercentage).toBe(60);
    expect(plusMiss.guidance).toEqual({
      kind: 'below_target',
      canMissPoints: 0,
      needAttendPoints: 3,
    });
  });
});

