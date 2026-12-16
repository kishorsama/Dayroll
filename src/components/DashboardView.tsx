import { CalendarOff, CheckCircle2, Plus, RotateCcw, TrendingDown, TrendingUp } from 'lucide-react';
import type { Subject } from '../types';
import {
  formatPercentage,
  formatPoints,
  getTargetGuidance,
  type AttendanceSummary,
} from '../utils/attendance';
import { DEFAULT_SUBJECT_COLOR } from '../utils/colors';

interface DashboardViewProps {
  summary: AttendanceSummary;
  targetPercentage: number;
  onRequestDisableSubject: (subject: Subject) => void;
  onEnableSubject: (subject: Subject) => Promise<void>;
  onOpenManageSubjects: () => void;
  onQuickLog: () => void;
}

export function DashboardView({
  summary,
  targetPercentage,
  onRequestDisableSubject,
  onEnableSubject,
  onOpenManageSubjects,
  onQuickLog,
}: DashboardViewProps) {
  const { overall, bySubject } = summary;
  const overallGuidance = getTargetGuidance(
    overall.attendedPoints,
    overall.heldPoints,
    targetPercentage
  );
  const overallHealthy =
    overall.percentage !== null && overall.percentage >= targetPercentage;

  return (
    <div className="flex-1 min-w-0 min-h-0 overflow-y-auto gcal-scroll bg-white rounded-[24px] border border-gcal-border/80 shadow-[0_1px_2px_rgba(60,64,67,0.08)] p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Overall Attendance Hero Card */}
        <div className="rounded-3xl bg-[#f0f4f9] border border-gcal-borderLight p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <div className="text-[12px] font-medium uppercase tracking-wider text-gcal-textMuted">
              Overall Attendance · Target {targetPercentage}%
            </div>
            <div className="flex items-baseline gap-3">
              <span
                className={`text-[40px] sm:text-[48px] font-normal leading-none tabular-nums ${
                  overall.percentage === null
                    ? 'text-gcal-textSubtle'
                    : overallHealthy
                      ? 'text-[#0b8043]'
                      : 'text-[#d50000]'
                }`}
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
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#e6f4ea] text-[#0b8043] text-[12px] font-medium">
                  <TrendingUp className="w-3.5 h-3.5" />
                  {overallGuidance.canMissPoints > 0
                    ? `Can miss ${overallGuidance.canMissPoints} pt${
                        overallGuidance.canMissPoints === 1 ? '' : 's'
                      } and stay ≥ ${targetPercentage}%`
                    : `Right at ${targetPercentage}% threshold`}
                </span>
              )}
              {overallGuidance.kind === 'below_target' && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#fce8e6] text-[#c5221f] text-[12px] font-medium">
                  <TrendingDown className="w-3.5 h-3.5" />
                  Attend next {overallGuidance.needAttendPoints} pt
                  {overallGuidance.needAttendPoints === 1 ? '' : 's'} to reach{' '}
                  {targetPercentage}%
                </span>
              )}
              {overall.excludedPoints > 0 && (
                <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-white text-gcal-textMuted text-[12px] border border-gcal-borderLight">
                  {formatPoints(overall.excludedPoints)} pts excluded
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-col sm:items-end gap-2">
            <button
              type="button"
              onClick={onQuickLog}
              className="h-10 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" /> Log session
            </button>
            <div className="w-full sm:w-56">
              <div className="h-2.5 rounded-full bg-white overflow-hidden relative border border-gcal-borderLight">
                <div
                  className={`h-full rounded-full transition-all ${
                    overallHealthy ? 'bg-[#0b8043]' : 'bg-[#ea4335]'
                  }`}
                  style={{ width: `${Math.min(100, overall.percentage ?? 0)}%` }}
                />
                <div
                  className="absolute top-0 bottom-0 w-0.5 bg-[#1f1f1f]/60"
                  style={{ left: `${targetPercentage}%` }}
                  title={`Target ${targetPercentage}%`}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Per-Subject Breakdown */}
        <div>
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-[16px] font-medium text-gcal-text">
              Subjects ({bySubject.length})
            </h2>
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
              <button
                type="button"
                onClick={onOpenManageSubjects}
                className="h-9 px-4 rounded-full bg-gcal-blue text-white text-[13px] font-medium"
              >
                Add subject
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {bySubject.map((stat) => {
                const { subject } = stat;
                const isDisabled = subject.disabled_mode !== 'none';
                const healthy =
                  stat.percentage !== null && stat.percentage >= targetPercentage;
                const guidance = getTargetGuidance(
                  stat.attendedPoints,
                  stat.heldPoints,
                  targetPercentage
                );

                return (
                  <div
                    key={subject.id}
                    className={`rounded-2xl border p-4 transition-colors ${
                      isDisabled
                        ? 'bg-gcal-shell/80 border-gcal-borderLight'
                        : 'bg-white border-gcal-border'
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
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[11px]">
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
                          className={`text-[22px] font-semibold tabular-nums leading-none ${
                            stat.percentage === null
                              ? 'text-gcal-textSubtle'
                              : healthy
                                ? 'text-[#0b8043]'
                                : 'text-[#d50000]'
                          }`}
                        >
                          {formatPercentage(stat.percentage)}
                        </div>
                      </div>
                    </div>

                    {/* Progress bar with target tick */}
                    <div className="mt-3 h-2 rounded-full bg-gcal-surfaceAlt overflow-hidden relative">
                      <div
                        className={`h-full rounded-full transition-all ${
                          stat.percentage === null
                            ? 'bg-transparent'
                            : healthy
                              ? 'bg-[#0b8043]'
                              : 'bg-[#ea4335]'
                        }`}
                        style={{ width: `${Math.min(100, stat.percentage ?? 0)}%` }}
                      />
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-[#1f1f1f]/45"
                        style={{ left: `${targetPercentage}%` }}
                      />
                    </div>

                    <div className="mt-3 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-gcal-textMuted">
                        {guidance.kind === 'no_data' && 'No counted sessions yet'}
                        {guidance.kind === 'on_track' && (
                          <span className="inline-flex items-center gap-1 text-[#0b8043]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            {guidance.canMissPoints > 0
                              ? `Can miss ${guidance.canMissPoints} pt${
                                  guidance.canMissPoints === 1 ? '' : 's'
                                }`
                              : `At ${targetPercentage}%`}
                          </span>
                        )}
                        {guidance.kind === 'below_target' && (
                          <span className="text-[#c5221f] font-medium">
                            Need +{guidance.needAttendPoints} pt
                            {guidance.needAttendPoints === 1 ? '' : 's'} for {targetPercentage}%
                          </span>
                        )}
                      </span>

                      {isDisabled ? (
                        <button
                          type="button"
                          onClick={() => void onEnableSubject(subject)}
                          className="h-7 px-3 rounded-full bg-gcal-blueTint text-gcal-blue text-[12px] font-medium inline-flex items-center gap-1 hover:bg-gcal-blueTint/80"
                        >
                          <RotateCcw className="w-3 h-3" /> Re-enable
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onRequestDisableSubject(subject)}
                          className="h-7 px-3 rounded-full border border-gcal-border text-[12px] text-gcal-textMuted hover:bg-gcal-surfaceAlt"
                        >
                          Disable
                        </button>
                      )}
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

