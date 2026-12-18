import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  RefreshCw,
  Share2,
  Trash2,
} from 'lucide-react';
import { DEFAULT_SHARE_TTL_HOURS } from '../../shared/sharePayload.mjs';
import { DEFAULT_SETTINGS } from '../db/database';
import type { FileSyncState } from '../db/fileSync';
import type {
  ActiveShareSummary,
  AppSettings,
  Semester,
  Session,
  ShareSettingsPatch,
  ShareTtlHours,
  SlotType,
  Status,
  Subject,
} from '../types';
import { formatStatusCategoryHint, isPendingStatus } from '../utils/attendance';
import { buildSharePath, buildShareUrl, navigateApp } from '../utils/appRoute';
import {
  buildSharePayloadFromLocal,
  SHARE_SETTING_LABELS,
  summarizeTimetableCandidates,
} from '../utils/shareMerge';

interface ShareSetupSectionProps {
  open: boolean;
  active?: boolean;
  embedded?: boolean;
  fileSync: FileSyncState;
  subjects: Subject[];
  statuses: Status[];
  slotTypes: SlotType[];
  semesters: Semester[];
  activeSemesterId: string | null;
  sessions: Session[];
  settings: AppSettings;
  onCloseModal: () => void;
  onOpenSyncModal: () => void;
}

const TTL_OPTIONS: readonly { value: ShareTtlHours; label: string }[] = [
  { value: 24, label: '24 hours' },
  { value: 168, label: '7 days' },
  { value: 720, label: '30 days' },
];

function formatRemainingTime(expiresAtIso: string): string {
  const diffMs = Date.parse(expiresAtIso) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'Expired';
  const totalHours = Math.floor(diffMs / (1000 * 60 * 60));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  if (days >= 1) {
    return hours > 0 ? `Expires in ${days}d ${hours}h` : `Expires in ${days}d`;
  }
  if (totalHours >= 1) {
    return `Expires in ${totalHours}h`;
  }
  const mins = Math.max(1, Math.floor(diffMs / (1000 * 60)));
  return `Expires in ${mins}m`;
}

function summarizeCountsPills(counts: ActiveShareSummary['counts']): string[] {
  const parts: string[] = [];
  if (counts.subjects > 0) {
    parts.push(`${counts.subjects} subject${counts.subjects === 1 ? '' : 's'}`);
  }
  if (counts.statuses > 0) {
    parts.push(`${counts.statuses} status${counts.statuses === 1 ? '' : 'es'}`);
  }
  if (counts.slotTypes > 0) {
    parts.push(`${counts.slotTypes} slot${counts.slotTypes === 1 ? '' : 's'}`);
  }
  if (counts.semesters > 0) {
    parts.push(`${counts.semesters} semester${counts.semesters === 1 ? '' : 's'}`);
  }
  if (counts.settings > 0) {
    parts.push(`${counts.settings} pref${counts.settings === 1 ? '' : 's'}`);
  }
  if (counts.timetableSessions > 0) {
    parts.push(
      `${counts.timetableSessions} timetable slot${counts.timetableSessions === 1 ? '' : 's'}`
    );
  }
  return parts;
}

