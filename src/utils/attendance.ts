import type { Session, Status, Subject } from '../types';

export interface SubjectStats {
  subject: Subject;
  attendedPoints: number;
  heldPoints: number;
  excludedByStatusPoints: number;
  excludedByDisablePoints: number;
  percentage: number | null;
  activeSessionCount: number;
  totalSessionCount: number;
}

export interface AttendanceSummary {
  overall: {
    attendedPoints: number;
    heldPoints: number;
    excludedPoints: number;
    percentage: number | null;
    activeSessionCount: number;
    totalSessionCount: number;
  };
  bySubject: SubjectStats[];
  subjectMap: Map<string, SubjectStats>;
}

/**
 * Returns true if a session should be ignored in attendance calculations
 * because its subject is disabled globally ('all') or from a cutoff date forward ('from_date').
 */
export function isSessionExcludedBySubject(
  sessionDate: string,
  subject?: Pick<Subject, 'disabled_mode' | 'disabled_from'>
): boolean {
  if (!subject) return true;
  if (subject.disabled_mode === 'all') return true;
  if (subject.disabled_mode === 'from_date' && subject.disabled_from) {
    return sessionDate >= subject.disabled_from;
  }
  return false;
}

export function roundPoints(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatPoints(value: number): string {
  const rounded = roundPoints(value);
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(/\.0$/, '');
}

export function formatPercentage(pct: number | null): string {
  if (pct === null) return '—';
  return `${pct.toFixed(1).replace(/\.0$/, '')}%`;
}

export function calculateAttendanceSummary(
  sessions: Session[],
  subjects: Subject[],
  statuses: Status[]
): AttendanceSummary {
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const statusById = new Map(statuses.map((st) => [st.id, st]));

  const statsMap = new Map<string, SubjectStats>();
  for (const subject of subjects) {
    statsMap.set(subject.id, {
      subject,
      attendedPoints: 0,
      heldPoints: 0,
      excludedByStatusPoints: 0,
      excludedByDisablePoints: 0,
      percentage: null,
      activeSessionCount: 0,
      totalSessionCount: 0,
    });
  }

  let overallAttended = 0;
  let overallHeld = 0;
  let overallExcluded = 0;
  let overallActiveCount = 0;
  let overallTotalCount = 0;

  for (const session of sessions) {
    const subject = subjectById.get(session.subject_id);
    const status = statusById.get(session.status_id);
    if (!subject || !status) continue;

    const pts = Math.max(0, Number(session.points) || 0);
    const subjStat = statsMap.get(subject.id);
    if (!subjStat) continue;

    subjStat.totalSessionCount += 1;
    overallTotalCount += 1;

    if (isSessionExcludedBySubject(session.date, subject)) {
      subjStat.excludedByDisablePoints = roundPoints(subjStat.excludedByDisablePoints + pts);
      overallExcluded = roundPoints(overallExcluded + pts);
      continue;
    }

    subjStat.activeSessionCount += 1;
    overallActiveCount += 1;

    if (status.category === 'ATTENDED') {
      subjStat.attendedPoints = roundPoints(subjStat.attendedPoints + pts);
      subjStat.heldPoints = roundPoints(subjStat.heldPoints + pts);
      overallAttended = roundPoints(overallAttended + pts);
      overallHeld = roundPoints(overallHeld + pts);
    } else if (status.category === 'HELD_NOT_ATTENDED') {
      subjStat.heldPoints = roundPoints(subjStat.heldPoints + pts);
      overallHeld = roundPoints(overallHeld + pts);
    } else {
      subjStat.excludedByStatusPoints = roundPoints(subjStat.excludedByStatusPoints + pts);
      overallExcluded = roundPoints(overallExcluded + pts);
    }
  }

  const bySubject: SubjectStats[] = [];
  for (const subject of subjects) {
    const stat = statsMap.get(subject.id)!;
    stat.percentage =
      stat.heldPoints > 0 ? roundPoints((stat.attendedPoints / stat.heldPoints) * 100) : null;
    bySubject.push(stat);
  }

  const overallPercentage =
    overallHeld > 0 ? roundPoints((overallAttended / overallHeld) * 100) : null;

  return {
    overall: {
      attendedPoints: overallAttended,
      heldPoints: overallHeld,
      excludedPoints: overallExcluded,
      percentage: overallPercentage,
      activeSessionCount: overallActiveCount,
      totalSessionCount: overallTotalCount,
    },
    bySubject,
    subjectMap: statsMap,
  };
}

export interface TargetGuidance {
  kind: 'no_data' | 'on_track' | 'below_target';
  /** If on_track: how many points can be missed without dropping below target. */
  canMissPoints: number;
  /** If below_target: how many consecutive attended points are needed to reach target. */
  needAttendPoints: number;
}

export function getTargetGuidance(
  attendedPoints: number,
  heldPoints: number,
  targetPercentage: number
): TargetGuidance {
  if (heldPoints <= 0) {
    return { kind: 'no_data', canMissPoints: 0, needAttendPoints: 0 };
  }
  const targetRatio = Math.max(0.01, Math.min(0.999, targetPercentage / 100));
  const currentRatio = attendedPoints / heldPoints;

  if (currentRatio >= targetRatio) {
    // attended / (held + x) >= targetRatio => x <= attended/targetRatio - held
    const canMiss = Math.floor(attendedPoints / targetRatio - heldPoints + 1e-9);
    return {
      kind: 'on_track',
      canMissPoints: Math.max(0, canMiss),
      needAttendPoints: 0,
    };
  }

  // (attended + x) / (held + x) >= targetRatio => x >= (targetRatio * held - attended) / (1 - targetRatio)
  const needed = Math.ceil(
    (targetRatio * heldPoints - attendedPoints) / (1 - targetRatio) - 1e-9
  );
  return {
    kind: 'below_target',
    canMissPoints: 0,
    needAttendPoints: Math.max(1, needed),
  };
}

