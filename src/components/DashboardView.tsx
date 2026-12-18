import {
  Calendar,
  CalendarOff,
  CheckCircle2,
  ChevronRight,
  LayoutTemplate,
  Plus,
  RotateCcw,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { Semester, Subject } from '../types';
import {
  formatPercentage,
  formatPoints,
  getAttendanceGrade,
  getAttendanceGradeThresholds,
  getSemesterProgress,
  getTargetGuidance,
  type AttendanceSummary,
  type SemesterSummaryItem,
} from '../utils/attendance';
import { DEFAULT_SUBJECT_COLOR } from '../utils/colors';
import { useTheme } from '../utils/theme';
import { formatShortDateLabel } from '../utils/time';

interface DashboardViewProps {
  summary: AttendanceSummary;
  todayStr: string;
  targetPercentage: number;
  semesters: Semester[];
  activeSemester: Semester | null;
  semesterSummaries: SemesterSummaryItem[];
  onSelectSemester: (semesterId: string | null) => void | Promise<void>;
  onOpenManageSemesters: () => void;
  onSelectSubject?: (subject: Subject) => void;
  onRequestDisableSubject: (subject: Subject) => void;
  onEnableSubject: (subject: Subject) => Promise<void>;
  onOpenManageSubjects: () => void;
  onQuickLog: () => void;
  onApplyStarter?: () => Promise<void>;
  onApplyPresetTemplate?: () => Promise<void>;
  tourBottomPadding?: boolean;
}

export function DashboardView({
  summary,
  todayStr,
  targetPercentage,
  semesters,
  activeSemester,
  semesterSummaries,
  onSelectSemester,
  onOpenManageSemesters,
  onSelectSubject,
  onRequestDisableSubject,
  onEnableSubject,
  onOpenManageSubjects,
  onQuickLog,
  onApplyStarter,
  onApplyPresetTemplate,
  tourBottomPadding = false,
}: DashboardViewProps) {
  const { overall, bySubject } = summary;
  const { isDark } = useTheme();
  const overallGuidance = getTargetGuidance(
    overall.attendedPoints,
    overall.heldPoints,
    targetPercentage
  );
  const overallGrade = getAttendanceGrade(overall.percentage, targetPercentage, isDark);
  const thresholds = getAttendanceGradeThresholds(targetPercentage);
  const activeSemProgress = activeSemester
    ? getSemesterProgress(activeSemester, todayStr)
    : null;
  const gradeLegend = [
    { label: `≥ ${thresholds.target}%`, color: '#1e8e3e', title: 'On target' },
    ...(thresholds.good > 0
      ? [
          {
            label: `${thresholds.good}–${thresholds.target - 1}%`,
            color: '#f29900',
            title: 'Good',
          },
        ]
      : []),
    ...(thresholds.low > 0
      ? [
          {
            label: `${thresholds.low}–${thresholds.good - 1}%`,
            color: '#fa7b17',
            title: 'Low',
          },
        ]
      : []),
    {
      label: `< ${thresholds.low > 0 ? thresholds.low : thresholds.good > 0 ? thresholds.good : thresholds.target}%`,
      color: '#ea4335',
      title: 'Critical',
    },
  ];

  return (
    <div
      data-tour="dashboard-view"
      className={`flex-1 min-w-0 min-h-0 overflow-y-auto gcal-scroll bg-gcal-surface rounded-[24px] border border-gcal-border/80 shadow-[0_1px_2px_rgba(60,64,67,0.08)] p-4 sm:p-6 ${
        tourBottomPadding ? 'pb-48 md:pb-28' : ''
      }`}
    >
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Semester Scope Switcher Bar */}
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[12px] font-medium text-gcal-textMuted mr-1 inline-flex items-center gap-1">
              <Calendar className="w-3.5 h-3.5 text-gcal-blue" /> Scope:
            </span>
            <button
              type="button"
              onClick={() => void onSelectSemester(null)}
              className={`h-8 px-3 rounded-full text-[12px] font-medium transition-colors border ${
                !activeSemester
                  ? 'bg-gcal-selectedBg border-gcal-border text-gcal-selectedText'
                  : 'bg-gcal-surface border-gcal-border text-gcal-textMuted hover:bg-gcal-hover'
              }`}
            >
              All time
            </button>
            {semesters.map((sem) => {
              const isSelected = activeSemester?.id === sem.id;
              return (
                <button
                  key={sem.id}
                  type="button"
                  onClick={() => void onSelectSemester(isSelected ? null : sem.id)}
                  title={`${sem.start_date} – ${sem.end_date}`}
                  className={`h-8 px-3 rounded-full text-[12px] font-medium transition-colors border ${
                    isSelected
                      ? 'bg-gcal-selectedBg border-gcal-border text-gcal-selectedText'
                      : 'bg-gcal-surface border-gcal-border text-gcal-textMuted hover:bg-gcal-hover'
                  }`}
                >
                  {sem.name}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onOpenManageSemesters}
            className="h-8 px-3 rounded-full border border-gcal-border text-[12px] font-medium text-gcal-blue hover:bg-gcal-blueTint/30 inline-flex items-center gap-1"
          >
            <Plus className="w-3.5 h-3.5" />
            {semesters.length === 0 ? 'Add semester' : 'Manage semesters'}
          </button>
        </div>

        {/* Overall Attendance Hero Card */}
        <div
          data-tour="dashboard-hero"
          className="rounded-3xl bg-gcal-surfaceAlt border border-gcal-borderLight p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5"
        >
          <div className="space-y-1.5">
            <div className="flex items-center gap-2 flex-wrap text-[12px] font-medium uppercase tracking-wider text-gcal-textMuted">
              <span>
                {activeSemester
                  ? `${activeSemester.name} (${formatShortDateLabel(
                      activeSemester.start_date
                    )} – ${formatShortDateLabel(activeSemester.end_date)})`
                  : 'Overall Attendance · All time'}{' '}
                · Target {targetPercentage}%
              </span>
              {activeSemProgress && (
                <span className="normal-case tracking-normal px-2 py-0.5 rounded-full bg-gcal-surface text-[11px] font-medium text-gcal-text border border-gcal-borderLight">
                  {activeSemProgress.status === 'active'
                    ? `Day ${activeSemProgress.elapsedDays} of ${activeSemProgress.totalDays}`
                    : activeSemProgress.status === 'upcoming'
                      ? 'Upcoming'
                      : 'Completed'}
                </span>
              )}
            </div>
            <div className="flex items-baseline gap-3">
              <span
                className="text-[40px] sm:text-[48px] font-normal leading-none tabular-nums"
                style={{ color: overallGrade.textHex }}
              >
                {formatPercentage(overall.percentage)}
              </span>
              <span className="text-[14px] text-gcal-textMuted tabular-nums">
                {formatPoints(overall.attendedPoints)} / {formatPoints(overall.heldPoints)}{' '}
                points
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {overallGuidance.kind === 'on_track' && (
                <span
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium"
                  style={{
                    backgroundColor: overallGrade.pillBgHex,
                    color: overallGrade.textHex,
                  }}
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                  {overallGuidance.canMissPoints > 0
                    ? `Can miss ${overallGuidance.canMissPoints} pt${
                        overallGuidance.canMissPoints === 1 ? '' : 's'
                      } and stay ≥ ${targetPercentage}%`
                    : `Right at ${targetPercentage}% threshold`}
                </span>
              )}
              {overallGuidance.kind === 'below_target' && (
                <span
                  className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-medium"
                  style={{
                    backgroundColor: overallGrade.pillBgHex,
                    color: overallGrade.textHex,
                  }}
                >
                  <TrendingDown className="w-3.5 h-3.5" />
                  Attend next {overallGuidance.needAttendPoints} pt
                  {overallGuidance.needAttendPoints === 1 ? '' : 's'} to reach{' '}
                  {targetPercentage}%
                </span>
              )}
              {overall.excludedPoints > 0 && (
                <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-gcal-surface text-gcal-textMuted text-[12px] border border-gcal-borderLight">
                  {formatPoints(overall.excludedPoints)} pts excluded
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:items-end gap-2">
            <button
              type="button"
              onClick={onQuickLog}
              className="h-10 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Log session
            </button>
            <div className="w-full sm:w-56">
              <div className="h-2.5 rounded-full bg-gcal-surface overflow-hidden relative border border-gcal-borderLight">
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${Math.min(100, overall.percentage ?? 0)}%`,
                    backgroundColor: overallGrade.barHex,
                  }}
                />
                {thresholds.good > 0 && (
                  <div
                    className="absolute top-0 bottom-0 w-px bg-[#9a5200]/45 dark:bg-[#fdd663]/55"
                    style={{ left: `${thresholds.good}%` }}
                    title={`Good (${thresholds.good}%)`}
                  />
                )}
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-gcal-text/60"
                  style={{ left: `${targetPercentage}%` }}
                  title={`Target ${targetPercentage}%`}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Semesters Comparison Overview (shown when semesters exist) */}
        {semesterSummaries.length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-[16px] font-medium text-gcal-text">
                Semesters ({semesterSummaries.length})
              </h2>
              <button
                type="button"
                onClick={onOpenManageSemesters}
                className="text-[13px] font-medium text-gcal-blue hover:underline"
              >
                Edit semesters
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {semesterSummaries.map((item) => {
                const { semester } = item;
                const isSelected = activeSemester?.id === semester.id;
                const semGrade = getAttendanceGrade(item.percentage, targetPercentage, isDark);
                const semProgress = getSemesterProgress(semester, todayStr);

                return (
                  <button
                    key={semester.id}
                    type="button"
                    onClick={() =>
                      void onSelectSemester(isSelected ? null : semester.id)
                    }
                    className={`text-left rounded-2xl border p-4 transition-all ${
                      isSelected
                        ? 'border-gcal-blue bg-gcal-blueTint/20 ring-1 ring-gcal-blue'
                        : 'border-gcal-border bg-gcal-surface hover:bg-gcal-shell/60'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[14px] font-medium text-gcal-text truncate">
                            {semester.name}
                          </span>
                          {semProgress.status === 'active' && (
                            <span className="px-1.5 py-[1px] rounded-full bg-gcal-greenBg text-gcal-green text-[10px] font-semibold">
                              Current
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-gcal-textMuted tabular-nums mt-0.5">
                          {formatShortDateLabel(semester.start_date)} –{' '}
                          {formatShortDateLabel(semester.end_date)} · {item.loggedDayCount} day
                          {item.loggedDayCount === 1 ? '' : 's'}
                        </div>
                      </div>
                      <span
                        className="text-[20px] font-semibold tabular-nums leading-none shrink-0"
                        style={{ color: semGrade.textHex }}
                      >
                        {formatPercentage(item.percentage)}
                      </span>
                    </div>

                    <div className="mt-2.5 h-1.5 rounded-full bg-gcal-surfaceAlt overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.min(100, item.percentage ?? 0)}%`,
                          backgroundColor: semGrade.barHex,
                        }}
                      />
                    </div>

                    <div className="mt-2 text-[11px] text-gcal-textMuted tabular-nums">
                      {formatPoints(item.attendedPoints)} / {formatPoints(item.heldPoints)} pts
                      {item.excludedPoints > 0 &&
                        ` · ${formatPoints(item.excludedPoints)} excl`}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Per-Subject Breakdown */}
        <div data-tour="dashboard-subjects">
          <div className="flex items-center justify-between flex-wrap gap-2 mb-3">
            <div className="flex items-center gap-3 flex-wrap">
              <h2 className="text-[16px] font-medium text-gcal-text">
                Subjects ({bySubject.length})
              </h2>
              <div className="flex items-center gap-2.5 text-[11px] text-gcal-textMuted">
                {gradeLegend.map((item) => (
                  <span
                    key={item.label}
                    title={item.title}
                    className="inline-flex items-center gap-1"
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <span className="tabular-nums">{item.label}</span>
                  </span>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenManageSubjects}
              className="text-[13px] font-medium text-gcal-blue hover:underline"
            >
              Manage subjects
            </button>
          </div>

          {bySubject.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-gcal-border p-8 text-center">
              <p className="text-[14px] text-gcal-textMuted mb-3">
                No subjects yet. Add subjects in the sidebar, Settings, or when logging your
                first session.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={onOpenManageSubjects}
                  className="h-9 px-4 rounded-full bg-gcal-blue text-gcal-onBlue text-[13px] font-medium"
                >
                  Add subject
                </button>
                {onApplyStarter && (
                  <button
                    type="button"
                    onClick={() => void onApplyStarter()}
                    className="h-9 px-4 rounded-full border border-gcal-blue/35 bg-gcal-blueTint/60 hover:bg-gcal-blueTint text-gcal-blue text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Use starter (DBMS, ML, IOT)</span>
                  </button>
                )}
                {onApplyPresetTemplate && (
                  <button
                    type="button"
                    onClick={() => void onApplyPresetTemplate()}
                    className="h-9 px-4 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors"
                  >
                    <LayoutTemplate className="w-3.5 h-3.5 text-gcal-blue" />
                    <span>Load Sem 8 template</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {bySubject.map((stat) => {
                const { subject } = stat;
                const isDisabled = subject.disabled_mode !== 'none';
                const grade = getAttendanceGrade(stat.percentage, targetPercentage, isDark);
                const guidance = getTargetGuidance(
                  stat.attendedPoints,
                  stat.heldPoints,
                  targetPercentage
                );

                return (
                  <div
                    key={subject.id}
                    role={onSelectSubject ? 'button' : undefined}
                    tabIndex={onSelectSubject ? 0 : undefined}
                    onClick={
                      onSelectSubject ? () => onSelectSubject(subject) : undefined
                    }
                    onKeyDown={
                      onSelectSubject
                        ? (e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onSelectSubject(subject);
                            }
                          }
                        : undefined
                    }
                    aria-label={
                      onSelectSubject
                        ? `View ${subject.name} attendance details`
                        : undefined
                    }
                    className={`group rounded-2xl border p-4 transition-colors ${
                      onSelectSubject
                        ? 'cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-gcal-blue/50 '
                        : ''
                    }${
                      isDisabled
                        ? 'bg-gcal-shell/80 border-gcal-borderLight hover:border-gcal-border'
                        : 'bg-gcal-surface border-gcal-border hover:border-gcal-blue/50 hover:bg-gcal-shell/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className="w-3 h-3 rounded-full shrink-0"
                            style={{
                              backgroundColor: subject.color || DEFAULT_SUBJECT_COLOR,
                            }}
                          />
                          <h3
                            className={`text-[15px] font-medium truncate ${
                              isDisabled ? 'text-gcal-textMuted' : 'text-gcal-text'
                            }`}
                          >
                            {subject.name}
                          </h3>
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
                        <p className="text-[12px] text-gcal-textMuted mt-0.5 tabular-nums">
                          {formatPoints(stat.attendedPoints)} /{' '}
                          {formatPoints(stat.heldPoints)} pts active
                          {stat.excludedByDisablePoints > 0 &&
                            ` · ${formatPoints(stat.excludedByDisablePoints)} pts disabled`}
                          {stat.excludedByStatusPoints > 0 &&
                            ` · ${formatPoints(stat.excludedByStatusPoints)} pts excluded`}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <div
                          className="text-[22px] font-semibold tabular-nums leading-none"
                          style={{ color: grade.textHex }}
                          title={grade.label}
                        >
                          {formatPercentage(stat.percentage)}
                        </div>
                      </div>
                    </div>

                    {/* Progress bar with good & target ticks */}
                    <div className="mt-3 h-2 rounded-full bg-gcal-surfaceAlt overflow-hidden relative">
                      <div
                        className="h-full rounded-full transition-all"
                        style={{
                          width: `${Math.min(100, stat.percentage ?? 0)}%`,
                          backgroundColor: grade.barHex,
                        }}
                      />
                      {thresholds.good > 0 && (
                        <div
                          className="absolute top-0 bottom-0 w-px bg-[#9a5200]/35 dark:bg-[#fdd663]/45"
                          style={{ left: `${thresholds.good}%` }}
                          title={`Good (${thresholds.good}%)`}
                        />
                      )}
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-gcal-text/45"
                        style={{ left: `${targetPercentage}%` }}
                        title={`Target ${targetPercentage}%`}
                      />
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-gcal-textMuted">
                        {guidance.kind === 'no_data' && 'No counted sessions yet'}
                        {guidance.kind === 'on_track' && (
                          <span
                            className="inline-flex items-center gap-1"
                            style={{ color: grade.textHex }}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {guidance.canMissPoints > 0
                              ? `Can miss ${guidance.canMissPoints} pt${
                                  guidance.canMissPoints === 1 ? '' : 's'
                                }`
                              : `At ${targetPercentage}%`}
                          </span>
                        )}
                        {guidance.kind === 'below_target' && (
                          <span className="font-medium" style={{ color: grade.textHex }}>
                            Need +{guidance.needAttendPoints} pt
                            {guidance.needAttendPoints === 1 ? '' : 's'} for {targetPercentage}%
                          </span>
                        )}
                      </span>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {isDisabled ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void onEnableSubject(subject);
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            className="h-7 px-3 rounded-full bg-gcal-blueTint text-gcal-blue text-[12px] font-medium inline-flex items-center gap-1 hover:bg-gcal-blueTint/80"
                          >
                            <RotateCcw className="w-3 h-3" /> Re-enable
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onRequestDisableSubject(subject);
                            }}
                            onKeyDown={(e) => e.stopPropagation()}
                            className="h-7 px-3 rounded-full border border-gcal-border text-[12px] text-gcal-textMuted hover:bg-gcal-surfaceAlt"
                          >
                            Disable
                          </button>
                        )}
                        {onSelectSubject && (
                          <ChevronRight className="w-4 h-4 text-gcal-textSubtle group-hover:text-gcal-blue transition-colors" />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

