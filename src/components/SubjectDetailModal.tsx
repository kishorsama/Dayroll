import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Calendar,
  CalendarOff,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Flame,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
  Users,
  X,
} from 'lucide-react';
import type { Semester, Session, SlotType, Status, Subject } from '../types';
import {
  buildSubjectDetailReport,
  formatPercentage,
  formatPoints,
  formatStatusCategoryHint,
  getAttendanceGrade,
  getAttendanceGradeThresholds,
  getTargetGuidance,
  simulateSubjectWhatIf,
  type SubjectSessionEntry,
  type SubjectStats,
} from '../utils/attendance';
import { DEFAULT_SUBJECT_COLOR, hexToRgba } from '../utils/colors';
import { useTheme } from '../utils/theme';
import { formatShortDateLabel, parseLocalDate } from '../utils/time';

export type SubjectHistoryFilter = 'all' | 'attended' | 'missed' | 'excluded' | 'upcoming';

interface SubjectDetailModalProps {
  subject: Subject | null;
  summaryStats: SubjectStats | null;
  sessions: readonly Session[];
  statuses: readonly Status[];
  slotTypes: readonly SlotType[];
  todayStr: string;
  targetPercentage: number;
  activeSemester: Semester | null;
  onClose: () => void;
  onLogSession: (subject: Subject) => void;
  onEditSession: (
    session: Session,
    anchorRect: { left: number; top: number; width: number; height: number }
  ) => void;
  onJumpToDate: (dateStr: string) => void;
  onRequestDisableSubject: (subject: Subject) => void;
  onEnableSubject: (subject: Subject) => Promise<void>;
  readOnly?: boolean;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function formatMonthGroupLabel(dateStr: string): string {
  const date = parseLocalDate(dateStr);
  return date.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
}

function formatEntryDateLabel(dateStr: string, todayStr: string): string {
  const date = parseLocalDate(dateStr);
  const weekday = WEEKDAY_SHORT[date.getDay()] ?? '';
  const base = `${weekday}, ${formatShortDateLabel(dateStr)}`;
  const todayYear = parseLocalDate(todayStr).getFullYear();
  const suffix = date.getFullYear() !== todayYear ? ` ${date.getFullYear()}` : '';
  return `${base}${suffix}`;
}

function groupEntriesByMonth(
  entries: readonly SubjectSessionEntry[]
): Array<{ monthKey: string; label: string; items: SubjectSessionEntry[] }> {
  const groups: Array<{ monthKey: string; label: string; items: SubjectSessionEntry[] }> = [];
  const indexByKey = new Map<string, number>();

  for (const entry of entries) {
    const monthKey = entry.session.date.slice(0, 7);
    const existingIdx = indexByKey.get(monthKey);
    if (existingIdx !== undefined) {
      groups[existingIdx].items.push(entry);
    } else {
      indexByKey.set(monthKey, groups.length);
      groups.push({
        monthKey,
        label: formatMonthGroupLabel(entry.session.date),
        items: [entry],
      });
    }
  }
  return groups;
}

function matchesOutcomeFilter(
  entry: SubjectSessionEntry,
  filter: SubjectHistoryFilter
): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'upcoming':
      return entry.isUpcoming;
    case 'attended':
      return entry.outcome === 'ATTENDED';
    case 'missed':
      return entry.outcome === 'HELD_NOT_ATTENDED';
    case 'excluded':
      return entry.outcome === 'EXCLUDED' || entry.outcome === 'DISABLED';
  }
}

function matchesSlotAndQuery(
  entry: SubjectSessionEntry,
  slotFilter: string,
  normalizedQuery: string,
  todayStr: string
): boolean {
  if (slotFilter === '__CUSTOM__') {
    if (entry.slotType !== null) return false;
  } else if (slotFilter !== '__ALL__') {
    if (entry.slotType?.id !== slotFilter) return false;
  }

  if (!normalizedQuery) return true;
  const haystacks = [
    entry.session.date,
    formatEntryDateLabel(entry.session.date, todayStr),
    entry.session.start_time,
    entry.session.end_time,
    entry.status.label,
    entry.slotType?.name ?? '',
    entry.session.note ?? '',
    entry.session.room_source?.displayName ?? '',
    entry.session.room_source?.roomName ?? '',
  ];
  return haystacks.some((h) => h.toLowerCase().includes(normalizedQuery));
}

