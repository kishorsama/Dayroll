import { describe, expect, it } from 'vitest';
import type { Session, Status, Subject } from '../types';
import {
  calculateAttendanceSummary,
  getTargetGuidance,
  isSessionExcludedBySubject,
} from './attendance';
import {
  computeDefaultPoints,
  computeDragRange,
  computeMovedSessionTimes,
  computePointsAfterSessionUpdate,
  computeResizedSessionTimes,
  formatDurationCompact,
  formatLocalDate,
  formatShortDateLabel,
  packDaySessions,
  parseLocalDate,
  snapMinutes,
} from './time';

const subjects: Subject[] = [
  { id: 's1', name: 'DBMS', disabled_mode: 'none', disabled_from: null, created_at: 1 },
  { id: 's2', name: 'DBMS Lab', disabled_mode: 'none', disabled_from: null, created_at: 2 },
  { id: 's3', name: 'Elective', disabled_mode: 'all', disabled_from: null, created_at: 3 },
  {
    id: 's4',
    name: 'AI Audit',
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

  it('computes default points for FIXED vs PER_HOUR weighting', () => {
    expect(computeDefaultPoints('FIXED', '08:15', '10:15')).toBe(1);
    expect(computeDefaultPoints('PER_HOUR', '08:15', '10:15')).toBe(2);
    expect(computeDefaultPoints('PER_HOUR', '10:30', '12:00')).toBe(1.5);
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

    // Move preserves points
    const lecSession = { start_time: '10:30', end_time: '11:30', points: 1 };
    expect(computePointsAfterSessionUpdate(lecSession, '13:00', '14:00', 'move')).toBe(1);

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
});

