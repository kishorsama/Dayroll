import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  LogIn,
  Moon,
  RotateCcw,
  Share2,
  Sun,
} from 'lucide-react';
import { importBackupData } from '../db/database';
import {
  initFileSync,
  scheduleFileSync,
  setStayOfflineOptOut,
  useFileSyncState,
} from '../db/fileSync';
import { useAttendanceData } from '../hooks/useAttendanceData';
import type { PublicSharePreview, ShareSettingsPatch } from '../types';
import { formatStatusCategoryHint, isPendingStatus } from '../utils/attendance';
import { handleInternalLinkClick, navigateApp } from '../utils/appRoute';
import { formatRoomCode } from '../utils/rooms';
import {
  analyzeShareImport,
  commitShareImportPlan,
  createInitialRecipientSelection,
  SHARE_SETTING_LABELS,
  type AppliedShareResult,
  type RecipientShareSelection,
  type SemesterConflictAction,
  type SlotConflictAction,
  type StatusConflictAction,
  type SubjectConflictAction,
  type TimetableCollisionChoice,
} from '../utils/shareMerge';
import { formatRecurrenceSummary } from '../utils/recurrence';
import { useTheme } from '../utils/theme';
import { CloudSyncModal } from './CloudSyncModal';
import { ShareCollisionModal } from './ShareCollisionModal';
import { UserAvatar } from './UserAvatar';

interface ShareSetupPageProps {
  shareCode: string;
}

function formatExpiryBadge(expiresAtIso: string): string {
  const diffMs = Date.parse(expiresAtIso) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'Expired';
  const totalHours = Math.floor(diffMs / (1000 * 60 * 60));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days >= 1) {
    return hours > 0 ? `Expires in ${days}d ${hours}h` : `Expires in ${days}d`;
  }
  if (totalHours >= 1) return `Expires in ${totalHours}h`;
  return `Expires in ${Math.max(1, Math.floor(diffMs / (1000 * 60)))}m`;
}

function formatAppliedSummary(res: AppliedShareResult): string {
  const parts: string[] = [];
  if (res.addedSubjects > 0) {
    parts.push(`${res.addedSubjects} subject${res.addedSubjects === 1 ? '' : 's'}`);
  }
  if (res.addedStatuses > 0) {
    parts.push(`${res.addedStatuses} status${res.addedStatuses === 1 ? '' : 'es'}`);
  }
  if (res.addedSlots > 0) {
    parts.push(`${res.addedSlots} slot${res.addedSlots === 1 ? '' : 's'}`);
  }
  if (res.addedSemesters > 0) {
    parts.push(`${res.addedSemesters} semester${res.addedSemesters === 1 ? '' : 's'}`);
  }
  if (res.addedSessions > 0) {
    parts.push(
      `${res.addedSessions} blank class${res.addedSessions === 1 ? '' : 'es'}`
    );
  }
  if (res.updatedSettings) {
    parts.push('preferences');
  }
  const base =
    parts.length > 0 ? `Added ${parts.join(', ')}.` : 'Setup applied cleanly.';
  const extra: string[] = [];
  if (res.replacedSessions > 0) {
    extra.push(`replaced ${res.replacedSessions} conflicting`);
  }
  if (res.skippedExactDuplicates > 0) {
    extra.push(`skipped ${res.skippedExactDuplicates} duplicate`);
  }
  return extra.length > 0 ? `${base} (${extra.join(' · ')})` : base;
}