export function ShareSetupSection({
  open,
  active = true,
  embedded = false,
  fileSync,
  subjects,
  statuses,
  slotTypes,
  semesters,
  activeSemesterId,
  sessions,
  settings = DEFAULT_SETTINGS,
  onCloseModal,
  onOpenSyncModal,
}: ShareSetupSectionProps) {
  const isCloudSignedIn =
    fileSync.storage === 'cloud' &&
    Boolean(fileSync.user?.id) &&
    fileSync.status !== 'locked' &&
    fileSync.status !== 'checking';

  const [loadingActive, setLoadingActive] = useState(false);
  const [activeShare, setActiveShare] = useState<ActiveShareSummary | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Builder state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [ttlHours, setTtlHours] = useState<ShareTtlHours>(
    DEFAULT_SHARE_TTL_HOURS as ShareTtlHours
  );
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<Set<string>>(new Set());
  const [selectedStatusIds, setSelectedStatusIds] = useState<Set<string>>(new Set());
  const [selectedSlotIds, setSelectedSlotIds] = useState<Set<string>>(new Set());
  const [selectedSemesterIds, setSelectedSemesterIds] = useState<Set<string>>(new Set());
  const [selectedSettingsKeys, setSelectedSettingsKeys] = useState<
    Set<keyof ShareSettingsPatch>
  >(new Set());
  const [includeTimetable, setIncludeTimetable] = useState(false);
  const [timetableScopeSemesterId, setTimetableScopeSemesterId] = useState<
    string | '__ALL__'
  >('__ALL__');
  const [selectedSeriesIds, setSelectedSeriesIds] = useState<Set<string>>(new Set());
  const [includeNonRecurring, setIncludeNonRecurring] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<string | null>('subjects');

  const shareableStatuses = useMemo(
    () => statuses.filter((st) => !isPendingStatus(st)),
    [statuses]
  );

  const timetableCandidates = useMemo(
    () =>
      summarizeTimetableCandidates(
        sessions,
        subjects,
        semesters,
        timetableScopeSemesterId
      ),
    [sessions, subjects, semesters, timetableScopeSemesterId]
  );

  const resetBuilderDefaults = useCallback(() => {
    const scopedSubjs = activeSemesterId
      ? subjects.filter((s) => !s.semester_id || s.semester_id === activeSemesterId)
      : subjects;
    setTitle('');
    setDescription('');
    setTtlHours(DEFAULT_SHARE_TTL_HOURS as ShareTtlHours);
    setSelectedSubjectIds(new Set(scopedSubjs.map((s) => s.id)));
    setSelectedStatusIds(new Set(shareableStatuses.map((s) => s.id)));
    setSelectedSlotIds(new Set(slotTypes.map((s) => s.id)));
    setSelectedSemesterIds(
      new Set(activeSemesterId ? [activeSemesterId] : semesters.map((s) => s.id))
    );
    setSelectedSettingsKeys(new Set(['target_percentage']));
    setTimetableScopeSemesterId(activeSemesterId ?? '__ALL__');
    setIncludeTimetable(false);
    setIncludeNonRecurring(false);
  }, [activeSemesterId, semesters, shareableStatuses, slotTypes, subjects]);

  // Keep selectedSeriesIds synced when scope changes or timetable toggled on
  useEffect(() => {
    setSelectedSeriesIds(
      new Set(timetableCandidates.series.map((ser) => ser.recurrenceId))
    );
  }, [timetableCandidates.series]);

  const fetchActiveShare = useCallback(async () => {
    if (!isCloudSignedIn) {
      setActiveShare(null);
      return;
    }
    setLoadingActive(true);
    setError(null);
    try {
      const res = await fetch('/api/shares/mine', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const json = (await res.json().catch(() => null)) as {
        active?: ActiveShareSummary | null;
        error?: string;
      } | null;
      if (!res.ok) {
        if (res.status === 401) {
          setActiveShare(null);
          return;
        }
        throw new Error(json?.error || `Failed to load share status (HTTP ${res.status})`);
      }
      const active = json?.active ?? null;
      setActiveShare(active);
      setBuilderOpen(!active);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check active share link.');
    } finally {
      setLoadingActive(false);
    }
  }, [isCloudSignedIn]);

  const [activated, setActivated] = useState(open && active);

  useEffect(() => {
    if (!open) {
      setActivated(false);
      setError(null);
      setNotice(null);
      setCopied(false);
      return;
    }
    if (active) {
      setActivated(true);
    }
  }, [open, active]);

  useEffect(() => {
    if (!open || !activated) return;
    resetBuilderDefaults();
    void fetchActiveShare();
  }, [open, activated, fetchActiveShare, resetBuilderDefaults]);

  // Subjects required by currently selected timetable items
  const requiredSubjectIdsForTimetable = useMemo(() => {
    const req = new Set<string>();
    if (!includeTimetable) return req;
    for (const ser of timetableCandidates.series) {
      if (selectedSeriesIds.has(ser.recurrenceId)) {
        req.add(ser.subjectId);
      }
    }
    return req;
  }, [includeTimetable, selectedSeriesIds, timetableCandidates.series]);

  const previewPayload = useMemo(
    () =>
      buildSharePayloadFromLocal({
        title,
        description,
        subjects,
        statuses,
        slotTypes,
        semesters,
        sessions,
        settings,
        selectedSubjectIds,
        selectedStatusIds,
        selectedSlotTypeIds: selectedSlotIds,
        selectedSemesterIds,
        selectedSettingsKeys,
        includeTimetable,
        selectedSeriesIds,
        includeNonRecurring,
        timetableScopeSemesterId,
      }),
    [
      description,
      includeNonRecurring,
      includeTimetable,
      selectedSemesterIds,
      selectedSeriesIds,
      selectedSettingsKeys,
      selectedSlotIds,
      selectedStatusIds,
      selectedSubjectIds,
      semesters,
      sessions,
      settings,
      slotTypes,
      statuses,
      subjects,
      timetableScopeSemesterId,
      title,
    ]
  );

  const toggleIdInSet = <T extends string>(
    setter: React.Dispatch<React.SetStateAction<Set<T>>>,
    id: T
  ) => {
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleCopyLink = async (code: string) => {
    const url = buildShareUrl(code);
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy automatically. Copy the link text manually.');
    }
  };

  const handleCreateOrReplace = async () => {
    if (!previewPayload || submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/shares/mine', {
        method: 'PUT',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ttlHours,
          payload: previewPayload,
        }),
      });
      const json = (await res.json().catch(() => null)) as {
        active?: ActiveShareSummary;
        error?: string;
      } | null;
      if (!res.ok || !json?.active) {
        throw new Error(json?.error || `Failed to create share link (HTTP ${res.status})`);
      }
      setActiveShare(json.active);
      setBuilderOpen(false);
      setNotice('Share link ready! Anyone with the link can pick what to import.');
      await handleCopyLink(json.active.code);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate share link.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async () => {
    if (revoking) return;
    setRevoking(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch('/api/shares/mine', {
        method: 'DELETE',
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        throw new Error(json?.error || `Failed to revoke share link (HTTP ${res.status})`);
      }
      setActiveShare(null);
      setBuilderOpen(true);
      setNotice('Active share link revoked.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke share link.');
    } finally {
      setRevoking(false);
    }
  };

  const standaloneCountForSelectedSubjects = useMemo(() => {
    if (selectedSubjectIds.size === 0) return timetableCandidates.standaloneSessions.length;
    return timetableCandidates.standaloneSessions.filter((s) =>
      selectedSubjectIds.has(s.subject_id)
    ).length;
  }, [selectedSubjectIds, timetableCandidates.standaloneSessions]);

  const settingKeys: (keyof ShareSettingsPatch)[] = [
    'target_percentage',
    'timeline_start_hour',
    'timeline_end_hour',
    'week_starts_on',
    'active_semester_id',
  ];

  return (
    <div className={`${embedded ? '' : 'pt-3 border-t border-gcal-borderLight '}space-y-3`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-gcal-textSubtle">
          <Share2 className="w-3.5 h-3.5 text-gcal-blue" />
          <span>Share Setup Link</span>
        </div>
        {isCloudSignedIn && activeShare && (
          <span className="text-[11px] text-gcal-textMuted inline-flex items-center gap-1">
            <Clock className="w-3 h-3 text-gcal-blue" />
            {formatRemainingTime(activeShare.expiresAt)}
          </span>
        )}
      </div>

      {isCloudSignedIn && (
        <p className="text-[12px] text-gcal-textMuted leading-relaxed">
          Generate a one-time link to send chosen subjects, statuses, slots, preferences, or a
          blank timetable to classmates.
        </p>
      )}

      {!isCloudSignedIn ? (
        <div className="rounded-2xl border border-gcal-borderLight bg-gcal-shell/60 p-3.5 space-y-2.5">
          <p className="text-[12px] text-gcal-textMuted leading-relaxed">
            Create a short link to share chosen subjects, statuses, slots, preferences, or a
            blank timetable with classmates. Sign in to Cloud Sync to host a link (1 active
            link per account).
          </p>
          <button
            type="button"
            onClick={() => {
              onCloseModal();
              onOpenSyncModal();
            }}
            className="h-9 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>Sign in to share setup</span>
          </button>
        </div>
      ) : loadingActive ? (
        <div className="rounded-2xl border border-gcal-borderLight bg-gcal-shell/60 p-3.5 flex items-center gap-2 text-[12px] text-gcal-textMuted">
          <Loader2 className="w-4 h-4 animate-spin text-gcal-blue shrink-0" />
          <span>Checking your active share link…</span>
        </div>
      ) : (
        <div className="space-y-3">
          {activeShare && (
            <div className="rounded-2xl border border-gcal-blue/30 bg-gcal-blueTint/20 p-3.5 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-gcal-text truncate">
                    {activeShare.title || 'Active Setup Share'}
                  </div>
                  {activeShare.description && (
                    <p className="text-[11px] text-gcal-textMuted mt-0.5 line-clamp-2">
                      {activeShare.description}
                    </p>
                  )}
                </div>
                <span className="px-2 py-0.5 rounded-full bg-gcal-surface border border-gcal-borderLight font-mono text-[11px] font-semibold text-gcal-text shrink-0">
                  {activeShare.code}
                </span>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {summarizeCountsPills(activeShare.counts).map((label) => (
                  <span
                    key={label}
                    className="h-5 px-2 rounded-full bg-gcal-surface border border-gcal-borderLight text-[10.5px] font-medium text-gcal-textMuted inline-flex items-center"
                  >
                    {label}
                  </span>
                ))}
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  readOnly
                  aria-label="Active share URL"
                  value={buildShareUrl(activeShare.code)}
                  onFocus={(e) => e.currentTarget.select()}
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface font-mono text-[11px] text-gcal-text"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyLink(activeShare.code)}
                  className="h-8 px-3 rounded-xl bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[11.5px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  title="Preview share page"
                  aria-label="Preview share page"
                  onClick={() => {
                    onCloseModal();
                    navigateApp(buildSharePath(activeShare.code));
                  }}
                  className="w-8 h-8 rounded-xl border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-textMuted inline-flex items-center justify-center shrink-0"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => setBuilderOpen((v) => !v)}
                  className="h-8 px-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[11.5px] font-medium text-gcal-text inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3 h-3 text-gcal-blue" />
                  <span>{builderOpen ? 'Hide editor' : 'Replace with new link'}</span>
                </button>

                <button
                  type="button"
                  disabled={revoking}
                  onClick={() => void handleRevoke()}
                  className="h-8 px-3 rounded-full text-[11.5px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 inline-flex items-center gap-1 disabled:opacity-60"
                >
                  {revoking ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Trash2 className="w-3 h-3" />
                  )}
                  <span>Revoke</span>
                </button>
              </div>
            </div>
          )}

          {builderOpen && (
            <div className="rounded-2xl border border-gcal-borderLight bg-gcal-shell/60 p-3.5 space-y-3">
              {activeShare && (
                <div className="px-2.5 py-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 text-[11px] text-amber-800 dark:text-amber-200 leading-snug">
                  You can have 1 active link at a time. Generating a new link will replace and
                  deactivate <strong className="font-mono">{activeShare.code}</strong>.
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  maxLength={80}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Title (optional, e.g. Sem 8 Setup)"
                  className="h-9 px-3 rounded-xl border border-gcal-border bg-gcal-surface text-[12px] text-gcal-text focus:outline-none focus:border-gcal-blue"
                />
                <select
                  aria-label="Share link expiration"
                  value={ttlHours}
                  onChange={(e) => setTtlHours(Number(e.target.value) as ShareTtlHours)}
                  className="h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface text-[12px] text-gcal-text focus:outline-none focus:border-gcal-blue"
                >
                  {TTL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      Expires in {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <input
                type="text"
                maxLength={240}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Note for recipients (optional)"
                className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-gcal-surface text-[12px] text-gcal-text focus:outline-none focus:border-gcal-blue"
              />

              {/* Subjects */}
              {subjects.length > 0 && (
                <div className="rounded-xl border border-gcal-borderLight bg-gcal-surface overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedGroup((g) => (g === 'subjects' ? null : 'subjects'))
                    }
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-gcal-hover/40"
                  >
                    <span className="text-[12px] font-medium text-gcal-text">
                      Subjects ({selectedSubjectIds.size}/{subjects.length})
                    </span>
                    {expandedGroup === 'subjects' ? (
                      <ChevronUp className="w-4 h-4 text-gcal-textMuted" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-gcal-textMuted" />
                    )}
                  </button>
                  {expandedGroup === 'subjects' && (
                    <div className="px-3 pb-2.5 pt-1 border-t border-gcal-borderLight space-y-2">
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedSubjectIds(new Set(subjects.map((s) => s.id)))
                          }
                          className="text-gcal-blue hover:underline font-medium"
                        >
                          Select all
                        </button>
                        {activeSemesterId && (
                          <button
                            type="button"
                            onClick={() =>
                              setSelectedSubjectIds(
                                new Set(
                                  subjects
                                    .filter(
                                      (s) => !s.semester_id || s.semester_id === activeSemesterId
                                    )
                                    .map((s) => s.id)
                                )
                              )
                            }
                            className="text-gcal-blue hover:underline font-medium"
                          >
                            Active semester only
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedSubjectIds(new Set(requiredSubjectIdsForTimetable))
                          }
                          className="text-gcal-textMuted hover:underline ml-auto"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {subjects.map((subj) => {
                          const required = requiredSubjectIdsForTimetable.has(subj.id);
                          const checked = required || selectedSubjectIds.has(subj.id);
                          return (
                            <button
                              key={subj.id}
                              type="button"
                              disabled={required}
                              onClick={() => toggleIdInSet(setSelectedSubjectIds, subj.id)}
                              title={
                                required
                                  ? 'Required by selected timetable series'
                                  : subj.name
                              }
                              className={`h-7 px-2.5 rounded-full text-[11.5px] inline-flex items-center gap-1.5 border transition-colors ${
                                checked
                                  ? 'bg-gcal-blueTint border-gcal-blue/50 text-gcal-text font-medium'
                                  : 'bg-gcal-shell border-gcal-borderLight text-gcal-textMuted'
                              } ${required ? 'opacity-85 cursor-not-allowed' : ''}`}
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: subj.color }}
                              />
                              <span className="truncate max-w-[140px]">{subj.name}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Statuses */}
              {shareableStatuses.length > 0 && (
                <div className="rounded-xl border border-gcal-borderLight bg-gcal-surface overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedGroup((g) => (g === 'statuses' ? null : 'statuses'))
                    }
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-gcal-hover/40"
                  >
                    <span className="text-[12px] font-medium text-gcal-text">
                      Statuses ({selectedStatusIds.size}/{shareableStatuses.length})
                    </span>
                    {expandedGroup === 'statuses' ? (
                      <ChevronUp className="w-4 h-4 text-gcal-textMuted" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-gcal-textMuted" />
                    )}
                  </button>
                  {expandedGroup === 'statuses' && (
                    <div className="px-3 pb-2.5 pt-1 border-t border-gcal-borderLight space-y-2">
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedStatusIds(
                              new Set(shareableStatuses.map((s) => s.id))
                            )
                          }
                          className="text-gcal-blue hover:underline font-medium"
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedStatusIds(new Set())}
                          className="text-gcal-textMuted hover:underline ml-auto"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {shareableStatuses.map((st) => {
                          const checked = selectedStatusIds.has(st.id);
                          return (
                            <button
                              key={st.id}
                              type="button"
                              onClick={() => toggleIdInSet(setSelectedStatusIds, st.id)}
                              className={`h-7 px-2.5 rounded-full text-[11.5px] inline-flex items-center gap-1.5 border transition-colors ${
                                checked
                                  ? 'bg-gcal-blueTint border-gcal-blue/50 text-gcal-text font-medium'
                                  : 'bg-gcal-shell border-gcal-borderLight text-gcal-textMuted'
                              }`}
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: st.color }}
                              />
                              <span>{st.label}</span>
                              <span className="text-[10px] text-gcal-textSubtle">
                                ({formatStatusCategoryHint(st.category)})
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Slot Types */}
              {slotTypes.length > 0 && (
                <div className="rounded-xl border border-gcal-borderLight bg-gcal-surface overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setExpandedGroup((g) => (g === 'slots' ? null : 'slots'))}
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-gcal-hover/40"
                  >
                    <span className="text-[12px] font-medium text-gcal-text">
                      Time Slots ({selectedSlotIds.size}/{slotTypes.length})
                    </span>
                    {expandedGroup === 'slots' ? (
                      <ChevronUp className="w-4 h-4 text-gcal-textMuted" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-gcal-textMuted" />
                    )}
                  </button>
                  {expandedGroup === 'slots' && (
                    <div className="px-3 pb-2.5 pt-1 border-t border-gcal-borderLight space-y-2">
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedSlotIds(new Set(slotTypes.map((s) => s.id)))
                          }
                          className="text-gcal-blue hover:underline font-medium"
                        >
                          Select all
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedSlotIds(new Set())}
                          className="text-gcal-textMuted hover:underline ml-auto"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {slotTypes.map((sl) => {
                          const checked = selectedSlotIds.has(sl.id);
                          return (
                            <button
                              key={sl.id}
                              type="button"
                              onClick={() => toggleIdInSet(setSelectedSlotIds, sl.id)}
                              className={`h-7 px-2.5 rounded-full text-[11.5px] inline-flex items-center gap-1 border transition-colors ${
                                checked
                                  ? 'bg-gcal-blueTint border-gcal-blue/50 text-gcal-text font-medium'
                                  : 'bg-gcal-shell border-gcal-borderLight text-gcal-textMuted'
                              }`}
                            >
                              <span>{sl.name}</span>
                              <span className="text-[10px] text-gcal-textSubtle tabular-nums">
                                ({sl.start_time}–{sl.end_time})
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Semesters */}
              {semesters.length > 0 && (
                <div className="rounded-xl border border-gcal-borderLight bg-gcal-surface overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedGroup((g) => (g === 'semesters' ? null : 'semesters'))
                    }
                    className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-gcal-hover/40"
                  >
                    <span className="text-[12px] font-medium text-gcal-text">
                      Semesters ({selectedSemesterIds.size}/{semesters.length})
                    </span>
                    {expandedGroup === 'semesters' ? (
                      <ChevronUp className="w-4 h-4 text-gcal-textMuted" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-gcal-textMuted" />
                    )}
                  </button>
                  {expandedGroup === 'semesters' && (
                    <div className="px-3 pb-2.5 pt-1 border-t border-gcal-borderLight space-y-1.5">
                      {semesters.map((sem) => {
                        const checked = selectedSemesterIds.has(sem.id);
                        return (
                          <label
                            key={sem.id}
                            className="flex items-center justify-between gap-2 text-[12px] cursor-pointer py-0.5"
                          >
                            <span className="flex items-center gap-2 min-w-0">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() =>
                                  toggleIdInSet(setSelectedSemesterIds, sem.id)
                                }
                                className="w-3.5 h-3.5 accent-gcal-blue rounded"
                              />
                              <span className="font-medium text-gcal-text truncate">
                                {sem.name}
                              </span>
                            </span>
                            <span className="text-[10.5px] text-gcal-textSubtle tabular-nums shrink-0">
                              {sem.start_date} → {sem.end_date}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Preferences */}
              <div className="rounded-xl border border-gcal-borderLight bg-gcal-surface overflow-hidden">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedGroup((g) => (g === 'settings' ? null : 'settings'))
                  }
                  className="w-full px-3 py-2 flex items-center justify-between gap-2 text-left hover:bg-gcal-hover/40"
                >
                  <span className="text-[12px] font-medium text-gcal-text">
                    Preferences ({selectedSettingsKeys.size}/{settingKeys.length})
                  </span>
                  {expandedGroup === 'settings' ? (
                    <ChevronUp className="w-4 h-4 text-gcal-textMuted" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-gcal-textMuted" />
                  )}
                </button>
                {expandedGroup === 'settings' && (
                  <div className="px-3 pb-2.5 pt-1 border-t border-gcal-borderLight space-y-1.5">
                    {settingKeys.map((key) => {
                      const meta = SHARE_SETTING_LABELS[key];
                      const checked = selectedSettingsKeys.has(key);
                      const disabledActiveSem =
                        key === 'active_semester_id' &&
                        Boolean(settings.active_semester_id) &&
                        !selectedSemesterIds.has(settings.active_semester_id!);
                      return (
                        <label
                          key={key}
                          className={`flex items-center justify-between gap-2 text-[12px] py-0.5 ${
                            disabledActiveSem
                              ? 'opacity-50 cursor-not-allowed'
                              : 'cursor-pointer'
                          }`}
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              disabled={disabledActiveSem}
                              checked={checked && !disabledActiveSem}
                              onChange={() =>
                                toggleIdInSet(setSelectedSettingsKeys, key)
                              }
                              className="w-3.5 h-3.5 accent-gcal-blue rounded"
                            />
                            <span className="text-gcal-text">{meta.label}</span>
                          </span>
                          <span className="text-[11px] text-gcal-textMuted shrink-0">
                            {meta.formatValue(settings[key], semesters)}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Blank Timetable / Schedule */}
              {(timetableCandidates.series.length > 0 ||
                timetableCandidates.standaloneSessions.length > 0 ||
                sessions.length > 0) && (
                <div className="rounded-xl border border-gcal-borderLight bg-gcal-surface p-3 space-y-2.5">
                  <label className="flex items-start gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeTimetable}
                      onChange={(e) => setIncludeTimetable(e.target.checked)}
                      className="mt-0.5 w-3.5 h-3.5 accent-gcal-blue rounded"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium text-gcal-text flex items-center gap-1.5">
                        <CalendarClock className="w-3.5 h-3.5 text-gcal-blue shrink-0" />
                        <span>Share blank timetable (no attendance marks)</span>
                      </div>
                      <p className="text-[10.5px] text-gcal-textSubtle mt-0.5 leading-snug">
                        Includes class dates &amp; moved slots cleanly without Present/Absent
                        history. Imported as Pending.
                      </p>
                    </div>
                  </label>

                  {includeTimetable && (
                    <div className="pl-5 space-y-2 border-t border-gcal-borderLight pt-2">
                      {semesters.length > 0 && (
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-gcal-textMuted">
                            Schedule scope
                          </span>
                          <select
                            aria-label="Timetable scope"
                            value={timetableScopeSemesterId}
                            onChange={(e) => setTimetableScopeSemesterId(e.target.value)}
                            className="h-7 px-2 rounded-lg border border-gcal-border bg-gcal-shell text-[11px] text-gcal-text"
                          >
                            <option value="__ALL__">All semesters</option>
                            {semesters.map((sem) => (
                              <option key={sem.id} value={sem.id}>
                                {sem.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      {timetableCandidates.series.length > 0 ? (
                        <div className="space-y-1 max-h-36 overflow-y-auto gcal-scroll pr-1">
                          {timetableCandidates.series.map((ser) => {
                            const checked = selectedSeriesIds.has(ser.recurrenceId);
                            return (
                              <label
                                key={ser.recurrenceId}
                                className="flex items-center justify-between gap-2 text-[11.5px] cursor-pointer py-0.5"
                              >
                                <span className="flex items-center gap-2 min-w-0">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() =>
                                      toggleIdInSet(setSelectedSeriesIds, ser.recurrenceId)
                                    }
                                    className="w-3.5 h-3.5 accent-gcal-blue rounded shrink-0"
                                  />
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: ser.subjectColor }}
                                  />
                                  <span className="font-medium text-gcal-text truncate">
                                    {ser.subjectName}
                                  </span>
                                  <span className="text-[10.5px] text-gcal-textMuted truncate tabular-nums">
                                    {ser.startTime}–{ser.endTime} · {ser.ruleSummary}
                                  </span>
                                </span>
                                <span className="text-[10.5px] text-gcal-textSubtle shrink-0 tabular-nums">
                                  {ser.count}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-[11px] text-gcal-textSubtle">
                          No repeating series found in this scope.
                        </p>
                      )}

                      <label className="flex items-start gap-2 cursor-pointer pt-1 border-t border-gcal-borderLight">
                        <input
                          type="checkbox"
                          checked={includeNonRecurring}
                          onChange={(e) => setIncludeNonRecurring(e.target.checked)}
                          className="mt-0.5 w-3.5 h-3.5 accent-gcal-blue rounded"
                        />
                        <span className="text-[11px] text-gcal-textMuted leading-snug">
                          Also include non-recurring / detached classes (
                          {standaloneCountForSelectedSubjects})
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={!previewPayload || submitting}
                onClick={() => void handleCreateOrReplace()}
                className="w-full h-10 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Share2 className="w-4 h-4" />
                )}
                <span>
                  {submitting
                    ? 'Generating link…'
                    : activeShare
                      ? 'Replace active share link'
                      : 'Generate share link'}
                </span>
              </button>
            </div>
          )}

          {error && (
            <div className="p-2.5 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 text-[11.5px] text-red-700 dark:text-red-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <p className="text-[12px] font-medium text-gcal-green">{notice}</p>
          )}
        </div>
      )}
    </div>
  );
}