export function SubjectDetailModal({
  subject,
  summaryStats,
  sessions,
  statuses,
  slotTypes,
  todayStr,
  targetPercentage,
  activeSemester,
  onClose,
  onLogSession,
  onEditSession,
  onJumpToDate,
  onRequestDisableSubject,
  onEnableSubject,
  readOnly = false,
}: SubjectDetailModalProps) {
  const { isDark } = useTheme();
  const [simAttendPts, setSimAttendPts] = useState(0);
  const [simMissPts, setSimMissPts] = useState(0);
  const [outcomeFilter, setOutcomeFilter] = useState<SubjectHistoryFilter>('all');
  const [slotFilter, setSlotFilter] = useState<string>('__ALL__');
  const [searchQuery, setSearchQuery] = useState('');
  const [upcomingExpandedInAll, setUpcomingExpandedInAll] = useState(false);

  useEffect(() => {
    setSimAttendPts(0);
    setSimMissPts(0);
    setOutcomeFilter('all');
    setSlotFilter('__ALL__');
    setSearchQuery('');
    setUpcomingExpandedInAll(false);
  }, [subject?.id]);

  const report = useMemo(() => {
    if (!subject) return null;
    return buildSubjectDetailReport(subject, sessions, statuses, slotTypes, todayStr);
  }, [subject, sessions, statuses, slotTypes, todayStr]);

  const usedSlotOptions = useMemo(() => {
    if (!report) return { slots: [] as SlotType[], hasCustom: false };
    const seenIds = new Set<string>();
    let hasCustom = false;
    for (const entry of [...report.loggedEntries, ...report.upcomingEntries]) {
      if (entry.slotType) seenIds.add(entry.slotType.id);
      else hasCustom = true;
    }
    const slots = slotTypes.filter((sl) => seenIds.has(sl.id));
    return { slots, hasCustom };
  }, [report, slotTypes]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const { filteredLogged, filteredUpcoming } = useMemo(() => {
    if (!report) {
      return {
        filteredLogged: [] as SubjectSessionEntry[],
        filteredUpcoming: [] as SubjectSessionEntry[],
      };
    }

    if (outcomeFilter === 'upcoming') {
      return {
        filteredLogged: [],
        filteredUpcoming: report.upcomingEntries.filter((entry) =>
          matchesSlotAndQuery(entry, slotFilter, normalizedQuery, todayStr)
        ),
      };
    }

    return {
      filteredLogged: report.loggedEntries.filter(
        (entry) =>
          matchesOutcomeFilter(entry, outcomeFilter) &&
          matchesSlotAndQuery(entry, slotFilter, normalizedQuery, todayStr)
      ),
      filteredUpcoming: report.upcomingEntries.filter(
        (entry) =>
          matchesOutcomeFilter(entry, outcomeFilter) &&
          matchesSlotAndQuery(entry, slotFilter, normalizedQuery, todayStr)
      ),
    };
  }, [report, outcomeFilter, slotFilter, normalizedQuery, todayStr]);

  const loggedMonthGroups = useMemo(
    () => groupEntriesByMonth(filteredLogged),
    [filteredLogged]
  );
  const upcomingMonthGroups = useMemo(
    () => groupEntriesByMonth(filteredUpcoming),
    [filteredUpcoming]
  );

  if (!subject || !report) return null;

  const attendedPoints = summaryStats?.attendedPoints ?? 0;
  const heldPoints = summaryStats?.heldPoints ?? 0;
  const percentage = summaryStats?.percentage ?? null;
  const isDisabled = subject.disabled_mode !== 'none';

  const grade = getAttendanceGrade(percentage, targetPercentage, isDark);
  const thresholds = getAttendanceGradeThresholds(targetPercentage);
  const guidance = getTargetGuidance(attendedPoints, heldPoints, targetPercentage);

  const hasSimDelta = simAttendPts > 0 || simMissPts > 0;
  const simResult = simulateSubjectWhatIf(
    attendedPoints,
    heldPoints,
    simAttendPts,
    simMissPts,
    targetPercentage
  );
  const simGrade = getAttendanceGrade(
    simResult.projectedPercentage,
    targetPercentage,
    isDark
  );

  const totalSessionCount = report.loggedEntries.length + report.upcomingEntries.length;
  const excludedTotalCount = report.excludedStatusSessionCount + report.disabledSessionCount;
  const hasActiveListFilters =
    outcomeFilter !== 'all' || slotFilter !== '__ALL__' || Boolean(normalizedQuery);
  const showUpcomingInline =
    outcomeFilter === 'upcoming' ||
    (filteredUpcoming.length > 0 &&
      (filteredLogged.length === 0 ||
        outcomeFilter !== 'all' ||
        Boolean(normalizedQuery) ||
        upcomingExpandedInAll));

  const renderSessionRow = (entry: SubjectSessionEntry) => {
    const { session, status, slotType, points, excludedByDisable, isUpcoming } = entry;
    const statusBg = hexToRgba(status.color, isDark ? 0.2 : 0.12);
    const statusBorder = hexToRgba(status.color, isDark ? 0.42 : 0.3);

    const rowInner = (
      <>
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[13px] font-medium text-gcal-text">
              {formatEntryDateLabel(session.date, todayStr)}
            </span>
            <span className="inline-flex items-center gap-1 text-[11.5px] text-gcal-textMuted tabular-nums">
              <Clock className="w-3 h-3 shrink-0" />
              {session.start_time}–{session.end_time}
            </span>
            {slotType && (
              <span className="px-1.5 py-0.5 rounded-md bg-gcal-surfaceAlt border border-gcal-borderLight text-[10.5px] font-medium text-gcal-textMuted">
                {slotType.name}
              </span>
            )}
            {isUpcoming && (
              <span className="px-1.5 py-0.5 rounded-md bg-gcal-blueTint/70 text-gcal-blue text-[10px] font-semibold">
                Upcoming
              </span>
            )}
            {excludedByDisable && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-[10px] font-medium">
                <CalendarOff className="w-2.5 h-2.5" />
                Ignored (disabled)
              </span>
            )}
          </div>

          {(session.note || session.room_source) && (
            <div className="flex items-center gap-2 flex-wrap text-[11px] text-gcal-textSubtle">
              {session.note && (
                <span className="truncate max-w-full text-gcal-textMuted">
                  {session.note}
                </span>
              )}
              {session.room_source && (
                <span className="inline-flex items-center gap-1 text-gcal-textSubtle">
                  <Users className="w-3 h-3 text-gcal-blue shrink-0" />
                  <span>
                    From {session.room_source.displayName} · {session.room_source.roomName}
                  </span>
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className="px-2 py-0.5 rounded-full text-[11px] font-medium border inline-flex items-center gap-1.5"
            style={{
              backgroundColor: statusBg,
              borderColor: statusBorder,
              color: isDark ? '#e3e3e3' : '#1f1f1f',
            }}
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: status.color }}
            />
            <span>{status.label}</span>
            <span className="text-[10.5px] opacity-80 tabular-nums">
              · {formatPoints(points)} {points === 1 ? 'pt' : 'pts'}
            </span>
          </span>
          {!readOnly && (
            <Pencil className="w-3.5 h-3.5 text-gcal-textSubtle opacity-0 group-hover:opacity-100 transition-opacity hidden sm:block" />
          )}
        </div>
      </>
    );

    return (
      <div
        key={session.id}
        className={`flex items-stretch gap-1.5 rounded-xl border transition-colors ${
          excludedByDisable
            ? 'border-gcal-borderLight bg-gcal-shell/60 opacity-80'
            : readOnly
              ? 'border-gcal-borderLight bg-gcal-surface'
              : 'border-gcal-borderLight bg-gcal-surface hover:border-gcal-border'
        }`}
      >
        {readOnly ? (
          <div className="flex-1 min-w-0 px-3 py-2.5 flex items-center justify-between gap-2.5 text-left rounded-xl">
            {rowInner}
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                onEditSession(session, {
                  left: rect.left,
                  top: rect.top,
                  width: rect.width,
                  height: rect.height,
                });
              }}
              className="group flex-1 min-w-0 px-3 py-2.5 flex items-center justify-between gap-2.5 text-left rounded-l-xl hover:bg-gcal-hover/40 transition-colors"
            >
              {rowInner}
            </button>

            <button
              type="button"
              onClick={() => onJumpToDate(session.date)}
              title={`Open ${formatShortDateLabel(session.date)} in Timeline`}
              aria-label={`Open ${formatEntryDateLabel(session.date, todayStr)} in Timeline`}
              className="px-2.5 flex items-center justify-center border-l border-gcal-borderLight text-gcal-textMuted hover:text-gcal-blue hover:bg-gcal-hover/50 rounded-r-xl transition-colors shrink-0"
            >
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </>
        )}
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/35 dark:bg-black/65"
      onClick={onClose}
    >
      <div
        data-tour-subdialog="true"
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-[24px] sm:rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.05] dark:ring-white/10 overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="subject-detail-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="shrink-0 px-4 sm:px-6 py-3.5 sm:py-4 border-b border-gcal-border flex items-start sm:items-center justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span
                className="w-3.5 h-3.5 rounded-full shrink-0"
                style={{ backgroundColor: subject.color || DEFAULT_SUBJECT_COLOR }}
              />
              <h2
                id="subject-detail-modal-title"
                className="text-[17px] sm:text-[19px] font-medium text-gcal-text truncate"
              >
                {subject.name}
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gcal-surfaceAlt border border-gcal-borderLight text-[11px] font-medium text-gcal-textMuted">
                <Calendar className="w-3 h-3 text-gcal-blue" />
                {activeSemester
                  ? `${activeSemester.name} (${formatShortDateLabel(
                      activeSemester.start_date
                    )} – ${formatShortDateLabel(activeSemester.end_date)})`
                  : 'All time'}
              </span>
              {readOnly && (
                <span className="px-2 py-0.5 rounded-full bg-gcal-blueTint/70 text-gcal-blue text-[10.5px] font-medium">
                  Tour preview · read-only
                </span>
              )}
              {subject.disabled_mode === 'all' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gcal-surfaceAlt text-gcal-textMuted text-[11px]">
                  <CalendarOff className="w-3 h-3" /> All excluded
                </span>
              )}
              {subject.disabled_mode === 'from_date' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border border-amber-200 dark:border-amber-700/60 text-[11px]">
                  <CalendarOff className="w-3 h-3" /> Off ≥ {subject.disabled_from}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!readOnly && (
              <>
                <button
                  type="button"
                  onClick={() => onLogSession(subject)}
                  className="h-8 px-3 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium inline-flex items-center gap-1 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Log</span>
                  <span className="hidden sm:inline">session</span>
                </button>

                {isDisabled ? (
                  <button
                    type="button"
                    onClick={() => void onEnableSubject(subject)}
                    className="h-8 px-3 rounded-full bg-gcal-blueTint text-gcal-blue text-[12px] font-medium inline-flex items-center gap-1 hover:bg-gcal-blueTint/80 transition-colors"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Re-enable</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onRequestDisableSubject(subject)}
                    title="Disable subject from attendance calculation"
                    className="h-8 px-3 rounded-full border border-gcal-border text-[12px] text-gcal-textMuted hover:bg-gcal-surfaceAlt transition-colors hidden sm:inline-flex items-center gap-1"
                  >
                    <CalendarOff className="w-3.5 h-3.5" />
                    <span>Disable</span>
                  </button>
                )}
              </>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Close subject breakdown"
              className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto gcal-scroll p-4 sm:p-6 space-y-4">
          {/* Overview + Status & Points Breakdown */}
          <div className="rounded-2xl border border-gcal-borderLight bg-gcal-surfaceAlt/60 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-baseline gap-3 flex-wrap">
                <span
                  className="text-[34px] sm:text-[40px] font-normal leading-none tabular-nums"
                  style={{ color: grade.textHex }}
                >
                  {formatPercentage(percentage)}
                </span>
                <span className="text-[13px] text-gcal-textMuted tabular-nums">
                  {formatPoints(attendedPoints)} / {formatPoints(heldPoints)} pts active ·{' '}
                  {report.countedSessionCount} counted session
                  {report.countedSessionCount === 1 ? '' : 's'}
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {guidance.kind === 'no_data' && (
                  <span className="inline-flex items-center px-3 py-1 rounded-full bg-gcal-surface border border-gcal-borderLight text-[12px] text-gcal-textMuted">
                    No counted sessions yet
                  </span>
                )}
                {guidance.kind === 'on_track' && (
                  <span
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium"
                    style={{
                      backgroundColor: grade.pillBgHex,
                      color: grade.textHex,
                    }}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {guidance.canMissPoints > 0
                      ? `Can miss ${guidance.canMissPoints} pt${
                          guidance.canMissPoints === 1 ? '' : 's'
                        } and stay ≥ ${targetPercentage}%`
                      : `Right at ${targetPercentage}% target`}
                  </span>
                )}
                {guidance.kind === 'below_target' && (
                  <span
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium"
                    style={{
                      backgroundColor: grade.pillBgHex,
                      color: grade.textHex,
                    }}
                  >
                    <TrendingDown className="w-3.5 h-3.5" />
                    Attend next {guidance.needAttendPoints} pt
                    {guidance.needAttendPoints === 1 ? '' : 's'} to reach {targetPercentage}%
                  </span>
                )}
              </div>
            </div>

            {/* Progress bar with Good & Target markers */}
            <div className="h-2 rounded-full bg-gcal-surface overflow-hidden relative border border-gcal-borderLight">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.min(100, percentage ?? 0)}%`,
                  backgroundColor: grade.barHex,
                }}
              />
              {thresholds.good > 0 && (
                <div
                  className="absolute top-0 bottom-0 w-px bg-[#9a5200]/40 dark:bg-[#fdd663]/55"
                  style={{ left: `${thresholds.good}%` }}
                  title={`Good (${thresholds.good}%)`}
                />
              )}
              <div
                className="absolute top-0 bottom-0 w-0.5 bg-gcal-text/55"
                style={{ left: `${targetPercentage}%` }}
                title={`Target ${targetPercentage}%`}
              />
            </div>

            {/* Status & Disabled Breakdown Pills */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {report.statusBreakdown.length === 0 && report.disabledSessionCount === 0 ? (
                <span className="text-[12px] text-gcal-textSubtle">
                  No sessions logged for this subject in the selected scope.
                </span>
              ) : (
                <>
                  {report.statusBreakdown.map((item) => (
                    <span
                      key={item.status.id}
                      title={`${item.status.label} (${formatStatusCategoryHint(
                        item.status.category
                      )})`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gcal-surface border border-gcal-borderLight text-[12px] text-gcal-text tabular-nums"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: item.status.color }}
                      />
                      <span className="font-medium">{item.status.label}:</span>
                      <span className="text-gcal-textMuted">
                        {item.sessionCount} ({formatPoints(item.points)}{' '}
                        {item.points === 1 ? 'pt' : 'pts'})
                      </span>
                    </span>
                  ))}
                  {report.disabledSessionCount > 0 && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50/90 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 text-[12px] text-amber-900 dark:text-amber-200 tabular-nums">
                      <CalendarOff className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        Ignored (disabled): {report.disabledSessionCount} (
                        {formatPoints(report.disabledPoints)}{' '}
                        {report.disabledPoints === 1 ? 'pt' : 'pts'})
                      </span>
                    </span>
                  )}
                </>
              )}
            </div>

            {report.upcomingCountedSessionCount > 0 && (
              <p className="text-[11px] text-gcal-textSubtle">
                Includes {report.upcomingCountedSessionCount} future dated session
                {report.upcomingCountedSessionCount === 1 ? '' : 's'} already marked
                Attended or Missed.
              </p>
            )}

            {!isDisabled && !readOnly && (
              <div className="sm:hidden pt-1">
                <button
                  type="button"
                  onClick={() => onRequestDisableSubject(subject)}
                  className="h-8 px-3 rounded-full border border-gcal-border bg-gcal-surface text-[12px] text-gcal-textMuted hover:bg-gcal-hover inline-flex items-center gap-1.5"
                >
                  <CalendarOff className="w-3.5 h-3.5" />
                  <span>Disable subject</span>
                </button>
              </div>
            )}
          </div>

          {/* What-if Simulator + Recent Counted Trend */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {/* Interactive What-if Simulator */}
            <div className="rounded-2xl border border-gcal-borderLight bg-gcal-surface p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-gcal-text">
                  <SlidersHorizontal className="w-3.5 h-3.5 text-gcal-blue" />
                  <span>What-if simulator</span>
                </div>
                {hasSimDelta && (
                  <button
                    type="button"
                    onClick={() => {
                      setSimAttendPts(0);
                      setSimMissPts(0);
                    }}
                    className="text-[11.5px] font-medium text-gcal-blue hover:underline"
                  >
                    Reset
                  </button>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-xl bg-gcal-shell border border-gcal-borderLight p-2.5 space-y-1.5">
                  <div className="text-[11px] font-medium text-gcal-textMuted">
                    Attend next
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      disabled={simAttendPts === 0}
                      onClick={() => setSimAttendPts((v) => Math.max(0, v - 1))}
                      aria-label="Decrease simulated attended points"
                      className="w-7 h-7 rounded-lg border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text inline-flex items-center justify-center disabled:opacity-40"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[13px] font-semibold text-gcal-text tabular-nums">
                      +{simAttendPts} {simAttendPts === 1 ? 'pt' : 'pts'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSimAttendPts((v) => Math.min(100, v + 1))}
                      aria-label="Increase simulated attended points"
                      className="w-7 h-7 rounded-lg border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text inline-flex items-center justify-center"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="rounded-xl bg-gcal-shell border border-gcal-borderLight p-2.5 space-y-1.5">
                  <div className="text-[11px] font-medium text-gcal-textMuted">
                    Miss next
                  </div>
                  <div className="flex items-center justify-between gap-1">
                    <button
                      type="button"
                      disabled={simMissPts === 0}
                      onClick={() => setSimMissPts((v) => Math.max(0, v - 1))}
                      aria-label="Decrease simulated missed points"
                      className="w-7 h-7 rounded-lg border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text inline-flex items-center justify-center disabled:opacity-40"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[13px] font-semibold text-gcal-text tabular-nums">
                      +{simMissPts} {simMissPts === 1 ? 'pt' : 'pts'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSimMissPts((v) => Math.min(100, v + 1))}
                      aria-label="Increase simulated missed points"
                      className="w-7 h-7 rounded-lg border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text inline-flex items-center justify-center"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                <div className="flex items-baseline gap-2">
                  <span
                    className="text-[18px] font-semibold tabular-nums"
                    style={{ color: simGrade.textHex }}
                  >
                    {formatPercentage(simResult.projectedPercentage)}
                  </span>
                  <span className="text-[11.5px] text-gcal-textMuted tabular-nums">
                    {formatPoints(simResult.projectedAttendedPoints)} /{' '}
                    {formatPoints(simResult.projectedHeldPoints)} pts
                  </span>
                </div>
                <span className="text-[11.5px] text-gcal-textMuted">
                  {!hasSimDelta ? (
                    'Adjust points to preview impact'
                  ) : simResult.guidance.kind === 'on_track' ? (
                    <span
                      className="inline-flex items-center gap-1 font-medium"
                      style={{ color: simGrade.textHex }}
                    >
                      <TrendingUp className="w-3.5 h-3.5" />
                      {simResult.guidance.canMissPoints > 0
                        ? `Can miss ${simResult.guidance.canMissPoints} pt${
                            simResult.guidance.canMissPoints === 1 ? '' : 's'
                          }`
                        : `At ${targetPercentage}%`}
                    </span>
                  ) : simResult.guidance.kind === 'below_target' ? (
                    <span className="font-medium" style={{ color: simGrade.textHex }}>
                      Need +{simResult.guidance.needAttendPoints} pt
                      {simResult.guidance.needAttendPoints === 1 ? '' : 's'}
                    </span>
                  ) : (
                    'No counted points yet'
                  )}
                </span>
              </div>
            </div>

            {/* Recent Counted Trend & Streak */}
            <div className="rounded-2xl border border-gcal-borderLight bg-gcal-surface p-3.5 flex flex-col justify-between gap-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 text-[13px] font-medium text-gcal-text">
                  <Flame className="w-3.5 h-3.5 text-gcal-blue" />
                  <span>Recent counted trend</span>
                </div>
                {report.streak.kind !== 'NONE' && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                      report.streak.kind === 'ATTENDED'
                        ? 'bg-gcal-greenBg text-gcal-green'
                        : 'bg-red-50 dark:bg-red-950/50 text-gcal-red'
                    }`}
                  >
                    {report.streak.kind === 'ATTENDED'
                      ? `Attended last ${report.streak.count} in a row`
                      : `Missed last ${report.streak.count} in a row`}
                  </span>
                )}
              </div>

              {report.recentCountedEntries.length === 0 ? (
                <p className="text-[12px] text-gcal-textSubtle py-3">
                  No active counted sessions yet. Ignored or excluded sessions do not affect
                  your streak.
                </p>
              ) : (
                <div className="flex items-center gap-1.5 flex-wrap py-1">
                  {report.recentCountedEntries.map((entry) => {
                    const isAttended = entry.outcome === 'ATTENDED';
                    const shortMark =
                      entry.status.label.trim().charAt(0).toUpperCase() ||
                      (isAttended ? 'P' : 'M');
                    const baseTooltip = `${formatEntryDateLabel(
                      entry.session.date,
                      todayStr
                    )} · ${entry.session.start_time} · ${entry.status.label} (${formatPoints(
                      entry.points
                    )} ${entry.points === 1 ? 'pt' : 'pts'})`;
                    const pillStyle = {
                      backgroundColor: hexToRgba(
                        entry.status.color,
                        isDark ? 0.24 : 0.14
                      ),
                      borderColor: hexToRgba(entry.status.color, isDark ? 0.48 : 0.35),
                      color: isDark ? '#f1f3f4' : '#1f1f1f',
                    };
                    if (readOnly) {
                      return (
                        <span
                          key={entry.session.id}
                          title={baseTooltip}
                          className="w-7 h-7 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center"
                          style={pillStyle}
                        >
                          {shortMark}
                        </span>
                      );
                    }
                    return (
                      <button
                        key={entry.session.id}
                        type="button"
                        title={`${baseTooltip} — click to edit`}
                        onClick={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          onEditSession(entry.session, {
                            left: rect.left,
                            top: rect.top,
                            width: rect.width,
                            height: rect.height,
                          });
                        }}
                        className="w-7 h-7 rounded-lg border text-[11px] font-semibold inline-flex items-center justify-center transition-transform hover:scale-105"
                        style={pillStyle}
                      >
                        {shortMark}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 text-[11px] text-gcal-textSubtle">
                <span>
                  {report.recentCountedEntries.length > 0
                    ? `Last ${report.recentCountedEntries.length} counted (oldest → latest)`
                    : 'Log or mark classes to build a trend'}
                </span>
                {report.upcomingEntries.length > 0 && (
                  <span className="tabular-nums">
                    {report.upcomingEntries.length} upcoming scheduled
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* Chronological Lecture & Session History */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="text-[14px] font-medium text-gcal-text">
                Lecture &amp; session history ({totalSessionCount})
              </h3>
              <span className="text-[11px] text-gcal-textSubtle">
                {readOnly
                  ? 'Read-only preview — use simulator, filters & search above'
                  : 'Click a row to edit · Arrow opens week in Timeline'}
              </span>
            </div>

            {/* Filter Chips + Search */}
            {totalSessionCount > 0 && (
              <div className="space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {(
                      [
                        {
                          id: 'all',
                          label:
                            report.upcomingEntries.length > 0
                              ? `Logged (${report.loggedEntries.length})`
                              : `All (${totalSessionCount})`,
                        },
                        {
                          id: 'attended',
                          label: `Attended (${report.attendedSessionCount})`,
                        },
                        {
                          id: 'missed',
                          label: `Missed (${report.missedSessionCount})`,
                        },
                        {
                          id: 'excluded',
                          label: `Excluded (${excludedTotalCount})`,
                        },
                        ...(report.upcomingEntries.length > 0
                          ? [
                              {
                                id: 'upcoming' as const,
                                label: `Upcoming (${report.upcomingEntries.length})`,
                              },
                            ]
                          : []),
                      ] as const
                    ).map((chip) => {
                      const active = outcomeFilter === chip.id;
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={() => setOutcomeFilter(chip.id)}
                          className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium border transition-colors ${
                            active
                              ? 'bg-gcal-selectedBg border-gcal-border text-gcal-selectedText'
                              : 'bg-gcal-surface border-gcal-borderLight text-gcal-textMuted hover:bg-gcal-hover'
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="relative sm:w-56">
                    <Search className="w-3.5 h-3.5 text-gcal-textSubtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search date, status, note..."
                      className="w-full h-8 pl-8 pr-7 rounded-xl border border-gcal-border bg-gcal-surface text-[12px] text-gcal-text placeholder:text-gcal-textSubtle focus:outline-none focus:border-gcal-blue"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        aria-label="Clear search"
                        className="w-5 h-5 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover absolute right-1.5 top-1/2 -translate-y-1/2"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {usedSlotOptions.slots.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[11px] text-gcal-textSubtle mr-0.5">Slot:</span>
                    <button
                      type="button"
                      onClick={() => setSlotFilter('__ALL__')}
                      className={`h-6 px-2 rounded-lg text-[11px] font-medium border transition-colors ${
                        slotFilter === '__ALL__'
                          ? 'bg-gcal-blueTint/70 border-gcal-blue/30 text-gcal-blue'
                          : 'bg-gcal-shell border-gcal-borderLight text-gcal-textMuted hover:bg-gcal-hover'
                      }`}
                    >
                      All slots
                    </button>
                    {usedSlotOptions.slots.map((sl) => (
                      <button
                        key={sl.id}
                        type="button"
                        onClick={() => setSlotFilter(sl.id)}
                        className={`h-6 px-2 rounded-lg text-[11px] font-medium border transition-colors ${
                          slotFilter === sl.id
                            ? 'bg-gcal-blueTint/70 border-gcal-blue/30 text-gcal-blue'
                            : 'bg-gcal-shell border-gcal-borderLight text-gcal-textMuted hover:bg-gcal-hover'
                        }`}
                      >
                        {sl.name}
                      </button>
                    ))}
                    {usedSlotOptions.hasCustom && (
                      <button
                        type="button"
                        onClick={() => setSlotFilter('__CUSTOM__')}
                        className={`h-6 px-2 rounded-lg text-[11px] font-medium border transition-colors ${
                          slotFilter === '__CUSTOM__'
                            ? 'bg-gcal-blueTint/70 border-gcal-blue/30 text-gcal-blue'
                            : 'bg-gcal-shell border-gcal-borderLight text-gcal-textMuted hover:bg-gcal-hover'
                        }`}
                      >
                        Custom time
                      </button>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Empty / Filtered Empty States */}
            {totalSessionCount === 0 ? (
              <div className="rounded-2xl border border-dashed border-gcal-border p-6 text-center space-y-2.5">
                <p className="text-[13px] text-gcal-textMuted">
                  No lectures or sessions logged for <strong>{subject.name}</strong>{' '}
                  {activeSemester ? `in ${activeSemester.name}` : 'yet'}.
                </p>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => onLogSession(subject)}
                    className="h-9 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12.5px] font-medium inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Log first {subject.name} session</span>
                  </button>
                )}
              </div>
            ) : filteredLogged.length === 0 && filteredUpcoming.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-gcal-border p-6 text-center space-y-2">
                <p className="text-[13px] text-gcal-textMuted">
                  No sessions match your current filters.
                </p>
                {hasActiveListFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setOutcomeFilter('all');
                      setSlotFilter('__ALL__');
                      setSearchQuery('');
                    }}
                    className="text-[12px] font-medium text-gcal-blue hover:underline"
                  >
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-4">
                {/* Past & Today Logged Sessions */}
                {loggedMonthGroups.map((group) => (
                  <div key={group.monthKey} className="space-y-1.5">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-gcal-textSubtle px-0.5">
                      {group.label} ({group.items.length})
                    </div>
                    <div className="space-y-1.5">
                      {group.items.map(renderSessionRow)}
                    </div>
                  </div>
                ))}

                {/* Upcoming Scheduled Sessions */}
                {filteredUpcoming.length > 0 && (
                  <div className="space-y-2">
                    {outcomeFilter === 'all' && filteredLogged.length > 0 && !normalizedQuery ? (
                      <button
                        type="button"
                        onClick={() => setUpcomingExpandedInAll((prev) => !prev)}
                        aria-expanded={upcomingExpandedInAll}
                        className="w-full px-3 py-2 rounded-xl border border-dashed border-gcal-border bg-gcal-shell/60 hover:bg-gcal-hover/50 flex items-center justify-between gap-2 text-[12px] font-medium text-gcal-textMuted transition-colors"
                      >
                        <span>
                          Upcoming scheduled ({filteredUpcoming.length} after{' '}
                          {formatShortDateLabel(todayStr)})
                        </span>
                        {upcomingExpandedInAll ? (
                          <ChevronUp className="w-4 h-4 shrink-0" />
                        ) : (
                          <ChevronDown className="w-4 h-4 shrink-0" />
                        )}
                      </button>
                    ) : (
                      outcomeFilter !== 'upcoming' && (
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-gcal-blue px-0.5">
                          Upcoming scheduled ({filteredUpcoming.length})
                        </div>
                      )
                    )}

                    {showUpcomingInline && (
                      <div className="space-y-3">
                        {upcomingMonthGroups.map((group) => (
                          <div key={`upcoming-${group.monthKey}`} className="space-y-1.5">
                            <div className="text-[11px] font-semibold uppercase tracking-wide text-gcal-textSubtle px-0.5">
                              {group.label} ({group.items.length})
                            </div>
                            <div className="space-y-1.5">
                              {group.items.map(renderSessionRow)}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

