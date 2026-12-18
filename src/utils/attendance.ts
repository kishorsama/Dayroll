import type { Semester, Session, SlotType, Status, StatusCategory, Subject } from '../types';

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

export interface DailyAttendanceStats {
  date: string;
  attendedPoints: number;
  heldPoints: number;
  excludedByStatusPoints: number;
  excludedByDisablePoints: number;
  percentage: number | null;
  activeSessionCount: number;
  totalSessionCount: number;
  attendedCount: number;
  missedCount: number;
  excludedCount: number;
}

export interface MonthAttendanceSummary {
  year: number;
  month: number; // 0-11
  attendedPoints: number;
  heldPoints: number;
  excludedPoints: number;
  percentage: number | null;
  activeDayCount: number;
  loggedDayCount: number;
}

export function sortSubjectsAlphabetically<T extends Pick<Subject, 'name' | 'created_at'>>(
  subjects: readonly T[]
): T[] {
  return [...subjects].sort(
    (a, b) =>
      a.name.trim().localeCompare(b.name.trim(), undefined, {
        sensitivity: 'base',
        numeric: true,
      }) || a.created_at - b.created_at
  );
}

export function sortStatuses<T extends Pick<Status, 'sort_order' | 'created_at'>>(
  statuses: readonly T[]
): T[] {
  return [...statuses].sort((a, b) => {
    const aHasOrder = typeof a.sort_order === 'number' && Number.isFinite(a.sort_order);
    const bHasOrder = typeof b.sort_order === 'number' && Number.isFinite(b.sort_order);
    if (aHasOrder && bHasOrder && a.sort_order !== b.sort_order) {
      return a.sort_order! - b.sort_order!;
    }
    if (aHasOrder !== bHasOrder) {
      return aHasOrder ? -1 : 1;
    }
    return a.created_at - b.created_at;
  });
}

export function getNextStatusSortOrder(
  statuses: readonly Pick<Status, 'sort_order' | 'created_at'>[]
): number {
  if (statuses.length === 0) return 0;
  let maxOrder = -1;
  for (let i = 0; i < statuses.length; i += 1) {
    const ord = statuses[i].sort_order;
    const effective = typeof ord === 'number' && Number.isFinite(ord) ? ord : i;
    if (effective > maxOrder) maxOrder = effective;
  }
  return maxOrder + 1;
}

export function reorderStatusIds(
  statuses: readonly Pick<Status, 'id'>[],
  fromIndex: number,
  toIndex: number
): string[] | null {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= statuses.length ||
    toIndex >= statuses.length ||
    fromIndex === toIndex
  ) {
    return null;
  }
  const ids = statuses.map((s) => s.id);
  const [moved] = ids.splice(fromIndex, 1);
  ids.splice(toIndex, 0, moved);
  return ids;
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

type ClassifiedSession =
  | {
      subject: Subject;
      pts: number;
      outcome: 'DISABLED' | Status['category'];
    }
  | null;