export function ShareSetupPage({ shareCode }: ShareSetupPageProps) {
  const fileSync = useFileSyncState();
  const localData = useAttendanceData();
  const { isDark, toggleTheme } = useTheme();

  const [preview, setPreview] = useState<PublicSharePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selection, setSelection] = useState<RecipientShareSelection | null>(null);
  const [cloudSyncOpen, setCloudSyncOpen] = useState(false);
  const [collisionModalOpen, setCollisionModalOpen] = useState(false);
  const [applyBusy, setApplyBusy] = useState(false);
  const [applyError, setApplyError] = useState<string | null>(null);
  const [appliedResult, setAppliedResult] = useState<AppliedShareResult | null>(null);
  const [undoBusy, setUndoBusy] = useState(false);

  const formattedCode = formatRoomCode(shareCode);

  useEffect(() => {
    void initFileSync();
  }, []);

  const fetchPreview = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/shares/${encodeURIComponent(shareCode)}`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const json = (await res.json().catch(() => null)) as
        | (PublicSharePreview & { error?: string })
        | null;
      if (!res.ok || !json?.share) {
        setPreview(null);
        setSelection(null);
        setLoadError(json?.error || 'This share link is invalid or has expired.');
        return;
      }
      setPreview(json);
      setSelection(createInitialRecipientSelection(json.share.payload));
    } catch {
      setPreview(null);
      setSelection(null);
      setLoadError('Unable to load this shared setup right now.');
    } finally {
      setLoading(false);
    }
  }, [shareCode]);

  useEffect(() => {
    setAppliedResult(null);
    setApplyError(null);
    void fetchPreview();
  }, [fetchPreview, fileSync.user?.id]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = preview
      ? `${preview.share.title || `${preview.sender.displayName}'s Setup`} — Dayroll`
      : 'Shared Setup — Dayroll';
  }, [preview]);

  const isCloudSignedIn =
    fileSync.storage === 'cloud' &&
    Boolean(fileSync.user?.id) &&
    fileSync.status !== 'locked' &&
    fileSync.status !== 'checking';

  const analysis = useMemo(() => {
    if (!preview || !selection || !localData.isLoaded) return null;
    return analyzeShareImport(preview.share.payload, selection, {
      subjects: localData.subjects,
      statuses: localData.statuses,
      slotTypes: localData.slotTypes,
      semesters: localData.semesters,
      sessions: localData.sessions,
      settings: localData.settings,
    });
  }, [
    localData.isLoaded,
    localData.semesters,
    localData.sessions,
    localData.settings,
    localData.slotTypes,
    localData.statuses,
    localData.subjects,
    preview,
    selection,
  ]);

  const payload = preview?.share.payload ?? null;
  const shareableStatuses = useMemo(
    () => (payload?.statuses ?? []).filter((st) => !isPendingStatus(st)),
    [payload?.statuses]
  );
  const timetableSeriesList = useMemo(() => {
    if (!payload?.timetable) return [];
    const grouped = new Map<
      string,
      {
        key: string;
        subjectId: string;
        startTime: string;
        endTime: string;
        firstDate: string;
        count: number;
        ruleSummary: string | null;
      }
    >();
    for (const s of payload.timetable.sessions) {
      const k = s.recurrence_id
        ? `series:${s.recurrence_id}`
        : `single:${s.subject_id}:${s.start_time}:${s.end_time}`;
      const existing = grouped.get(k);
      if (existing) {
        existing.count += 1;
        if (s.date < existing.firstDate) existing.firstDate = s.date;
      } else {
        const rule =
          s.recurrence_id &&
          Object.prototype.hasOwnProperty.call(
            payload.timetable.seriesMeta,
            s.recurrence_id
          ) &&
          payload.timetable.seriesMeta[s.recurrence_id]
            ? payload.timetable.seriesMeta[s.recurrence_id]
            : null;
        grouped.set(k, {
          key: k,
          subjectId: s.subject_id,
          startTime: s.start_time,
          endTime: s.end_time,
          firstDate: s.date,
          count: 1,
          ruleSummary: rule ? formatRecurrenceSummary(rule, s.date) : 'Single / detached',
        });
      }
    }
    return Array.from(grouped.values());
  }, [payload]);

  const hasAnySelection = Boolean(
    selection &&
      (selection.selectedSubjectIds.size > 0 ||
        selection.selectedStatusIds.size > 0 ||
        selection.selectedSlotTypeIds.size > 0 ||
        selection.selectedSemesterIds.size > 0 ||
        selection.selectedSettingKeys.size > 0 ||
        (selection.includeTimetable &&
          (payload?.timetable?.sessions.length ?? 0) > 0))
  );

  const toggleSelectionSet = (
    key:
      | 'selectedSubjectIds'
      | 'selectedStatusIds'
      | 'selectedSlotTypeIds'
      | 'selectedSemesterIds'
      | 'selectedSettingKeys',
    id: string
  ) => {
    setSelection((prev) => {
      if (!prev) return prev;
      const nextSet = new Set(prev[key] as Set<string>);
      if (nextSet.has(id)) nextSet.delete(id);
      else nextSet.add(id);
      return { ...prev, [key]: nextSet };
    });
  };

  const executeCommit = async (
    collisionChoices: Record<string, TimetableCollisionChoice>
  ) => {
    if (!analysis || applyBusy) return;
    setApplyBusy(true);
    setApplyError(null);
    try {
      const result = await commitShareImportPlan(analysis, collisionChoices);
      setCollisionModalOpen(false);
      setAppliedResult(result);
    } catch (err) {
      setApplyError(
        err instanceof Error ? err.message : 'Failed to apply shared setup.'
      );
      throw err;
    } finally {
      setApplyBusy(false);
    }
  };

  const handleStartApply = async (opts?: { stayOffline?: boolean }) => {
    if (!analysis || !hasAnySelection || applyBusy) return;
    setApplyError(null);
    if (opts?.stayOffline) {
      setStayOfflineOptOut(true);
    }
    if (analysis.timetableCollisions.length > 0) {
      setCollisionModalOpen(true);
      return;
    }
    await executeCommit({});
  };

  const handleUndoApplied = async () => {
    if (!appliedResult || undoBusy) return;
    setUndoBusy(true);
    setApplyError(null);
    try {
      await importBackupData(appliedResult.previousBackup);
      scheduleFileSync();
      setAppliedResult(null);
    } catch (err) {
      setApplyError(
        err instanceof Error ? err.message : 'Failed to undo imported setup.'
      );
    } finally {
      setUndoBusy(false);
    }
  };

  const shareSubjectMap = useMemo(
    () => new Map((payload?.subjects ?? []).map((s) => [s.id, s])),
    [payload?.subjects]
  );

  return (
    <div className="min-h-full bg-gcal-shell text-gcal-text flex flex-col relative overflow-x-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-40 dark:opacity-25"
        style={{
          backgroundImage:
            'radial-gradient(rgb(var(--gcal-border)) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />

      <header className="relative z-10 border-b border-gcal-borderLight bg-gcal-shell/90 backdrop-blur-sm">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <a
              href="/"
              onClick={(e) => handleInternalLinkClick(e, '/')}
              className="h-9 px-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[13px] font-medium text-gcal-text inline-flex items-center gap-1.5 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Dayroll</span>
            </a>

            <div className="hidden sm:flex items-center gap-2 pl-1 min-w-0">
              <div className="w-7 h-7 rounded-md bg-gcal-surface border border-gcal-border shadow-xs flex flex-col overflow-hidden shrink-0">
                <div className="h-2 bg-gcal-blueBright w-full" />
                <div className="flex-1 flex items-center justify-center text-[10px] font-semibold text-gcal-blue leading-none tabular-nums">
                  {new Date().getDate()}
                </div>
              </div>
              <span className="text-[16px] font-normal text-gcal-text truncate">
                Dayroll
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isCloudSignedIn && fileSync.user ? (
              <button
                type="button"
                onClick={() => setCloudSyncOpen(true)}
                className="h-8 pl-1.5 pr-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-text inline-flex items-center gap-2 transition-colors"
              >
                <UserAvatar user={fileSync.user} size="xs" />
                <span className="max-w-[130px] truncate">{fileSync.user.displayName}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCloudSyncOpen(true)}
                className="h-8 px-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-blue inline-flex items-center gap-1.5 transition-colors"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign in</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => toggleTheme()}
              title={isDark ? 'Switch to light mode' : 'Switch to night mode'}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to night mode'}
              className="w-8 h-8 rounded-full border border-gcal-border bg-gcal-surface flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-[540px] rounded-[28px] bg-gcal-elevated border border-gcal-borderLight shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 p-5 sm:p-7">
          {loading ? (
            <div className="py-4 flex flex-col items-center space-y-4 animate-pulse">
              <div className="w-16 h-16 rounded-[20px] bg-gcal-surfaceAlt" />
              <div className="h-3.5 w-48 rounded bg-gcal-surfaceAlt" />
              <div className="h-7 w-56 rounded-lg bg-gcal-surfaceAlt" />
              <div className="h-24 w-full rounded-2xl bg-gcal-surfaceAlt" />
              <div className="h-11 w-full rounded-full bg-gcal-surfaceAlt" />
            </div>
          ) : loadError || !preview || !payload || !selection ? (
            <div className="py-2 flex flex-col items-center text-center space-y-4">
              <div className="w-16 h-16 rounded-[20px] bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 flex items-center justify-center text-red-600 dark:text-red-300">
                <AlertCircle className="w-8 h-8" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-[20px] font-semibold text-gcal-text">
                  Share Link Unavailable
                </h1>
                <p className="text-[13px] text-gcal-textMuted leading-relaxed">
                  {loadError ?? 'This setup share link is invalid or has expired.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateApp('/')}
                className="w-full h-11 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors"
              >
                <span>Open Dayroll</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Top Preview Header */}
              <div className="flex flex-col items-center text-center">
                <div className="w-14 h-14 rounded-[18px] bg-gcal-blueTint text-gcal-blue flex items-center justify-center mb-3 shadow-xs">
                  <Share2 className="w-6 h-6" />
                </div>

                <div className="inline-flex items-center justify-center gap-1.5 text-[13px] text-gcal-textMuted mb-1 max-w-full">
                  <UserAvatar user={preview.sender} size="xs" />
                  <span className="truncate">
                    <strong className="font-medium text-gcal-text">
                      {preview.sender.displayName}
                    </strong>{' '}
                    (@{preview.sender.username}) shared a setup
                  </span>
                </div>

                <h1 className="text-[22px] sm:text-[24px] font-semibold text-gcal-text tracking-tight leading-snug max-w-full break-words">
                  {preview.share.title || 'Dayroll Setup'}
                </h1>

                {preview.share.description && (
                  <p className="text-[13px] text-gcal-textMuted mt-1 leading-relaxed max-w-md">
                    {preview.share.description}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
                  <span className="h-7 px-3 rounded-full bg-gcal-surfaceAlt border border-gcal-borderLight text-[11.5px] font-medium text-gcal-text inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-gcal-blue" />
                    {formatExpiryBadge(preview.share.expiresAt)}
                  </span>
                  <span className="h-7 px-3 rounded-full bg-gcal-surfaceAlt border border-gcal-borderLight font-mono text-[11.5px] font-medium text-gcal-textMuted inline-flex items-center">
                    {preview.share.code}
                  </span>
                  {preview.viewer.isSelf && (
                    <span className="h-7 px-3 rounded-full bg-gcal-blueTint text-gcal-blue text-[11.5px] font-medium inline-flex items-center">
                      Your active link
                    </span>
                  )}
                </div>
              </div>

              {appliedResult ? (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-gcal-greenBg/75 border border-gcal-green/35 text-[13px] text-gcal-text space-y-1.5">
                    <div className="flex items-center gap-2 font-semibold">
                      <CheckCircle2 className="w-4 h-4 text-gcal-green shrink-0" />
                      <span>Setup applied to Dayroll</span>
                    </div>
                    <p className="text-[12.5px] text-gcal-textMuted leading-relaxed">
                      {formatAppliedSummary(appliedResult)}
                    </p>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2">
                    <button
                      type="button"
                      onClick={() => navigateApp('/')}
                      className="flex-1 h-11 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
                    >
                      <span>Open Dayroll</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={undoBusy}
                      onClick={() => void handleUndoApplied()}
                      className="h-11 px-4 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                    >
                      {undoBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <RotateCcw className="w-4 h-4" />
                      )}
                      <span>Undo</span>
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Selective Checklist */}
                  <div className="space-y-3 max-h-[48vh] overflow-y-auto gcal-scroll pr-1">
                    {/* Semesters */}
                    {payload.semesters && payload.semesters.length > 0 && (
                      <div className="rounded-2xl border border-gcal-borderLight bg-gcal-surface p-3.5 space-y-2">
                        <div className="text-[12px] font-semibold text-gcal-text">
                          Semesters ({selection.selectedSemesterIds.size}/
                          {payload.semesters.length})
                        </div>
                        <div className="space-y-2">
                          {payload.semesters.map((sem) => {
                            const checked = selection.selectedSemesterIds.has(sem.id);
                            const overlap = analysis?.overlappingSemesters.get(sem.id);
                            const res =
                              selection.semesterResolutions[sem.id] ?? 'skip_map';
                            return (
                              <div
                                key={sem.id}
                                className="rounded-xl border border-gcal-borderLight bg-gcal-shell/60 px-3 py-2 space-y-1.5"
                              >
                                <label className="flex items-center justify-between gap-2 cursor-pointer">
                                  <span className="flex items-center gap-2 min-w-0">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        toggleSelectionSet('selectedSemesterIds', sem.id)
                                      }
                                      className="w-4 h-4 accent-gcal-blue rounded"
                                    />
                                    <span className="text-[13px] font-medium text-gcal-text truncate">
                                      {sem.name}
                                    </span>
                                  </span>
                                  <span className="text-[11px] text-gcal-textSubtle tabular-nums shrink-0">
                                    {sem.start_date} → {sem.end_date}
                                  </span>
                                </label>
                                {checked && overlap && (
                                  <div className="pl-6 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                    <span className="text-amber-700 dark:text-amber-300 font-medium">
                                      Overlaps &ldquo;{overlap.name}&rdquo;
                                    </span>
                                    <select
                                      aria-label={`Resolution for overlapping semester ${sem.name}`}
                                      value={res}
                                      onChange={(e) =>
                                        setSelection((prev) =>
                                          prev
                                            ? {
                                                ...prev,
                                                semesterResolutions: {
                                                  ...prev.semesterResolutions,
                                                  [sem.id]: e.target
                                                    .value as SemesterConflictAction,
                                                },
                                              }
                                            : prev
                                        )
                                      }
                                      className="h-7 px-2 rounded-lg border border-gcal-border bg-gcal-surface text-[11px] text-gcal-text"
                                    >
                                      <option value="skip_map">
                                        Keep mine &amp; link subjects
                                      </option>
                                      <option value="replace_dates">
                                        Update my semester dates
                                      </option>
                                    </select>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Subjects */}
                    {payload.subjects && payload.subjects.length > 0 && (
                      <div className="rounded-2xl border border-gcal-borderLight bg-gcal-surface p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-semibold text-gcal-text">
                            Subjects ({selection.selectedSubjectIds.size}/
                            {payload.subjects.length})
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setSelection((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      selectedSubjectIds:
                                        prev.selectedSubjectIds.size ===
                                        payload.subjects!.length
                                          ? new Set()
                                          : new Set(payload.subjects!.map((s) => s.id)),
                                    }
                                  : prev
                              )
                            }
                            className="text-[11px] font-medium text-gcal-blue hover:underline"
                          >
                            {selection.selectedSubjectIds.size === payload.subjects.length
                              ? 'Unselect all'
                              : 'Select all'}
                          </button>
                        </div>
                        <div className="space-y-1.5">
                          {payload.subjects.map((subj) => {
                            const checked = selection.selectedSubjectIds.has(subj.id);
                            const dup = analysis?.matchingSubjects.get(subj.id);
                            const res = selection.subjectResolutions[subj.id] ?? 'reuse';
                            return (
                              <div
                                key={subj.id}
                                className="rounded-xl border border-gcal-borderLight bg-gcal-shell/60 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                              >
                                <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      toggleSelectionSet('selectedSubjectIds', subj.id)
                                    }
                                    className="w-4 h-4 accent-gcal-blue rounded shrink-0"
                                  />
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: subj.color }}
                                  />
                                  <span className="text-[13px] font-medium text-gcal-text truncate">
                                    {subj.name}
                                  </span>
                                </label>
                                {checked && dup && (
                                  <select
                                    aria-label={`Resolution for duplicate subject ${subj.name}`}
                                    value={res}
                                    onChange={(e) =>
                                      setSelection((prev) =>
                                        prev
                                          ? {
                                              ...prev,
                                              subjectResolutions: {
                                                ...prev.subjectResolutions,
                                                [subj.id]: e.target
                                                  .value as SubjectConflictAction,
                                              },
                                            }
                                          : prev
                                      )
                                    }
                                    className="h-7 px-2 rounded-lg border border-gcal-border bg-gcal-surface text-[11px] text-gcal-text shrink-0"
                                  >
                                    <option value="reuse">Already exists · reuse</option>
                                    <option value="update_color">
                                      Reuse &amp; apply color
                                    </option>
                                    <option value="create_copy">Create separate copy</option>
                                  </select>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Statuses */}
                    {shareableStatuses.length > 0 && (
                      <div className="rounded-2xl border border-gcal-borderLight bg-gcal-surface p-3.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-semibold text-gcal-text">
                            Statuses ({selection.selectedStatusIds.size}/
                            {shareableStatuses.length})
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setSelection((prev) =>
                                prev
                                  ? {
                                      ...prev,
                                      selectedStatusIds:
                                        prev.selectedStatusIds.size ===
                                        shareableStatuses.length
                                          ? new Set()
                                          : new Set(shareableStatuses.map((s) => s.id)),
                                    }
                                  : prev
                              )
                            }
                            className="text-[11px] font-medium text-gcal-blue hover:underline"
                          >
                            {selection.selectedStatusIds.size === shareableStatuses.length
                              ? 'Unselect all'
                              : 'Select all'}
                          </button>
                        </div>
                        <div className="space-y-1.5">
                          {shareableStatuses.map((st) => {
                            const checked = selection.selectedStatusIds.has(st.id);
                            const dupInfo = analysis?.matchingStatuses.get(st.id);
                            const res = selection.statusResolutions[st.id] ?? 'reuse';
                            return (
                              <div
                                key={st.id}
                                className="rounded-xl border border-gcal-borderLight bg-gcal-shell/60 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                              >
                                <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      toggleSelectionSet('selectedStatusIds', st.id)
                                    }
                                    className="w-4 h-4 accent-gcal-blue rounded shrink-0"
                                  />
                                  <span
                                    className="w-2.5 h-2.5 rounded-full shrink-0"
                                    style={{ backgroundColor: st.color }}
                                  />
                                  <span className="text-[13px] font-medium text-gcal-text truncate">
                                    {st.label}
                                  </span>
                                  <span className="text-[11px] text-gcal-textSubtle shrink-0">
                                    ({formatStatusCategoryHint(st.category)})
                                  </span>
                                </label>
                                {checked && dupInfo && (
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    {dupInfo.categoryMismatch && (
                                      <span className="text-[10.5px] text-amber-700 dark:text-amber-300 font-medium">
                                        Category differs
                                      </span>
                                    )}
                                    <select
                                      aria-label={`Resolution for duplicate status ${st.label}`}
                                      value={res}
                                      onChange={(e) =>
                                        setSelection((prev) =>
                                          prev
                                            ? {
                                                ...prev,
                                                statusResolutions: {
                                                  ...prev.statusResolutions,
                                                  [st.id]: e.target
                                                    .value as StatusConflictAction,
                                                },
                                              }
                                            : prev
                                        )
                                      }
                                      className="h-7 px-2 rounded-lg border border-gcal-border bg-gcal-surface text-[11px] text-gcal-text"
                                    >
                                      <option value="reuse">Already exists · skip</option>
                                      <option value="replace">Update mine to match</option>
                                      <option value="create_copy">Create separate copy</option>
                                    </select>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Slot Types */}
                    {payload.slotTypes && payload.slotTypes.length > 0 && (
                      <div className="rounded-2xl border border-gcal-borderLight bg-gcal-surface p-3.5 space-y-2">
                        <div className="text-[12px] font-semibold text-gcal-text">
                          Time Slots ({selection.selectedSlotTypeIds.size}/
                          {payload.slotTypes.length})
                        </div>
                        <div className="space-y-1.5">
                          {payload.slotTypes.map((sl) => {
                            const checked = selection.selectedSlotTypeIds.has(sl.id);
                            const dup = analysis?.matchingSlots.get(sl.id);
                            const res = selection.slotResolutions[sl.id] ?? 'reuse';
                            return (
                              <div
                                key={sl.id}
                                className="rounded-xl border border-gcal-borderLight bg-gcal-shell/60 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                              >
                                <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      toggleSelectionSet('selectedSlotTypeIds', sl.id)
                                    }
                                    className="w-4 h-4 accent-gcal-blue rounded shrink-0"
                                  />
                                  <span className="text-[13px] font-medium text-gcal-text truncate">
                                    {sl.name}
                                  </span>
                                  <span className="text-[11px] text-gcal-textSubtle tabular-nums shrink-0">
                                    {sl.start_time}–{sl.end_time}
                                  </span>
                                </label>
                                {checked && dup && (
                                  <select
                                    aria-label={`Resolution for matching slot ${sl.name}`}
                                    value={res}
                                    onChange={(e) =>
                                      setSelection((prev) =>
                                        prev
                                          ? {
                                              ...prev,
                                              slotResolutions: {
                                                ...prev.slotResolutions,
                                                [sl.id]: e.target.value as SlotConflictAction,
                                              },
                                            }
                                          : prev
                                      )
                                    }
                                    className="h-7 px-2 rounded-lg border border-gcal-border bg-gcal-surface text-[11px] text-gcal-text shrink-0"
                                  >
                                    <option value="reuse">
                                      Matches &ldquo;{dup.name}&rdquo; · reuse
                                    </option>
                                    <option value="create_copy">Create anyway</option>
                                  </select>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Preferences */}
                    {payload.settings && Object.keys(payload.settings).length > 0 && (
                      <div className="rounded-2xl border border-gcal-borderLight bg-gcal-surface p-3.5 space-y-2">
                        <div className="text-[12px] font-semibold text-gcal-text">
                          Preferences ({selection.selectedSettingKeys.size}/
                          {Object.keys(payload.settings).length})
                        </div>
                        <div className="space-y-1.5">
                          {(
                            Object.keys(payload.settings) as (keyof ShareSettingsPatch)[]
                          ).map((key) => {
                            const meta = SHARE_SETTING_LABELS[key];
                            const checked = selection.selectedSettingKeys.has(key);
                            const incomingVal = meta.formatValue(
                              payload.settings?.[key],
                              payload.semesters
                            );
                            const currentVal = meta.formatValue(
                              localData.settings[key],
                              localData.semesters
                            );
                            return (
                              <label
                                key={key}
                                className="flex items-center justify-between gap-2 text-[12px] rounded-xl border border-gcal-borderLight bg-gcal-shell/60 px-3 py-2 cursor-pointer"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      toggleSelectionSet('selectedSettingKeys', key)
                                    }
                                    className="w-4 h-4 accent-gcal-blue rounded"
                                  />
                                  <span className="font-medium text-gcal-text">
                                    {meta.label}
                                  </span>
                                </span>
                                <span className="text-[11px] text-gcal-textMuted shrink-0">
                                  {currentVal} →{' '}
                                  <strong className="text-gcal-text">{incomingVal}</strong>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Blank Timetable */}
                    {payload.timetable && payload.timetable.sessions.length > 0 && (
                      <div className="rounded-2xl border border-gcal-borderLight bg-gcal-surface p-3.5 space-y-2">
                        <label className="flex items-start gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={selection.includeTimetable}
                            onChange={(e) =>
                              setSelection((prev) =>
                                prev
                                  ? { ...prev, includeTimetable: e.target.checked }
                                  : prev
                              )
                            }
                            className="mt-0.5 w-4 h-4 accent-gcal-blue rounded"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-[12.5px] font-semibold text-gcal-text flex items-center gap-1.5">
                              <CalendarClock className="w-3.5 h-3.5 text-gcal-blue shrink-0" />
                              <span>
                                Blank timetable ({payload.timetable.sessions.length} classes)
                              </span>
                            </div>
                            <p className="text-[11px] text-gcal-textMuted mt-0.5">
                              Imported as <strong className="font-medium">Pending</strong>{' '}
                              (excluded from % until you mark them).
                            </p>
                          </div>
                        </label>

                        {selection.includeTimetable && (
                          <div className="pl-6 space-y-1.5">
                            {timetableSeriesList.map((ser) => {
                              const subj = shareSubjectMap.get(ser.subjectId);
                              const subjSelected = selection.selectedSubjectIds.has(
                                ser.subjectId
                              );
                              return (
                                <div
                                  key={ser.key}
                                  className={`flex items-center justify-between gap-2 text-[11.5px] ${
                                    subjSelected ? 'text-gcal-text' : 'text-gcal-textSubtle line-through'
                                  }`}
                                >
                                  <span className="flex items-center gap-1.5 min-w-0">
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: subj?.color ?? '#1a73e8' }}
                                    />
                                    <span className="font-medium truncate">
                                      {subj?.name ?? 'Subject'}
                                    </span>
                                    <span className="text-gcal-textMuted truncate tabular-nums">
                                      {ser.startTime}–{ser.endTime} · {ser.ruleSummary}
                                    </span>
                                  </span>
                                  <span className="text-gcal-textSubtle shrink-0 tabular-nums">
                                    {ser.count}
                                  </span>
                                </div>
                              );
                            })}

                            {analysis &&
                              (analysis.timetableCollisions.length > 0 ||
                                analysis.exactDuplicateSkippedCount > 0) && (
                                <div className="pt-1 text-[11px] text-amber-700 dark:text-amber-300 font-medium">
                                  {analysis.exactDuplicateSkippedCount > 0 && (
                                    <span>
                                      {analysis.exactDuplicateSkippedCount} already on
                                      calendar (will skip)
                                    </span>
                                  )}
                                  {analysis.exactDuplicateSkippedCount > 0 &&
                                    analysis.timetableCollisions.length > 0 &&
                                    ' · '}
                                  {analysis.timetableCollisions.length > 0 && (
                                    <span>
                                      {analysis.timetableCollisions.length} time conflict
                                      {analysis.timetableCollisions.length === 1
                                        ? ''
                                        : 's'}{' '}
                                      to resolve on apply
                                    </span>
                                  )}
                                </div>
                              )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {applyError && (
                    <div className="p-3 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 text-[12px] text-red-700 dark:text-red-200 flex items-center gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0" />
                      <span>{applyError}</span>
                    </div>
                  )}

                  {/* Footer CTA */}
                  <div className="space-y-2.5 pt-1">
                    {fileSync.status === 'checking' || !localData.isLoaded ? (
                      <button
                        type="button"
                        disabled
                        className="w-full h-11 rounded-full bg-gcal-blue/60 text-gcal-onBlue text-[14px] font-medium inline-flex items-center justify-center gap-2"
                      >
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Preparing your workspace…</span>
                      </button>
                    ) : fileSync.status === 'conflict' ? (
                      <button
                        type="button"
                        onClick={() => setCloudSyncOpen(true)}
                        className="w-full h-11 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors"
                      >
                        <AlertTriangle className="w-4 h-4" />
                        <span>Resolve Sync Conflict Before Applying</span>
                      </button>
                    ) : fileSync.status === 'locked' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => setCloudSyncOpen(true)}
                          className="w-full h-11 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
                        >
                          <LogIn className="w-4 h-4" />
                          <span>Sign in to Sync &amp; Apply</span>
                        </button>
                        <button
                          type="button"
                          disabled={!hasAnySelection || applyBusy}
                          onClick={() => void handleStartApply({ stayOffline: true })}
                          className="w-full h-10 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[13px] font-medium inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                        >
                          <span>
                            {analysis && analysis.timetableCollisions.length > 0
                              ? `Apply locally (resolve ${analysis.timetableCollisions.length} conflict${
                                  analysis.timetableCollisions.length === 1 ? '' : 's'
                                })`
                              : 'Apply locally (Browser-only)'}
                          </span>
                        </button>
                        <p className="text-[11px] text-center text-gcal-textSubtle leading-relaxed">
                          Have a Cloud Sync account? Sign in first so this merges with your
                          synced data cleanly.
                        </p>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={!hasAnySelection || applyBusy}
                        onClick={() => void handleStartApply()}
                        className="w-full h-11 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors shadow-xs disabled:opacity-50"
                      >
                        {applyBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Check className="w-4 h-4" />
                        )}
                        <span>
                          {applyBusy
                            ? 'Applying setup…'
                            : analysis && analysis.timetableCollisions.length > 0
                              ? `Review ${analysis.timetableCollisions.length} Conflict${
                                  analysis.timetableCollisions.length === 1 ? '' : 's'
                                } & Apply`
                              : 'Apply Selected to Dayroll'}
                        </span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </main>

      <ShareCollisionModal
        open={collisionModalOpen}
        collisions={analysis?.timetableCollisions ?? []}
        subjectMap={localData.subjectMap}
        statusMap={localData.statusMap}
        applying={applyBusy}
        onCancel={() => setCollisionModalOpen(false)}
        onFinish={executeCommit}
      />

      <CloudSyncModal
        open={cloudSyncOpen}
        fileSync={fileSync}
        postAuthShareCode={formattedCode}
        onClose={() => setCloudSyncOpen(false)}
      />
    </div>
  );
}