function classifySession(
  session: Session,
  subjectById: Map<string, Subject>,
  statusById: Map<string, Status>
): ClassifiedSession {
  const subject = subjectById.get(session.subject_id);
  const status = statusById.get(session.status_id);
  if (!subject || !status) return null;
  const rawPts = Number(session.points);
  const pts = Number.isFinite(rawPts) && rawPts > 0 ? rawPts : 0;
  const outcome = isSessionExcludedBySubject(session.date, subject)
    ? 'DISABLED'
    : status.category;
  return { subject, pts, outcome };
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
    const classified = classifySession(session, subjectById, statusById);
    if (!classified) continue;

    const { subject, pts, outcome } = classified;
    const subjStat = statsMap.get(subject.id);
    if (!subjStat) continue;

    subjStat.totalSessionCount += 1;
    overallTotalCount += 1;

    if (outcome === 'DISABLED') {
      subjStat.excludedByDisablePoints = roundPoints(subjStat.excludedByDisablePoints + pts);
      overallExcluded = roundPoints(overallExcluded + pts);
      continue;
    }

    subjStat.activeSessionCount += 1;
    overallActiveCount += 1;

    if (outcome === 'ATTENDED') {
      subjStat.attendedPoints = roundPoints(subjStat.attendedPoints + pts);
      subjStat.heldPoints = roundPoints(subjStat.heldPoints + pts);
      overallAttended = roundPoints(overallAttended + pts);
      overallHeld = roundPoints(overallHeld + pts);
    } else if (outcome === 'HELD_NOT_ATTENDED') {
      subjStat.heldPoints = roundPoints(subjStat.heldPoints + pts);
      overallHeld = roundPoints(overallHeld + pts);
    } else {
      subjStat.excludedByStatusPoints = roundPoints(subjStat.excludedByStatusPoints + pts);
      overallExcluded = roundPoints(overallExcluded + pts);
    }
  }

  const bySubject: SubjectStats[] = [];
  for (const subject of sortSubjectsAlphabetically(subjects)) {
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

/** Computes point-weighted attendance stats grouped by YYYY-MM-DD calendar date. */
export function calculateDailyAttendanceMap(
  sessions: Session[],
  subjects: Subject[],
  statuses: Status[]
): Map<string, DailyAttendanceStats> {
  const subjectById = new Map(subjects.map((s) => [s.id, s]));
  const statusById = new Map(statuses.map((st) => [st.id, st]));
  const map = new Map<string, DailyAttendanceStats>();

  for (const session of sessions) {
    const classified = classifySession(session, subjectById, statusById);
    if (!classified) continue;

    let dayStat = map.get(session.date);
    if (!dayStat) {
      dayStat = {
        date: session.date,
        attendedPoints: 0,
        heldPoints: 0,
        excludedByStatusPoints: 0,
        excludedByDisablePoints: 0,
        percentage: null,
        activeSessionCount: 0,
        totalSessionCount: 0,
        attendedCount: 0,
        missedCount: 0,
        excludedCount: 0,
      };
      map.set(session.date, dayStat);
    }

    const { pts, outcome } = classified;
    dayStat.totalSessionCount += 1;

    if (outcome === 'DISABLED') {
      dayStat.excludedByDisablePoints = roundPoints(dayStat.excludedByDisablePoints + pts);
      dayStat.excludedCount += 1;
      continue;
    }

    dayStat.activeSessionCount += 1;
    if (outcome === 'ATTENDED') {
      dayStat.attendedPoints = roundPoints(dayStat.attendedPoints + pts);
      dayStat.heldPoints = roundPoints(dayStat.heldPoints + pts);
      dayStat.attendedCount += 1;
    } else if (outcome === 'HELD_NOT_ATTENDED') {
      dayStat.heldPoints = roundPoints(dayStat.heldPoints + pts);
      dayStat.missedCount += 1;
    } else {
      dayStat.excludedByStatusPoints = roundPoints(dayStat.excludedByStatusPoints + pts);
      dayStat.excludedCount += 1;
    }
  }

  for (const dayStat of map.values()) {
    dayStat.percentage =
      dayStat.heldPoints > 0
        ? roundPoints((dayStat.attendedPoints / dayStat.heldPoints) * 100)
        : null;
  }

  return map;
}

/** Aggregates daily attendance stats for a given calendar month (month is 0-indexed). */
export function calculateMonthAttendanceSummary(
  dailyMap: Map<string, DailyAttendanceStats>,
  year: number,
  month: number
): MonthAttendanceSummary {
  const prefix = `${year}-${String(month + 1).padStart(2, '0')}-`;
  let attendedPoints = 0;
  let heldPoints = 0;
  let excludedPoints = 0;
  let activeDayCount = 0;
  let loggedDayCount = 0;

  for (const [dateStr, dayStat] of dailyMap.entries()) {
    if (!dateStr.startsWith(prefix)) continue;
    loggedDayCount += 1;
    if (dayStat.heldPoints > 0) activeDayCount += 1;
    attendedPoints = roundPoints(attendedPoints + dayStat.attendedPoints);
    heldPoints = roundPoints(heldPoints + dayStat.heldPoints);
    excludedPoints = roundPoints(
      excludedPoints + dayStat.excludedByDisablePoints + dayStat.excludedByStatusPoints
    );
  }

  return {
    year,
    month,
    attendedPoints,
    heldPoints,
    excludedPoints,
    percentage: heldPoints > 0 ? roundPoints((attendedPoints / heldPoints) * 100) : null,
    activeDayCount,
    loggedDayCount,
  };
}

export interface TargetGuidance {
  kind: 'no_data' | 'on_track' | 'below_target';
  /** If on_track: how many points can be missed without dropping below target. */
  canMissPoints: number;
  /** If below_target: how many consecutive attended points are needed to reach target. */
  needAttendPoints: number;
}

export type AttendanceGradeTier = 'none' | 'target' | 'good' | 'low' | 'critical';

export interface AttendanceGradeStyle {
  tier: AttendanceGradeTier;
  label: string;
  textHex: string;
  barHex: string;
  pillBgHex: string;
  pillBorderHex: string;
}

export function getAttendanceGradeThresholds(targetPercentage: number): {
  target: number;
  good: number;
  low: number;
} {
  const target = Math.max(1, Math.min(100, targetPercentage));
  const good = Math.max(0, target - 15);
  const low = Math.max(0, target - 30);
  return { target, good, low };
}

/**
 * Maps an attendance percentage to a 4-tier grading color palette relative to targetPercentage
 * (at default 75%: >=75% Green, 60-74% Amber, 45-59% Orange, <45% Red).
 */
export function getAttendanceGrade(
  percentage: number | null,
  targetPercentage: number,
  isDark = false
): AttendanceGradeStyle {
  if (percentage === null) {
    return isDark
      ? {
          tier: 'none',
          label: 'No data',
          textHex: '#9aa0a6',
          barHex: 'transparent',
          pillBgHex: '#282a2e',
          pillBorderHex: '#3c4043',
        }
      : {
          tier: 'none',
          label: 'No data',
          textHex: '#747775',
          barHex: 'transparent',
          pillBgHex: '#f0f4f9',
          pillBorderHex: '#eceff3',
        };
  }

  const { target, good, low } = getAttendanceGradeThresholds(targetPercentage);

  if (percentage >= target) {
    return isDark
      ? {
          tier: 'target',
          label: 'On target',
          textHex: '#81c995',
          barHex: '#34a853',
          pillBgHex: '#183324',
          pillBorderHex: '#265339',
        }
      : {
          tier: 'target',
          label: 'On target',
          textHex: '#0b8043',
          barHex: '#1e8e3e',
          pillBgHex: '#e6f4ea',
          pillBorderHex: '#ceead6',
        };
  }

  if (good > 0 && percentage >= good) {
    return isDark
      ? {
          tier: 'good',
          label: 'Good',
          textHex: '#fdd663',
          barHex: '#fbbc04',
          pillBgHex: '#352b14',
          pillBorderHex: '#59461d',
        }
      : {
          tier: 'good',
          label: 'Good',
          textHex: '#9a5200',
          barHex: '#f29900',
          pillBgHex: '#fef7e0',
          pillBorderHex: '#fde293',
        };
  }

  if (low > 0 && percentage >= low) {
    return isDark
      ? {
          tier: 'low',
          label: 'Low',
          textHex: '#fcad70',
          barHex: '#fa7b17',
          pillBgHex: '#392414',
          pillBorderHex: '#61391d',
        }
      : {
          tier: 'low',
          label: 'Low',
          textHex: '#b84a00',
          barHex: '#fa7b17',
          pillBgHex: '#feefe3',
          pillBorderHex: '#fdc69c',
        };
  }

  return isDark
    ? {
        tier: 'critical',
        label: 'Critical',
        textHex: '#f28b82',
        barHex: '#ea4335',
        pillBgHex: '#3c1e1e',
        pillBorderHex: '#682b2b',
      }
    : {
        tier: 'critical',
        label: 'Critical',
        textHex: '#c5221f',
        barHex: '#ea4335',
        pillBgHex: '#fce8e6',
        pillBorderHex: '#fad2cf',
      };
}

export interface SemesterSummaryItem {
  semester: Semester;
  attendedPoints: number;
  heldPoints: number;
  excludedPoints: number;
  percentage: number | null;
  activeSessionCount: number;
  totalSessionCount: number;
  loggedDayCount: number;
}

export function isSubjectInSemester(
  subject: Pick<Subject, 'semester_id'>,
  semesterId: string | null | undefined
): boolean {
  if (!semesterId) return true;
  return !subject.semester_id || subject.semester_id === semesterId;
}

export function filterSubjectsBySemester<T extends Pick<Subject, 'semester_id'>>(
  subjects: T[],
  semesterId: string | null | undefined
): T[] {
  if (!semesterId) return subjects;
  return subjects.filter((s) => isSubjectInSemester(s, semesterId));
}

export function isDateInSemester(
  dateStr: string,
  semester?: Pick<Semester, 'start_date' | 'end_date'> | null
): boolean {
  if (!semester) return true;
  return dateStr >= semester.start_date && dateStr <= semester.end_date;
}

/**
 * Resolves the subject_id after a session popover date change.
 * Existing or duplicated sessions preserve their original subject across date edits.
 */
export function resolveSubjectIdOnDateChange({
  nextDate,
  currentSubjectId,
  preserveExistingSubject,
  subjects,
  semesters,
  activeSemester,
}: {
  nextDate: string;
  currentSubjectId: string;
  preserveExistingSubject: boolean;
  subjects: Subject[];
  semesters: Semester[];
  activeSemester: Semester | null;
}): string {
  if (preserveExistingSubject || !/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
    return currentSubjectId;
  }
  const nextSem = semesters.find((sem) => isDateInSemester(nextDate, sem)) ?? activeSemester;
  const nextPool = filterSubjectsBySemester(subjects, nextSem?.id ?? null);
  if (currentSubjectId && nextPool.some((s) => s.id === currentSubjectId)) {
    return currentSubjectId;
  }
  const fallback = nextPool.find((s) => s.disabled_mode === 'none') ?? nextPool[0];
  return fallback?.id ?? '';
}

export function filterSessionsBySemester(
  sessions: Session[],
  semester?: Pick<Semester, 'start_date' | 'end_date'> | null
): Session[] {
  if (!semester) return sessions;
  return sessions.filter((s) => isDateInSemester(s.date, semester));
}

export function findOverlappingSemester(
  candidate: { id?: string; start_date: string; end_date: string },
  semesters: Semester[]
): Semester | undefined {
  if (!candidate.start_date || !candidate.end_date) return undefined;
  return semesters.find(
    (sem) =>
      sem.id !== candidate.id &&
      sem.start_date <= candidate.end_date &&
      candidate.start_date <= sem.end_date
  );
}

function parseUtcDayNumber(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Math.floor(Date.UTC(y || 1970, (m || 1) - 1, d || 1) / 86400000);
}

export function getSemesterProgress(
  semester: Pick<Semester, 'start_date' | 'end_date'>,
  todayStr: string
): {
  status: 'upcoming' | 'active' | 'completed';
  totalDays: number;
  elapsedDays: number;
} {
  const startDay = parseUtcDayNumber(semester.start_date);
  const endDay = parseUtcDayNumber(semester.end_date);
  const todayDay = parseUtcDayNumber(todayStr);
  const totalDays = Math.max(1, endDay - startDay + 1);

  if (todayDay < startDay) {
    return { status: 'upcoming', totalDays, elapsedDays: 0 };
  }
  if (todayDay > endDay) {
    return { status: 'completed', totalDays, elapsedDays: totalDays };
  }
  return {
    status: 'active',
    totalDays,
    elapsedDays: Math.min(totalDays, Math.max(1, todayDay - startDay + 1)),
  };
}

export function calculateSemesterSummaries(
  sessions: Session[],
  subjects: Subject[],
  statuses: Status[],
  semesters: Semester[]
): SemesterSummaryItem[] {
  return semesters.map((semester) => {
    const scopedSessions = filterSessionsBySemester(sessions, semester);
    const scopedSubjects = filterSubjectsBySemester(subjects, semester.id);
    const summary = calculateAttendanceSummary(scopedSessions, scopedSubjects, statuses);
    const uniqueDays = new Set(scopedSessions.map((s) => s.date));
    return {
      semester,
      attendedPoints: summary.overall.attendedPoints,
      heldPoints: summary.overall.heldPoints,
      excludedPoints: summary.overall.excludedPoints,
      percentage: summary.overall.percentage,
      activeSessionCount: summary.overall.activeSessionCount,
      totalSessionCount: summary.overall.totalSessionCount,
      loggedDayCount: uniqueDays.size,
    };
  });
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

export function formatStatusCategoryHint(category: StatusCategory): string {
  switch (category) {
    case 'ATTENDED':
      return 'Attended';
    case 'HELD_NOT_ATTENDED':
      return 'Missed';
    case 'EXCLUDED':
      return 'Excluded';
  }
}

export function isPendingStatus(
  status: Pick<Status, 'label' | 'category'>
): boolean {
  return (
    status.category === 'EXCLUDED' &&
    status.label.trim().toLowerCase() === 'pending'
  );
}

export function findPendingStatus<T extends Pick<Status, 'label' | 'category'>>(
  statuses: readonly T[]
): T | undefined {
  return (
    statuses.find(isPendingStatus) ??
    statuses.find(
      (st) =>
        st.category === 'EXCLUDED' &&
        st.label.trim().toLowerCase() === 'room pending'
    )
  );
}

export function findDuplicateStatusLabel<T extends Pick<Status, 'id' | 'label'>>(
  label: string,
  statuses: readonly T[],
  excludeId?: string
): T | undefined {
  const norm = label.trim().toLowerCase();
  if (!norm) return undefined;
  return statuses.find(
    (st) => st.id !== excludeId && st.label.trim().toLowerCase() === norm
  );
}

export function pickUniqueStatusLabel(
  desiredLabel: string,
  existingStatuses: readonly Pick<Status, 'label'>[],
  category?: StatusCategory
): string {
  const base = desiredLabel.trim() || 'Status';
  const used = new Set(existingStatuses.map((st) => st.label.trim().toLowerCase()));
  if (!used.has(base.toLowerCase())) {
    return base;
  }

  if (category) {
    const withCat = `${base} (${formatStatusCategoryHint(category)})`;
    if (!used.has(withCat.toLowerCase())) {
      return withCat;
    }
    let idx = 2;
    while (used.has(`${base} (${formatStatusCategoryHint(category)} ${idx})`.toLowerCase())) {
      idx += 1;
    }
    return `${base} (${formatStatusCategoryHint(category)} ${idx})`;
  }

  let idx = 2;
  while (used.has(`${base} ${idx}`.toLowerCase())) {
    idx += 1;
  }
  return `${base} ${idx}`;
}

export function pickAutoExcludedStatusLabel(
  kind: 'pending' | 'off',
  existingStatuses: readonly Pick<Status, 'label'>[]
): string {
  const used = new Set(existingStatuses.map((st) => st.label.trim().toLowerCase()));
  const candidates =
    kind === 'off'
      ? ['Off', 'Class Off', 'Cancelled', 'No Class']
      : ['Pending', 'Room Pending', 'Unmarked'];

  for (const cand of candidates) {
    if (!used.has(cand.toLowerCase())) {
      return cand;
    }
  }

  const base = kind === 'off' ? 'Class Off' : 'Pending';
  let idx = 2;
  while (used.has(`${base} ${idx}`.toLowerCase())) {
    idx += 1;
  }
  return `${base} ${idx}`;
}

export interface SubjectStatusBreakdownItem {
  status: Status;
  sessionCount: number;
  points: number;
}

export interface SubjectSessionEntry {
  session: Session;
  status: Status;
  slotType: SlotType | null;
  points: number;
  excludedByDisable: boolean;
  outcome: 'DISABLED' | StatusCategory;
  isUpcoming: boolean;
}

export interface SubjectStreakSummary {
  kind: 'ATTENDED' | 'HELD_NOT_ATTENDED' | 'NONE';
  count: number;
}

export interface SubjectDetailReport {
  loggedEntries: SubjectSessionEntry[];
  upcomingEntries: SubjectSessionEntry[];
  recentCountedEntries: SubjectSessionEntry[];
  streak: SubjectStreakSummary;
  statusBreakdown: SubjectStatusBreakdownItem[];
  disabledSessionCount: number;
  disabledPoints: number;
  countedSessionCount: number;
  attendedSessionCount: number;
  missedSessionCount: number;
  excludedStatusSessionCount: number;
  upcomingCountedSessionCount: number;
}

export interface SubjectWhatIfResult {
  projectedAttendedPoints: number;
  projectedHeldPoints: number;
  projectedPercentage: number | null;
  guidance: TargetGuidance;
}

function compareEntriesAsc(a: SubjectSessionEntry, b: SubjectSessionEntry): number {
  return (
    a.session.date.localeCompare(b.session.date) ||
    a.session.start_time.localeCompare(b.session.start_time) ||
    a.session.created_at - b.session.created_at
  );
}

function compareEntriesDesc(a: SubjectSessionEntry, b: SubjectSessionEntry): number {
  return (
    b.session.date.localeCompare(a.session.date) ||
    b.session.start_time.localeCompare(a.session.start_time) ||
    b.session.created_at - a.session.created_at
  );
}

/**
 * Builds per-status breakdowns, recent streak/history, and past vs. upcoming session
 * entries for a single subject within the caller's scoped sessions.
 */
export function buildSubjectDetailReport(
  subject: Subject,
  sessions: readonly Session[],
  statuses: readonly Status[],
  slotTypes: readonly SlotType[],
  todayStr: string
): SubjectDetailReport {
  const statusById = new Map(statuses.map((st) => [st.id, st]));
  const slotById = new Map(slotTypes.map((sl) => [sl.id, sl]));
  const breakdownByStatusId = new Map<string, SubjectStatusBreakdownItem>();

  const loggedEntries: SubjectSessionEntry[] = [];
  const upcomingEntries: SubjectSessionEntry[] = [];
  const countedEntries: SubjectSessionEntry[] = [];

  let disabledSessionCount = 0;
  let disabledPoints = 0;
  let attendedSessionCount = 0;
  let missedSessionCount = 0;
  let excludedStatusSessionCount = 0;
  let upcomingCountedSessionCount = 0;

  for (const session of sessions) {
    if (session.subject_id !== subject.id) continue;
    const status = statusById.get(session.status_id);
    if (!status) continue;

    const rawPts = Number(session.points);
    const pts = Number.isFinite(rawPts) && rawPts > 0 ? rawPts : 0;
    const excludedByDisable = isSessionExcludedBySubject(session.date, subject);
    const outcome: 'DISABLED' | StatusCategory = excludedByDisable
      ? 'DISABLED'
      : status.category;
    const isUpcoming = session.date > todayStr;

    const entry: SubjectSessionEntry = {
      session,
      status,
      slotType: session.slot_type_id ? slotById.get(session.slot_type_id) ?? null : null,
      points: pts,
      excludedByDisable,
      outcome,
      isUpcoming,
    };

    if (isUpcoming) {
      upcomingEntries.push(entry);
    } else {
      loggedEntries.push(entry);
    }

    if (outcome === 'DISABLED') {
      disabledSessionCount += 1;
      disabledPoints = roundPoints(disabledPoints + pts);
      continue;
    }

    const existing = breakdownByStatusId.get(status.id);
    if (existing) {
      existing.sessionCount += 1;
      existing.points = roundPoints(existing.points + pts);
    } else {
      breakdownByStatusId.set(status.id, {
        status,
        sessionCount: 1,
        points: pts,
      });
    }

    if (outcome === 'ATTENDED') {
      attendedSessionCount += 1;
      countedEntries.push(entry);
      if (isUpcoming) upcomingCountedSessionCount += 1;
    } else if (outcome === 'HELD_NOT_ATTENDED') {
      missedSessionCount += 1;
      countedEntries.push(entry);
      if (isUpcoming) upcomingCountedSessionCount += 1;
    } else {
      excludedStatusSessionCount += 1;
    }
  }

  loggedEntries.sort(compareEntriesDesc);
  upcomingEntries.sort(compareEntriesAsc);
  countedEntries.sort(compareEntriesAsc);

  const recentCountedEntries = countedEntries.slice(-12);
  let streak: SubjectStreakSummary = { kind: 'NONE', count: 0 };
  if (countedEntries.length > 0) {
    const latestOutcome = countedEntries[countedEntries.length - 1].outcome;
    if (latestOutcome === 'ATTENDED' || latestOutcome === 'HELD_NOT_ATTENDED') {
      let count = 0;
      for (let i = countedEntries.length - 1; i >= 0; i -= 1) {
        if (countedEntries[i].outcome === latestOutcome) count += 1;
        else break;
      }
      streak = { kind: latestOutcome, count };
    }
  }

  const statusBreakdown = sortStatuses(statuses)
    .map((st) => breakdownByStatusId.get(st.id))
    .filter((item): item is SubjectStatusBreakdownItem => Boolean(item));

  return {
    loggedEntries,
    upcomingEntries,
    recentCountedEntries,
    streak,
    statusBreakdown,
    disabledSessionCount,
    disabledPoints,
    countedSessionCount: attendedSessionCount + missedSessionCount,
    attendedSessionCount,
    missedSessionCount,
    excludedStatusSessionCount,
    upcomingCountedSessionCount,
  };
}

/** Projects attendance percentage and target guidance after simulated attended/missed points. */
export function simulateSubjectWhatIf(
  attendedPoints: number,
  heldPoints: number,
  addAttendedPoints: number,
  addMissedPoints: number,
  targetPercentage: number
): SubjectWhatIfResult {
  const safeAttend =
    Number.isFinite(addAttendedPoints) && addAttendedPoints > 0 ? addAttendedPoints : 0;
  const safeMiss =
    Number.isFinite(addMissedPoints) && addMissedPoints > 0 ? addMissedPoints : 0;
  const projectedAttendedPoints = roundPoints(attendedPoints + safeAttend);
  const projectedHeldPoints = roundPoints(heldPoints + safeAttend + safeMiss);
  const projectedPercentage =
    projectedHeldPoints > 0
      ? roundPoints((projectedAttendedPoints / projectedHeldPoints) * 100)
      : null;

  return {
    projectedAttendedPoints,
    projectedHeldPoints,
    projectedPercentage,
    guidance: getTargetGuidance(
      projectedAttendedPoints,
      projectedHeldPoints,
      targetPercentage
    ),
  };
}

