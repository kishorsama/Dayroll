import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  Copy,
  Download,
  GripVertical,
  Laptop,
  Loader2,
  Lock,
  MessageSquare,
  Moon,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import type { DeleteStatusResolution } from '../hooks/useAttendanceData';
import {
  APP_VERSION_INFO,
  formatVersionClipboardText,
  formatVersionDetailLine,
} from '../utils/appVersion';
import { handleInternalLinkClick } from '../utils/appRoute';
import { PushNotificationsControl } from './PushNotificationsControl';
import { computeEdgeAutoScrollDelta } from '../utils/pointerDrag';
import { isMobilePlatform, usePwaInstall } from '../utils/pwaInstall';
import {
  activateWaitingSwUpdate,
  checkForSwUpdateNow,
  type SwWorkerLike,
} from '../utils/pwaUpdate';
import type {
  AppSettings,
  Semester,
  SlotType,
  Status,
  StatusCategory,
  Subject,
  WeightingMode,
} from '../types';
import {
  filterSubjectsBySemester,
  findDuplicateStatusLabel,
  findOverlappingSemester,
  findPendingStatus,
  getSemesterProgress,
  isPendingStatus,
  reorderStatusIds,
} from '../utils/attendance';
import {
  CATEGORY_DEFAULT_COLOR,
  CATEGORY_META,
  DEFAULT_SUBJECT_COLOR,
  getReadableTextColor,
  pickNextSubjectColor,
  STATUS_CATEGORIES,
  STATUS_SWATCHES,
  SUBJECT_SWATCHES,
} from '../utils/colors';
import {
  addDays,
  computeDefaultPoints,
  computeDurationHours,
  formatLocalDate,
  formatShortDateLabel,
  parseLocalDate,
} from '../utils/time';
import { ColorSwatchPicker } from './ColorSwatchPicker';
import { useTheme, type ThemePreference } from '../utils/theme';

export type ManageTab =
  | 'slots'
  | 'statuses'
  | 'subjects'
  | 'semesters'
  | 'preferences'
  | 'about';

interface ManageModalProps {
  open: boolean;
  initialTab: ManageTab;
  focusSubjectId?: string | null;
  todayStr: string;
  subjects: Subject[];
  statuses: Status[];
  statusSessionCounts?: Map<string, number>;
  slotTypes: SlotType[];
  semesters: Semester[];
  activeSemesterId: string | null;
  settings: AppSettings;
  onClose: () => void;
  onSaveSlotType: (input: Omit<SlotType, 'id' | 'created_at'> & { id?: string }) => Promise<unknown>;
  onDeleteSlotType: (id: string) => Promise<void>;
  onSaveStatus: (input: Omit<Status, 'id' | 'created_at'> & { id?: string }) => Promise<unknown>;
  onDeleteStatus: (id: string, resolution?: DeleteStatusResolution) => Promise<unknown>;
  onReorderStatuses: (orderedIds: string[]) => Promise<void>;
  onAddSubject: (name: string, color?: string, semesterId?: string | null) => Promise<unknown>;
  onRenameSubject: (id: string, name: string) => Promise<void>;
  onUpdateSubjectColor: (id: string, color: string) => Promise<void>;
  onUpdateSubjectSemester: (id: string, semesterId: string | null) => Promise<void>;
  onDeleteSubject: (id: string) => Promise<void>;
  onRequestDisableSubject: (subject: Subject) => void;
  onEnableSubject: (subject: Subject) => Promise<void>;
  onSaveSemester: (input: Omit<Semester, 'id' | 'created_at'> & { id?: string }) => Promise<Semester>;
  onDeleteSemester: (id: string) => Promise<void>;
  onSelectSemester: (semesterId: string | null) => void | Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
  onApplyStarterSubjects?: () => Promise<void>;
  onApplyStarterStatuses?: () => Promise<void>;
  onOpenInstallGuide?: () => void;
  onOpenFeedback?: () => void;
  isCloudAuthenticated?: boolean;
  hasPendingUpdate?: boolean;
}

export function ManageModal({
  open,
  initialTab,
  focusSubjectId = null,
  todayStr,
  subjects,
  statuses,
  statusSessionCounts,
  slotTypes,
  semesters,
  activeSemesterId,
  settings,
  onClose,
  onSaveSlotType,
  onDeleteSlotType,
  onSaveStatus,
  onDeleteStatus,
  onReorderStatuses,
  onAddSubject,
  onRenameSubject,
  onUpdateSubjectColor,
  onUpdateSubjectSemester,
  onDeleteSubject,
  onRequestDisableSubject,
  onEnableSubject,
  onSaveSemester,
  onDeleteSemester,
  onSelectSemester,
  onUpdateSettings,
  onApplyStarterSubjects,
  onApplyStarterStatuses,
  onOpenInstallGuide,
  onOpenFeedback,
  isCloudAuthenticated = false,
  hasPendingUpdate = false,
}: ManageModalProps) {
  const [tab, setTab] = useState<ManageTab>(initialTab);
  const { preference: themePreference, setThemePreference } = useTheme();
  const SystemThemeIcon = isMobilePlatform() ? Smartphone : Laptop;
  const pwaInstall = usePwaInstall();
  const [copiedVersion, setCopiedVersion] = useState(false);
  const copyVersionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [updateCheckStatus, setUpdateCheckStatus] = useState<
    'idle' | 'checking' | 'up_to_date' | 'update_ready' | 'offline' | 'unsupported' | 'error'
  >('idle');
  const [applyingUpdate, setApplyingUpdate] = useState(false);
  const waitingSwRef = useRef<SwWorkerLike | null>(null);
  const updateActivationCleanupRef = useRef<(() => void) | null>(null);

  // SlotType form state
  const [editingSlotId, setEditingSlotId] = useState<string | undefined>();
  const [slotName, setSlotName] = useState('');
  const [slotStart, setSlotStart] = useState('08:15');
  const [slotEnd, setSlotEnd] = useState('10:15');
  const [slotMode, setSlotMode] = useState<WeightingMode>('FIXED');
  const [slotError, setSlotError] = useState('');

  // Status form state
  const [editingStatusId, setEditingStatusId] = useState<string | undefined>();
  const [statusLabel, setStatusLabel] = useState('');
  const [statusCategory, setStatusCategory] = useState<StatusCategory>('ATTENDED');
  const [statusColor, setStatusColor] = useState(CATEGORY_DEFAULT_COLOR.ATTENDED);
  const [statusError, setStatusError] = useState('');
  const [draggedStatusId, setDraggedStatusId] = useState<string | null>(null);
  const [dragOverStatusId, setDragOverStatusId] = useState<string | null>(null);
  const [pendingDeleteStatus, setPendingDeleteStatus] = useState<{
    status: Status;
    sessionCount: number;
  } | null>(null);
  const [deleteStatusMode, setDeleteStatusMode] = useState<'reassign' | 'delete_sessions'>(
    'reassign'
  );
  const [reassignTargetId, setReassignTargetId] = useState<string>('');
  const [deleteStatusBusy, setDeleteStatusBusy] = useState(false);
  const [deleteStatusError, setDeleteStatusError] = useState<string | null>(null);
  const modalBodyRef = useRef<HTMLDivElement>(null);
  const statusRowRefs = useRef(new Map<string, HTMLDivElement>());
  const statusesRef = useRef(statuses);
  statusesRef.current = statuses;
  const statusDragCleanupRef = useRef<(() => void) | null>(null);

  // Subject form state
  const [newSubj, setNewSubj] = useState('');
  const [newSubjSemesterId, setNewSubjSemesterId] = useState<string>(activeSemesterId ?? '');
  const [subjFilterSemId, setSubjFilterSemId] = useState<string>(activeSemesterId ?? 'ALL');
  const [newSubjColor, setNewSubjColor] = useState<string>(() =>
    pickNextSubjectColor(subjects, '', statuses)
  );
  const [editingSubjId, setEditingSubjId] = useState<string | null>(null);
  const [editingSubjName, setEditingSubjName] = useState('');
  const [colorPickerSubjId, setColorPickerSubjId] = useState<string | null>(null);
  const [highlightedSubjId, setHighlightedSubjId] = useState<string | null>(null);
  const subjectRowRefs = useRef(new Map<string, HTMLDivElement>());
  const subjectsRef = useRef(subjects);
  subjectsRef.current = subjects;

  // Semester form state
  const defaultSemEnd = formatLocalDate(addDays(parseLocalDate(todayStr), 120));
  const [editingSemId, setEditingSemId] = useState<string | undefined>();
  const [semName, setSemName] = useState('');
  const [semStart, setSemStart] = useState(todayStr);
  const [semEnd, setSemEnd] = useState(defaultSemEnd);
  const [activateSemOnSave, setActivateSemOnSave] = useState(true);
  const [semError, setSemError] = useState('');

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setNewSubjSemesterId(activeSemesterId ?? '');
      const defaultFilter = activeSemesterId ?? 'ALL';
      if (focusSubjectId && defaultFilter !== 'ALL') {
        const visibleUnderFilter = filterSubjectsBySemester(
          subjectsRef.current,
          defaultFilter
        ).some((s) => s.id === focusSubjectId);
        setSubjFilterSemId(visibleUnderFilter ? defaultFilter : 'ALL');
      } else {
        setSubjFilterSemId(defaultFilter);
      }
      setHighlightedSubjId(focusSubjectId ?? null);
    } else {
      statusDragCleanupRef.current?.();
      setHighlightedSubjId(null);
      setDraggedStatusId(null);
      setDragOverStatusId(null);
      setPendingDeleteStatus(null);
      setDeleteStatusBusy(false);
      setDeleteStatusError(null);
      setCopiedVersion(false);
      setUpdateCheckStatus('idle');
      setApplyingUpdate(false);
      waitingSwRef.current = null;
      if (copyVersionTimerRef.current) {
        clearTimeout(copyVersionTimerRef.current);
        copyVersionTimerRef.current = null;
      }
    }
  }, [open, initialTab, activeSemesterId, focusSubjectId]);

  useEffect(() => {
    if (!open || !pendingDeleteStatus) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        if (!deleteStatusBusy) setPendingDeleteStatus(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, pendingDeleteStatus, deleteStatusBusy]);

  useEffect(
    () => () => {
      statusDragCleanupRef.current?.();
      updateActivationCleanupRef.current?.();
      if (copyVersionTimerRef.current) {
        clearTimeout(copyVersionTimerRef.current);
      }
    },
    []
  );

  useEffect(() => {
    if (!open || tab !== 'subjects' || !highlightedSubjId) return;
    const rafId = requestAnimationFrame(() => {
      subjectRowRefs.current.get(highlightedSubjId)?.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth',
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [open, tab, highlightedSubjId]);

  if (!open) return null;

  const resetSlotForm = () => {
    setEditingSlotId(undefined);
    setSlotName('');
    setSlotStart('08:15');
    setSlotEnd('10:15');
    setSlotMode('FIXED');
    setSlotError('');
  };

  const handleSaveSlot = async (e: React.FormEvent) => {
    e.preventDefault();
    setSlotError('');
    const dur = computeDurationHours(slotStart, slotEnd);
    if (dur <= 0) {
      setSlotError('End time must be after start time.');
      return;
    }
    const name = slotName.trim() || `${slotStart}–${slotEnd}`;
    await onSaveSlotType({
      id: editingSlotId,
      name,
      start_time: slotStart,
      end_time: slotEnd,
      weighting_mode: slotMode,
      default_duration_hours: dur,
    });
    resetSlotForm();
  };

  const resetStatusForm = () => {
    setEditingStatusId(undefined);
    setStatusLabel('');
    setStatusCategory('ATTENDED');
    setStatusColor(CATEGORY_DEFAULT_COLOR.ATTENDED);
    setStatusError('');
  };

  const editingTargetStatus = editingStatusId
    ? statuses.find((st) => st.id === editingStatusId)
    : undefined;
  const editingPendingStatus = editingTargetStatus
    ? isPendingStatus(editingTargetStatus)
    : false;

  const openDeleteStatusPrompt = (st: Status) => {
    if (isPendingStatus(st)) return;
    const sessionCount = statusSessionCounts?.get(st.id) ?? 0;
    if (sessionCount === 0) {
      void onDeleteStatus(st.id, { mode: 'reassign' }).then(() => {
        if (editingStatusId === st.id) resetStatusForm();
      });
      return;
    }
    const defaultPending = findPendingStatus(
      statuses.filter((item) => item.id !== st.id)
    );
    setDeleteStatusMode('reassign');
    setReassignTargetId(defaultPending?.id ?? '');
    setDeleteStatusError(null);
    setPendingDeleteStatus({ status: st, sessionCount });
  };

  const handleConfirmDeleteStatus = async () => {
    if (!pendingDeleteStatus || deleteStatusBusy) return;
    setDeleteStatusBusy(true);
    setDeleteStatusError(null);
    try {
      const resolution: DeleteStatusResolution =
        deleteStatusMode === 'delete_sessions'
          ? { mode: 'delete_sessions' }
          : { mode: 'reassign', targetStatusId: reassignTargetId || null };
      await onDeleteStatus(pendingDeleteStatus.status.id, resolution);
      if (editingStatusId === pendingDeleteStatus.status.id) {
        resetStatusForm();
      }
      setPendingDeleteStatus(null);
    } catch (err) {
      setDeleteStatusError(
        err instanceof Error ? err.message : 'Failed to delete status.'
      );
    } finally {
      setDeleteStatusBusy(false);
    }
  };

  const handleSaveStatusSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = statusLabel.trim();
    if (!clean) return;
    setStatusError('');
    const dup = findDuplicateStatusLabel(clean, statuses, editingStatusId);
    if (dup) {
      setStatusError(`A status named "${dup.label}" already exists.`);
      return;
    }
    try {
      await onSaveStatus({
        id: editingStatusId,
        label: clean,
        category: statusCategory,
        color: statusColor,
      });
      resetStatusForm();
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'Failed to save status.'
      );
    }
  };

  const resetSemForm = () => {
    setEditingSemId(undefined);
    setSemName('');
    setSemStart(todayStr);
    setSemEnd(defaultSemEnd);
    setActivateSemOnSave(true);
    setSemError('');
  };

  const handleSaveSemesterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSemError('');
    if (!semName.trim()) {
      setSemError('Please enter a semester name.');
      return;
    }
    if (!semStart || !semEnd || semEnd < semStart) {
      setSemError('End date must be on or after start date.');
      return;
    }
    const saved = await onSaveSemester({
      id: editingSemId,
      name: semName.trim(),
      start_date: semStart,
      end_date: semEnd,
    });
    if (activateSemOnSave) {
      await onSelectSemester(saved.id);
    }
    resetSemForm();
  };

  const overlappingSem =
    semStart && semEnd && semEnd >= semStart
      ? findOverlappingSemester(
          { id: editingSemId, start_date: semStart, end_date: semEnd },
          semesters
        )
      : undefined;

  const tabs: { id: ManageTab; label: string }[] = [
    { id: 'slots', label: 'Slot Types' },
    { id: 'statuses', label: 'Statuses' },
    { id: 'subjects', label: 'Subjects' },
    { id: 'semesters', label: 'Semesters' },
    { id: 'preferences', label: 'Timeline & Target' },
    { id: 'about', label: 'App & Support' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/30 dark:bg-black/60"
      onClick={onClose}
    >
      <div
        data-tour-subdialog="true"
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-[24px] sm:rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 overflow-hidden"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-gcal-border flex items-center justify-between">
          <h2 className="text-[18px] font-medium text-gcal-text">
            Manage Configuration
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="shrink-0 border-b border-gcal-border bg-gcal-shell/60 overflow-x-auto no-scrollbar">
          <div className="px-4 sm:px-5 pt-2 flex gap-1 min-w-max">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setTab(t.id);
                  if (t.id !== 'subjects') setHighlightedSubjId(null);
                }}
                className={`px-3 sm:px-3.5 py-2 text-[13px] font-medium border-b-2 transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-gcal-blue/40 rounded-t-lg ${
                  tab === t.id
                    ? 'border-gcal-blue text-gcal-blue'
                    : 'border-transparent text-gcal-textMuted hover:text-gcal-text'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div
          ref={modalBodyRef}
          className="flex-1 overflow-y-auto gcal-scroll p-4 sm:p-5 space-y-5"
        >
          {/* SLOT TYPES TAB */}
          {tab === 'slots' && (
            <>
              <form
                onSubmit={handleSaveSlot}
                className="p-3.5 sm:p-4 rounded-2xl bg-gcal-surfaceAlt/70 border border-gcal-borderLight space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-gcal-text">
                    {editingSlotId ? 'Edit slot preset' : 'Add reusable slot preset'}
                  </span>
                  {editingSlotId && (
                    <button
                      type="button"
                      onClick={resetSlotForm}
                      className="text-[12px] text-gcal-blue hover:underline"
                    >
                      Cancel edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    value={slotName}
                    onChange={(e) => setSlotName(e.target.value)}
                    placeholder="e.g. Lab 8:15–10:15"
                    className="col-span-2 h-9 px-3 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue min-w-0"
                  />
                  <div className="min-w-0">
                    <label className="sm:hidden block text-[10px] font-medium text-gcal-textMuted mb-1">
                      Start time
                    </label>
                    <input
                      type="time"
                      aria-label="Slot start time"
                      value={slotStart}
                      onChange={(e) => setSlotStart(e.target.value)}
                      className="w-full min-w-0 h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                    />
                  </div>
                  <div className="min-w-0">
                    <label className="sm:hidden block text-[10px] font-medium text-gcal-textMuted mb-1">
                      End time
                    </label>
                    <input
                      type="time"
                      aria-label="Slot end time"
                      value={slotEnd}
                      onChange={(e) => setSlotEnd(e.target.value)}
                      className="w-full min-w-0 h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5">
                  <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 text-[12px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-gcal-textMuted">Weighting rule:</span>
                      <span className="sm:hidden text-[11px] font-medium text-gcal-textSubtle tabular-nums">
                        Default: {computeDefaultPoints(slotMode, slotStart, slotEnd)} pt
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSlotMode('FIXED')}
                        className={`px-2.5 py-1.5 sm:py-1 rounded-full border text-[12px] whitespace-nowrap text-center ${
                          slotMode === 'FIXED'
                            ? 'bg-gcal-blueTint border-gcal-blue text-gcal-blue font-medium'
                            : 'bg-gcal-surface border-gcal-border text-gcal-textMuted'
                        }`}
                      >
                        Fixed = 1 pt (Lab)
                      </button>
                      <button
                        type="button"
                        onClick={() => setSlotMode('PER_HOUR')}
                        className={`px-2.5 py-1.5 sm:py-1 rounded-full border text-[12px] whitespace-nowrap text-center ${
                          slotMode === 'PER_HOUR'
                            ? 'bg-gcal-blueTint border-gcal-blue text-gcal-blue font-medium'
                            : 'bg-gcal-surface border-gcal-border text-gcal-textMuted'
                        }`}
                      >
                        Per hour (1 pt/hr)
                      </button>
                    </div>
                    <span className="hidden sm:inline text-[11px] text-gcal-textSubtle whitespace-nowrap">
                      Default: {computeDefaultPoints(slotMode, slotStart, slotEnd)} pt
                    </span>
                  </div>

                  <button
                    type="submit"
                    className="w-full sm:w-auto h-9 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center justify-center gap-1 shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    {editingSlotId ? 'Update slot' : 'Add slot'}
                  </button>
                </div>
                {slotError && <p className="text-[12px] text-red-600 dark:text-red-400">{slotError}</p>}
              </form>

              <div className="space-y-2">
                {slotTypes.length === 0 ? (
                  <p className="text-[13px] text-gcal-textSubtle text-center py-6">
                    No slot presets yet. Slots appear as faint guides along the timeline and
                    auto-fill default points when clicked.
                  </p>
                ) : (
                  slotTypes.map((sl) => (
                    <div
                      key={sl.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-gcal-borderLight bg-gcal-surface"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="text-[14px] font-medium text-gcal-text truncate">
                          {sl.name}
                        </div>
                        <div className="text-[12px] text-gcal-textMuted tabular-nums">
                          {sl.start_time} – {sl.end_time} ·{' '}
                          {sl.weighting_mode === 'FIXED'
                            ? 'Fixed 1 pt'
                            : `Per hour (${computeDefaultPoints(
                                sl.weighting_mode,
                                sl.start_time,
                                sl.end_time
                              )} pts)`}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSlotId(sl.id);
                            setSlotName(sl.name);
                            setSlotStart(sl.start_time);
                            setSlotEnd(sl.end_time);
                            setSlotMode(sl.weighting_mode);
                          }}
                          className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
                          aria-label={`Edit ${sl.name}`}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteSlotType(sl.id)}
                          className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                          aria-label={`Delete ${sl.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}

          {/* STATUSES TAB */}
          {tab === 'statuses' && (
            <>
              <form
                onSubmit={handleSaveStatusSubmit}
                className="p-4 rounded-2xl bg-gcal-surfaceAlt/70 border border-gcal-borderLight space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-gcal-text">
                    {editingStatusId ? 'Edit status label' : 'Create custom status label'}
                  </span>
                  {editingStatusId && (
                    <button
                      type="button"
                      onClick={resetStatusForm}
                      className="text-[12px] text-gcal-blue hover:underline"
                    >
                      Cancel edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <input
                    type="text"
                    value={statusLabel}
                    disabled={editingPendingStatus}
                    onChange={(e) => {
                      setStatusLabel(e.target.value);
                      if (statusError) setStatusError('');
                    }}
                    placeholder="Label (e.g. Present, Absent, Off)"
                    className="h-9 px-3 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue disabled:opacity-65 disabled:cursor-not-allowed"
                  />
                  <select
                    value={statusCategory}
                    disabled={editingPendingStatus}
                    onChange={(e) => {
                      const cat = e.target.value as StatusCategory;
                      setStatusCategory(cat);
                      if (!editingStatusId) setStatusColor(CATEGORY_DEFAULT_COLOR[cat]);
                    }}
                    className="h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue disabled:opacity-65 disabled:cursor-not-allowed"
                  >
                    {STATUS_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_META[cat].label}
                      </option>
                    ))}
                  </select>
                </div>

                {editingPendingStatus && (
                  <p className="text-[11px] text-gcal-textSubtle">
                    Pending is the built-in default status — only its color can be changed.
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <ColorSwatchPicker
                    swatches={STATUS_SWATCHES}
                    value={statusColor}
                    onChange={setStatusColor}
                  />

                  <button
                    type="submit"
                    className="h-9 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center gap-1"
                  >
                    <Plus className="w-4 h-4" />
                    {editingStatusId ? 'Update status' : 'Add status'}
                  </button>
                </div>

                {statusError && (
                  <p className="text-[12px] text-red-600 dark:text-red-400 font-medium">
                    {statusError}
                  </p>
                )}
              </form>

              <div className="space-y-2">
                {statuses.length > 1 && (
                  <p className="text-[11px] text-gcal-textSubtle px-0.5">
                    Drag the 6-dot handle to reorder — this controls the order in the sidebar and session popover.
                  </p>
                )}
                {statuses.length === 0 ? (
                  <div className="text-center py-6 space-y-2.5">
                    <p className="text-[13px] text-gcal-textSubtle">
                      No statuses defined yet. Add your own free-form status labels above.
                    </p>
                    {onApplyStarterStatuses && (
                      <button
                        type="button"
                        onClick={() => void onApplyStarterStatuses()}
                        className="h-8 px-3.5 rounded-full bg-gcal-blueTint/65 hover:bg-gcal-blueTint text-gcal-blue text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add starter (Present, Absent, Off)</span>
                      </button>
                    )}
                  </div>
                ) : (
                  statuses.map((st, idx) => {
                    const isDragging = draggedStatusId === st.id;
                    const draggedIdx = draggedStatusId
                      ? statuses.findIndex((s) => s.id === draggedStatusId)
                      : -1;
                    const isDragTarget =
                      dragOverStatusId === st.id &&
                      draggedStatusId !== null &&
                      draggedStatusId !== st.id;
                    const moveStatus = (fromIndex: number, toIndex: number) => {
                      const nextIds = reorderStatusIds(statusesRef.current, fromIndex, toIndex);
                      if (nextIds) {
                        void onReorderStatuses(nextIds);
                      }
                    };

                    const findTargetStatusId = (clientY: number): string => {
                      const list = statusesRef.current;
                      let closestId = st.id;
                      let closestDist = Infinity;
                      for (const item of list) {
                        const rowEl = statusRowRefs.current.get(item.id);
                        if (!rowEl) continue;
                        const rect = rowEl.getBoundingClientRect();
                        if (clientY >= rect.top && clientY <= rect.bottom) {
                          return item.id;
                        }
                        const midY = rect.top + rect.height / 2;
                        const dist = Math.abs(clientY - midY);
                        if (dist < closestDist) {
                          closestDist = dist;
                          closestId = item.id;
                        }
                      }
                      return closestId;
                    };

                    const handleStartStatusDrag = (
                      e: React.PointerEvent<HTMLButtonElement>
                    ) => {
                      if (statuses.length <= 1) return;
                      if (e.pointerType === 'mouse' && e.button !== 0) return;
                      if (e.isPrimary === false) return;
                      e.preventDefault();
                      statusDragCleanupRef.current?.();

                      const pointerId = e.pointerId;
                      let latestClientX = e.clientX;
                      let latestClientY = e.clientY;
                      let currentOverId = st.id;
                      let rafId: number | null = null;
                      let cleaned = false;

                      try {
                        e.currentTarget.setPointerCapture(pointerId);
                      } catch {
                        // ignore if unsupported in environment
                      }

                      setDraggedStatusId(st.id);
                      setDragOverStatusId(st.id);
                      document.body.style.cursor = 'grabbing';

                      const stopAutoScroll = () => {
                        if (rafId !== null) {
                          window.cancelAnimationFrame(rafId);
                          rafId = null;
                        }
                      };

                      const cleanup = () => {
                        if (cleaned) return;
                        cleaned = true;
                        stopAutoScroll();
                        window.removeEventListener('pointermove', onPointerMove);
                        window.removeEventListener('pointerup', onPointerUp);
                        window.removeEventListener('pointercancel', onPointerCancel);
                        window.removeEventListener('keydown', onKeyDown);
                        document.body.style.cursor = '';
                        if (statusDragCleanupRef.current === cleanup) {
                          statusDragCleanupRef.current = null;
                        }
                      };

                      const stepAutoScroll = () => {
                        rafId = null;
                        if (cleaned) return;
                        const scroller = modalBodyRef.current;
                        if (!scroller) return;
                        const { dy } = computeEdgeAutoScrollDelta({
                          clientX: latestClientX,
                          clientY: latestClientY,
                          containerRect: scroller.getBoundingClientRect(),
                        });
                        if (dy === 0) return;
                        const prevTop = scroller.scrollTop;
                        scroller.scrollTop += dy;
                        if (scroller.scrollTop !== prevTop) {
                          const nextOver = findTargetStatusId(latestClientY);
                          if (nextOver !== currentOverId) {
                            currentOverId = nextOver;
                            setDragOverStatusId(nextOver);
                          }
                          rafId = window.requestAnimationFrame(stepAutoScroll);
                        }
                      };

                      const onPointerMove = (ev: PointerEvent) => {
                        if (ev.pointerId !== pointerId) return;
                        latestClientX = ev.clientX;
                        latestClientY = ev.clientY;
                        const nextOver = findTargetStatusId(ev.clientY);
                        if (nextOver !== currentOverId) {
                          currentOverId = nextOver;
                          setDragOverStatusId(nextOver);
                        }
                        if (rafId === null && modalBodyRef.current) {
                          const { dy } = computeEdgeAutoScrollDelta({
                            clientX: ev.clientX,
                            clientY: ev.clientY,
                            containerRect: modalBodyRef.current.getBoundingClientRect(),
                          });
                          if (dy !== 0) {
                            rafId = window.requestAnimationFrame(stepAutoScroll);
                          }
                        }
                      };

                      const onPointerUp = (ev: PointerEvent) => {
                        if (ev.pointerId !== pointerId) return;
                        const targetId = findTargetStatusId(ev.clientY);
                        cleanup();
                        const list = statusesRef.current;
                        const fromIdx = list.findIndex((s) => s.id === st.id);
                        const toIdx = list.findIndex((s) => s.id === targetId);
                        setDraggedStatusId(null);
                        setDragOverStatusId(null);
                        if (fromIdx !== -1 && toIdx !== -1 && fromIdx !== toIdx) {
                          moveStatus(fromIdx, toIdx);
                        }
                      };

                      const onPointerCancel = (ev: PointerEvent) => {
                        if (ev.pointerId !== pointerId) return;
                        cleanup();
                        setDraggedStatusId(null);
                        setDragOverStatusId(null);
                      };

                      const onKeyDown = (ev: KeyboardEvent) => {
                        if (ev.key === 'Escape') {
                          cleanup();
                          setDraggedStatusId(null);
                          setDragOverStatusId(null);
                        }
                      };

                      statusDragCleanupRef.current = cleanup;
                      window.addEventListener('pointermove', onPointerMove);
                      window.addEventListener('pointerup', onPointerUp);
                      window.addEventListener('pointercancel', onPointerCancel);
                      window.addEventListener('keydown', onKeyDown);
                    };

                    return (
                      <div
                        key={st.id}
                        ref={(el) => {
                          if (el) {
                            statusRowRefs.current.set(st.id, el);
                          } else {
                            statusRowRefs.current.delete(st.id);
                          }
                        }}
                        className={`flex items-center justify-between gap-2.5 sm:gap-3 px-3 sm:px-4 py-2.5 rounded-xl border transition-all select-none ${
                          isDragTarget
                            ? draggedIdx !== -1 && idx < draggedIdx
                              ? 'border-t-2 border-t-gcal-blue border-gcal-blue/60 ring-2 ring-gcal-blue/30 bg-gcal-blueTint/15'
                              : 'border-b-2 border-b-gcal-blue border-gcal-blue/60 ring-2 ring-gcal-blue/30 bg-gcal-blueTint/15'
                            : 'border-gcal-borderLight bg-gcal-surface'
                        } ${isDragging ? 'opacity-50 scale-[0.99]' : ''}`}
                      >
                        <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
                          {statuses.length > 1 && (
                            <button
                              type="button"
                              onPointerDown={handleStartStatusDrag}
                              onKeyDown={(e) => {
                                if (e.key === 'ArrowUp' && idx > 0) {
                                  e.preventDefault();
                                  moveStatus(idx, idx - 1);
                                } else if (
                                  e.key === 'ArrowDown' &&
                                  idx < statuses.length - 1
                                ) {
                                  e.preventDefault();
                                  moveStatus(idx, idx + 1);
                                }
                              }}
                              title="Drag to reorder (or use Arrow Up/Down keys)"
                              aria-label={`Reorder ${st.label}`}
                              className="w-7 h-8 -ml-1 rounded-lg flex items-center justify-center text-gcal-textSubtle hover:text-gcal-text hover:bg-gcal-hover shrink-0 touch-none cursor-grab active:cursor-grabbing"
                            >
                              <GripVertical className="w-4 h-4" aria-hidden="true" />
                            </button>
                          )}
                          <span
                            className="px-2.5 py-1 rounded-md text-[12px] font-semibold shrink-0"
                            style={{
                              backgroundColor: st.color,
                              color: getReadableTextColor(st.color),
                            }}
                          >
                            {st.label}
                          </span>
                          <div className="min-w-0">
                            <div className="text-[13px] font-medium text-gcal-text truncate">
                              {CATEGORY_META[st.category].label}
                            </div>
                            <div className="text-[11px] text-gcal-textSubtle line-clamp-2">
                              {CATEGORY_META[st.category].shortDesc}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingStatusId(st.id);
                              setStatusLabel(st.label);
                              setStatusCategory(st.category);
                              setStatusColor(st.color);
                              setStatusError('');
                            }}
                            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
                            aria-label={`Edit ${st.label}`}
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          {isPendingStatus(st) ? (
                            <span
                              title="Default Pending status cannot be deleted"
                              className="h-7 px-2 rounded-full border border-gcal-borderLight bg-gcal-shell text-[10px] font-medium text-gcal-textSubtle inline-flex items-center gap-1 select-none"
                            >
                              <Lock className="w-3 h-3" />
                              <span>Default</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => openDeleteStatusPrompt(st)}
                              className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                              aria-label={`Delete ${st.label}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* SUBJECTS TAB */}
          {tab === 'subjects' && (
            <>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newSubj.trim()) return;
                  const targetSem = newSubjSemesterId || null;
                  await onAddSubject(newSubj.trim(), newSubjColor, targetSem);
                  setNewSubj('');
                  setNewSubjColor(
                    pickNextSubjectColor(
                      filterSubjectsBySemester(subjects, targetSem),
                      '',
                      statuses
                    )
                  );
                }}
                className="p-4 rounded-2xl bg-gcal-surfaceAlt/70 border border-gcal-borderLight space-y-2.5"
              >
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newSubj}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewSubj(val);
                      setNewSubjColor(
                        pickNextSubjectColor(
                          filterSubjectsBySemester(subjects, newSubjSemesterId || null),
                          val,
                          statuses
                        )
                      );
                    }}
                    placeholder="New subject name (e.g. DBMS, DBMS Lab)"
                    className="flex-1 min-w-[180px] h-10 px-3 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                  />
                  {semesters.length > 0 && (
                    <select
                      aria-label="Semester for new subject"
                      value={newSubjSemesterId}
                      onChange={(e) => {
                        const semVal = e.target.value;
                        setNewSubjSemesterId(semVal);
                        setNewSubjColor(
                          pickNextSubjectColor(
                            filterSubjectsBySemester(subjects, semVal || null),
                            newSubj,
                            statuses
                          )
                        );
                      }}
                      className="h-10 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                    >
                      <option value="">All semesters</option>
                      {semesters.map((sem) => (
                        <option key={sem.id} value={sem.id}>
                          {sem.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <button
                    type="submit"
                    className="h-10 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center gap-1"
                  >
                    <Plus className="w-4 h-4" /> Add subject
                  </button>
                </div>
                <ColorSwatchPicker
                  swatches={SUBJECT_SWATCHES}
                  value={newSubjColor}
                  onChange={setNewSubjColor}
                  size="sm"
                />
              </form>

              {semesters.length > 0 && subjects.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-medium text-gcal-textSubtle mr-1">
                    Filter:
                  </span>
                  <button
                    type="button"
                    onClick={() => setSubjFilterSemId('ALL')}
                    className={`h-7 px-2.5 rounded-full text-[11px] font-medium border ${
                      subjFilterSemId === 'ALL'
                        ? 'bg-gcal-selectedBg border-gcal-border text-gcal-selectedText'
                        : 'bg-gcal-surface border-gcal-border text-gcal-textMuted hover:bg-gcal-hover'
                    }`}
                  >
                    All ({subjects.length})
                  </button>
                  {semesters.map((sem) => (
                    <button
                      key={sem.id}
                      type="button"
                      onClick={() => setSubjFilterSemId(sem.id)}
                      className={`h-7 px-2.5 rounded-full text-[11px] font-medium border ${
                        subjFilterSemId === sem.id
                          ? 'bg-gcal-selectedBg border-gcal-border text-gcal-selectedText'
                          : 'bg-gcal-surface border-gcal-border text-gcal-textMuted hover:bg-gcal-hover'
                      }`}
                    >
                      {sem.name}
                    </button>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                {(() => {
                  const displayedSubjects =
                    subjFilterSemId === 'ALL'
                      ? subjects
                      : filterSubjectsBySemester(subjects, subjFilterSemId);
                  if (displayedSubjects.length === 0) {
                    return (
                      <div className="text-center py-6 space-y-2.5">
                        <p className="text-[13px] text-gcal-textSubtle">
                          {subjects.length === 0
                            ? 'No subjects created yet.'
                            : 'No subjects in this semester filter yet.'}
                        </p>
                        {subjects.length === 0 && onApplyStarterSubjects && (
                          <button
                            type="button"
                            onClick={() => void onApplyStarterSubjects()}
                            className="h-8 px-3.5 rounded-full bg-gcal-blueTint/65 hover:bg-gcal-blueTint text-gcal-blue text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add starter (DBMS, ML, IOT)</span>
                          </button>
                        )}
                      </div>
                    );
                  }
                  return displayedSubjects.map((subj) => {
                    const subjColor = subj.color || DEFAULT_SUBJECT_COLOR;
                    const showPalette = colorPickerSubjId === subj.id;
                    return (
                      <div
                        key={subj.id}
                        ref={(el) => {
                          if (el) {
                            subjectRowRefs.current.set(subj.id, el);
                          } else {
                            subjectRowRefs.current.delete(subj.id);
                          }
                        }}
                        className={`px-3.5 sm:px-4 py-2.5 rounded-xl border space-y-2 transition-colors ${
                          highlightedSubjId === subj.id
                            ? 'border-gcal-blue ring-2 ring-gcal-blue/30 bg-gcal-blueTint/15'
                            : 'border-gcal-borderLight bg-gcal-surface'
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={() =>
                                setColorPickerSubjId((cur) =>
                                  cur === subj.id ? null : subj.id
                                )
                              }
                              title="Change subject color"
                              aria-label={`Change color for ${subj.name}`}
                              className="w-4 h-4 rounded-full shrink-0 ring-1 ring-black/10 dark:ring-white/20 hover:scale-110 transition-transform"
                              style={{ backgroundColor: subjColor }}
                            />
                            <div className="min-w-0 flex-1">
                              {editingSubjId === subj.id ? (
                                <form
                                  onSubmit={async (e) => {
                                    e.preventDefault();
                                    if (editingSubjName.trim()) {
                                      await onRenameSubject(subj.id, editingSubjName);
                                    }
                                    setEditingSubjId(null);
                                  }}
                                  className="flex gap-2"
                                >
                                  <input
                                    type="text"
                                    autoFocus
                                    value={editingSubjName}
                                    onChange={(e) => setEditingSubjName(e.target.value)}
                                    className="h-8 px-2.5 rounded-lg border border-gcal-blue bg-gcal-surface text-gcal-text text-[13px] flex-1 min-w-0"
                                  />
                                  <button
                                    type="submit"
                                    className="h-8 px-3 rounded-lg bg-gcal-blue text-gcal-onBlue text-[12px] shrink-0"
                                  >
                                    Save
                                  </button>
                                </form>
                              ) : (
                                <>
                                  <div className="text-[14px] font-medium text-gcal-text truncate">
                                    {subj.name}
                                  </div>
                                  <div className="text-[11px] text-gcal-textSubtle">
                                    {subj.disabled_mode === 'none'
                                      ? 'Active'
                                      : subj.disabled_mode === 'all'
                                        ? 'Disabled (all history excluded)'
                                        : `Disabled from ${subj.disabled_from} forward`}
                                  </div>
                                </>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap shrink-0">
                            {semesters.length > 0 && (
                              <select
                                aria-label={`Semester for ${subj.name}`}
                                value={subj.semester_id ?? ''}
                                onChange={(e) =>
                                  void onUpdateSubjectSemester(
                                    subj.id,
                                    e.target.value || null
                                  )
                                }
                                title="Assign subject to a semester or keep shared across all semesters"
                                className="h-8 max-w-[130px] px-2 rounded-full border border-gcal-border bg-gcal-shell text-[11px] text-gcal-text focus:outline-none focus:border-gcal-blue"
                              >
                                <option value="">All sems</option>
                                {semesters.map((sem) => (
                                  <option key={sem.id} value={sem.id}>
                                    {sem.name}
                                  </option>
                                ))}
                              </select>
                            )}
                            {subj.disabled_mode === 'none' ? (
                              <button
                                type="button"
                                onClick={() => onRequestDisableSubject(subj)}
                                className="h-8 px-3 rounded-full border border-gcal-border text-[12px] text-gcal-textMuted hover:bg-gcal-surfaceAlt"
                              >
                                Disable
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => void onEnableSubject(subj)}
                                className="h-8 px-3 rounded-full bg-gcal-blueTint text-gcal-blue text-[12px] font-medium"
                              >
                                Re-enable
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSubjId(subj.id);
                                setEditingSubjName(subj.name);
                              }}
                              className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
                              aria-label={`Rename ${subj.name}`}
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onDeleteSubject(subj.id)}
                              title="Delete subject and all its sessions"
                              className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                              aria-label={`Delete ${subj.name}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>

                        {showPalette && (
                          <div className="pt-1 border-t border-gcal-borderLight">
                            <ColorSwatchPicker
                              swatches={SUBJECT_SWATCHES}
                              value={subjColor}
                              size="sm"
                              onChange={(hex) => {
                                void onUpdateSubjectColor(subj.id, hex);
                                setColorPickerSubjId(null);
                              }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  });
                })()}
              </div>
            </>
          )}

          {/* SEMESTERS TAB */}
          {tab === 'semesters' && (
            <>
              <form
                onSubmit={handleSaveSemesterSubmit}
                className="p-4 rounded-2xl bg-gcal-surfaceAlt/70 border border-gcal-borderLight space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium text-gcal-text">
                    {editingSemId ? 'Edit semester' : 'Add semester date window'}
                  </span>
                  {editingSemId && (
                    <button
                      type="button"
                      onClick={resetSemForm}
                      className="text-[12px] text-gcal-blue hover:underline"
                    >
                      Cancel edit
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="col-span-2">
                    <label className="block text-[11px] font-medium text-gcal-textMuted mb-1">
                      Semester name
                    </label>
                    <input
                      type="text"
                      autoFocus={tab === 'semesters'}
                      value={semName}
                      onChange={(e) => setSemName(e.target.value)}
                      placeholder="e.g. Sem 8, Spring 2027"
                      className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-gcal-textMuted mb-1">
                      Start date
                    </label>
                    <input
                      type="date"
                      value={semStart}
                      onChange={(e) => setSemStart(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-gcal-textMuted mb-1">
                      End date
                    </label>
                    <input
                      type="date"
                      value={semEnd}
                      onChange={(e) => setSemEnd(e.target.value)}
                      className="w-full h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 text-[12px] text-gcal-textMuted cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activateSemOnSave}
                      onChange={(e) => setActivateSemOnSave(e.target.checked)}
                      className="accent-gcal-blue rounded"
                    />
                    <span>Switch active view to this semester after saving</span>
                  </label>

                  <button
                    type="submit"
                    className="h-9 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center gap-1"
                  >
                    <Plus className="w-4 h-4" />
                    {editingSemId ? 'Update semester' : 'Add semester'}
                  </button>
                </div>

                {overlappingSem && (
                  <p className="text-[12px] text-[#9a5200] dark:text-[#fdd663] bg-[#fef7e0] dark:bg-[#352b14] border border-[#fde293] dark:border-[#59461d] rounded-xl px-3 py-1.5">
                    Note: overlaps with &ldquo;{overlappingSem.name}&rdquo; (
                    {formatShortDateLabel(overlappingSem.start_date)} –{' '}
                    {formatShortDateLabel(overlappingSem.end_date)}).
                  </p>
                )}
                {semError && <p className="text-[12px] text-red-600 dark:text-red-400">{semError}</p>}
              </form>

              <div className="space-y-2">
                {semesters.length === 0 ? (
                  <p className="text-[13px] text-gcal-textSubtle text-center py-6">
                    No semesters configured yet. Add a semester with its start and end date to
                    filter Overall &amp; Subject percentages by term.
                  </p>
                ) : (
                  semesters.map((sem) => {
                    const isActive = activeSemesterId === sem.id;
                    const progress = getSemesterProgress(sem, todayStr);
                    return (
                      <div
                        key={sem.id}
                        className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 px-4 py-2.5 rounded-xl border ${
                          isActive
                            ? 'border-gcal-blue bg-gcal-blueTint/20'
                            : 'border-gcal-borderLight bg-gcal-surface'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Calendar className="w-3.5 h-3.5 text-gcal-blue shrink-0" />
                            <span className="text-[14px] font-medium text-gcal-text truncate">
                              {sem.name}
                            </span>
                            {progress.status === 'active' && (
                              <span className="px-2 py-0.5 rounded-full bg-gcal-greenBg text-gcal-green text-[10px] font-semibold">
                                Current · Day {progress.elapsedDays}/{progress.totalDays}
                              </span>
                            )}
                            {progress.status === 'upcoming' && (
                              <span className="px-2 py-0.5 rounded-full bg-gcal-surfaceAlt text-gcal-textMuted text-[10px] font-medium">
                                Upcoming
                              </span>
                            )}
                            {progress.status === 'completed' && (
                              <span className="px-2 py-0.5 rounded-full bg-gcal-surfaceAlt text-gcal-textSubtle text-[10px] font-medium">
                                Completed
                              </span>
                            )}
                          </div>
                          <div className="text-[12px] text-gcal-textMuted tabular-nums mt-0.5">
                            {sem.start_date} → {sem.end_date} ({progress.totalDays} days)
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              void onSelectSemester(isActive ? null : sem.id)
                            }
                            className={`h-8 px-3 rounded-full text-[12px] font-medium inline-flex items-center gap-1 transition-colors ${
                              isActive
                                ? 'bg-gcal-blue text-gcal-onBlue'
                                : 'border border-gcal-border text-gcal-textMuted hover:bg-gcal-surfaceAlt'
                            }`}
                          >
                            {isActive && <Check className="w-3 h-3" />}
                            {isActive ? 'Active' : 'Select'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSemId(sem.id);
                              setSemName(sem.name);
                              setSemStart(sem.start_date);
                              setSemEnd(sem.end_date);
                              setActivateSemOnSave(activeSemesterId === sem.id);
                              setSemError('');
                            }}
                            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
                            aria-label={`Edit ${sem.name}`}
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void onDeleteSemester(sem.id)}
                            title="Delete semester (keeps all logged sessions)"
                            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                            aria-label={`Delete ${sem.name}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}

          {/* PREFERENCES TAB */}
          {tab === 'preferences' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div>
                  <div className="text-[13px] font-medium text-gcal-text">Appearance</div>
                  <div className="text-[11px] text-gcal-textSubtle">
                    Choose System, Light, or Dark appearance
                  </div>
                </div>
                <div
                  role="radiogroup"
                  aria-label="Theme preference"
                  className="inline-flex items-center rounded-xl border border-gcal-border bg-gcal-surface p-0.5 gap-0.5 self-start sm:self-auto"
                >
                  {(
                    [
                      { id: 'system', label: 'System', Icon: SystemThemeIcon },
                      { id: 'light', label: 'Light', Icon: Sun },
                      { id: 'dark', label: 'Dark', Icon: Moon },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const selected = themePreference === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => setThemePreference(id as ThemePreference)}
                        className={`h-8 px-3 rounded-[10px] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                          selected
                            ? 'bg-gcal-selectedBg text-gcal-selectedText'
                            : 'text-gcal-textMuted hover:bg-gcal-hover'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50">
                  <label className="block text-[12px] font-medium text-gcal-textMuted mb-1.5">
                    Timeline start hour
                  </label>
                  <select
                    value={settings.timeline_start_hour}
                    onChange={(e) =>
                      void onUpdateSettings({
                        timeline_start_hour: Number(e.target.value),
                      })
                    }
                    className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                  >
                    {Array.from({ length: 14 }, (_, i) => i).map((h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>
                </div>

                <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50">
                  <label className="block text-[12px] font-medium text-gcal-textMuted mb-1.5">
                    Timeline end hour
                  </label>
                  <select
                    value={settings.timeline_end_hour}
                    onChange={(e) =>
                      void onUpdateSettings({
                        timeline_end_hour: Number(e.target.value),
                      })
                    }
                    className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                  >
                    {Array.from({ length: 13 }, (_, i) => i + 12).map((h) => (
                      <option key={h} value={h}>
                        {String(h).padStart(2, '0')}:00
                      </option>
                    ))}
                  </select>
                </div>

                <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50">
                  <label className="block text-[12px] font-medium text-gcal-textMuted mb-1.5">
                    Target attendance %
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={settings.target_percentage}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isNaN(val) && val >= 1 && val <= 100) {
                        void onUpdateSettings({ target_percentage: val });
                      }
                    }}
                    className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                  />
                </div>

                <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50">
                  <label className="block text-[12px] font-medium text-gcal-textMuted mb-1.5">
                    Week starts on
                  </label>
                  <select
                    value={settings.week_starts_on}
                    onChange={(e) =>
                      void onUpdateSettings({
                        week_starts_on: Number(e.target.value) as 0 | 1,
                      })
                    }
                    className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                  >
                    <option value={0}>Sunday (Google Calendar default)</option>
                    <option value={1}>Monday</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {/* APP & SUPPORT TAB */}
          {tab === 'about' && (() => {
            const isStandalone =
              pwaInstall.isStandalone || pwaInstall.installedInSession;
            const envContext = {
              isStandalone,
              isMobile: isMobilePlatform(pwaInstall.platform),
            };
            const versionDetailLine = formatVersionDetailLine(
              APP_VERSION_INFO,
              envContext
            );
            const canCheckUpdates =
              import.meta.env.PROD &&
              typeof navigator !== 'undefined' &&
              'serviceWorker' in navigator;
            const showUpdateReady =
              hasPendingUpdate || updateCheckStatus === 'update_ready';
            const updateStatusNote = showUpdateReady
              ? 'A new version is ready to load.'
              : updateCheckStatus === 'up_to_date'
                ? "You're running the latest version."
                : updateCheckStatus === 'offline'
                  ? 'Offline — connect to the internet to check for updates.'
                  : updateCheckStatus === 'error'
                    ? 'Could not check for updates right now.'
                    : null;

            const handleCopyVersion = async () => {
              const text = formatVersionClipboardText(APP_VERSION_INFO, envContext);
              try {
                await navigator.clipboard.writeText(text);
                setCopiedVersion(true);
                if (copyVersionTimerRef.current) {
                  clearTimeout(copyVersionTimerRef.current);
                }
                copyVersionTimerRef.current = setTimeout(() => {
                  setCopiedVersion(false);
                  copyVersionTimerRef.current = null;
                }, 1800);
              } catch {
                // Ignore clipboard errors in restricted environments.
              }
            };

            const handleCheckUpdates = async () => {
              if (updateCheckStatus === 'checking') return;
              setUpdateCheckStatus('checking');
              const result = await checkForSwUpdateNow();
              if (result.status === 'update_ready') {
                waitingSwRef.current = result.worker;
                setUpdateCheckStatus('update_ready');
              } else {
                setUpdateCheckStatus(result.status);
              }
            };

            const handleApplyUpdate = async () => {
              if (applyingUpdate) return;
              setApplyingUpdate(true);
              let worker = waitingSwRef.current;
              if (!worker && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
                try {
                  const reg = await navigator.serviceWorker.getRegistration('/');
                  worker = (reg?.waiting as unknown as SwWorkerLike | null) ?? null;
                } catch {
                  worker = null;
                }
              }
              updateActivationCleanupRef.current?.();
              updateActivationCleanupRef.current = activateWaitingSwUpdate(worker);
            };

            return (
              <div className="space-y-4">
                <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <span className="w-9 h-9 rounded-xl bg-gcal-surface border border-gcal-borderLight p-1.5 flex items-center justify-center shrink-0">
                      <img src="/icon.svg" alt="" className="w-full h-full" />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[13px] font-medium text-gcal-text">
                          Dayroll
                        </span>
                        <span className="px-2 py-0.5 rounded-full bg-gcal-blueTint/65 text-gcal-blue font-mono text-[11px] font-medium tabular-nums">
                          {APP_VERSION_INFO.shortLabel}
                        </span>
                      </div>
                      <div className="text-[11px] text-gcal-textSubtle mt-0.5 break-words">
                        {versionDetailLine}
                      </div>
                      {updateStatusNote && (
                        <div className="text-[11px] text-gcal-blue mt-1 font-medium">
                          {updateStatusNote}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {showUpdateReady ? (
                      <button
                        type="button"
                        disabled={applyingUpdate}
                        onClick={() => void handleApplyUpdate()}
                        className="h-8 px-3.5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-65"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${applyingUpdate ? 'animate-spin' : ''}`}
                        />
                        <span>{applyingUpdate ? 'Updating…' : 'Update now'}</span>
                      </button>
                    ) : canCheckUpdates ? (
                      <button
                        type="button"
                        disabled={updateCheckStatus === 'checking'}
                        onClick={() => void handleCheckUpdates()}
                        className="h-8 px-3 rounded-xl border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-text inline-flex items-center gap-1.5 transition-colors disabled:opacity-65"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 text-gcal-blue ${
                            updateCheckStatus === 'checking' ? 'animate-spin' : ''
                          }`}
                        />
                        <span>
                          {updateCheckStatus === 'checking'
                            ? 'Checking…'
                            : 'Check updates'}
                        </span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => void handleCopyVersion()}
                      aria-label="Copy app version details"
                      className="h-8 px-3 rounded-xl border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-text inline-flex items-center gap-1.5 transition-colors"
                    >
                      {copiedVersion ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-gcal-green" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5 text-gcal-textMuted" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Smartphone className="w-4 h-4 text-gcal-blue mt-0.5 shrink-0" />
                  <div>
                    <div className="text-[13px] font-medium text-gcal-text">
                      App installation
                    </div>
                    <div className="text-[11px] text-gcal-textSubtle">
                      {pwaInstall.isStandalone || pwaInstall.installedInSession
                        ? 'Dayroll is installed as an app on this device for quick offline access.'
                        : pwaInstall.canManualInstall
                          ? 'Install Dayroll on your home screen or desktop for offline access & full-screen view.'
                          : 'Open in Chrome, Edge, or Safari (iOS/macOS) to install Dayroll as a standalone app.'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {pwaInstall.isStandalone || pwaInstall.installedInSession ? (
                    <span className="h-8 px-3 rounded-full bg-gcal-greenBg text-gcal-green text-[12px] font-medium inline-flex items-center gap-1.5">
                      <Check className="w-3.5 h-3.5" />
                      Installed
                    </span>
                  ) : pwaInstall.hasNativePrompt ? (
                    <button
                      type="button"
                      disabled={pwaInstall.prompting}
                      onClick={() => {
                        void pwaInstall.triggerNativeInstallPrompt().then((outcome) => {
                          if (outcome === 'unavailable' && onOpenInstallGuide) {
                            onClose();
                            onOpenInstallGuide();
                          }
                        });
                      }}
                      className="h-8 px-3.5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-65"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{pwaInstall.prompting ? 'Installing…' : 'Install app'}</span>
                    </button>
                  ) : pwaInstall.canManualInstall && onOpenInstallGuide ? (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenInstallGuide();
                      }}
                      className="h-8 px-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-text inline-flex items-center gap-1.5 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-gcal-blue" />
                      <span>How to install</span>
                    </button>
                  ) : null}
                </div>
              </div>

              {onOpenFeedback && (
                <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <MessageSquare className="w-4 h-4 text-gcal-blue mt-0.5 shrink-0" />
                    <div>
                      <div className="text-[13px] font-medium text-gcal-text">
                        Feedback &amp; Bug Reports
                      </div>
                      <div className="text-[11px] text-gcal-textSubtle">
                        {isCloudAuthenticated
                          ? 'Report a bug or suggest a feature directly to the developer'
                          : 'Sign in to Cloud Sync to send feedback (5 per 24h limit)'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={onOpenFeedback}
                      className="h-8 px-3 rounded-xl border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-text inline-flex items-center gap-1.5 transition-colors"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-gcal-blue" />
                      <span>Send Feedback</span>
                    </button>
                  </div>
                </div>
              )}

              <PushNotificationsControl
                isCloudAuthenticated={isCloudAuthenticated}
                variant="card"
              />

              <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <ShieldCheck className="w-4 h-4 text-gcal-blue mt-0.5 shrink-0" />
                  <div>
                    <div className="text-[13px] font-medium text-gcal-text">
                      Privacy &amp; Terms
                    </div>
                    <div className="text-[11px] text-gcal-textSubtle">
                      How Dayroll handles offline browser storage and optional Cloud Sync data
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <a
                    href="/privacy"
                    onClick={(e) => {
                      onClose();
                      handleInternalLinkClick(e, '/privacy');
                    }}
                    className="h-8 px-3 rounded-xl border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-text inline-flex items-center transition-colors"
                  >
                    Privacy Policy
                  </a>
                  <a
                    href="/terms"
                    onClick={(e) => {
                      onClose();
                      handleInternalLinkClick(e, '/terms');
                    }}
                    className="h-8 px-3 rounded-xl border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-text inline-flex items-center transition-colors"
                  >
                    Terms
                  </a>
                </div>
              </div>
            </div>
            );
          })()}
        </div>
      </div>

      {pendingDeleteStatus && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/35 dark:bg-black/65"
          onClick={() => {
            if (!deleteStatusBusy) setPendingDeleteStatus(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-status-modal-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.06] dark:ring-white/10 p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="w-9 h-9 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h3
                    id="delete-status-modal-title"
                    className="text-[16px] font-medium text-gcal-text leading-snug"
                  >
                    Delete &ldquo;{pendingDeleteStatus.status.label}&rdquo;?
                  </h3>
                  <p className="text-[12px] text-gcal-textMuted mt-0.5">
                    {pendingDeleteStatus.sessionCount} session
                    {pendingDeleteStatus.sessionCount === 1 ? '' : 's'} currently use this
                    status. Choose what to do with{' '}
                    {pendingDeleteStatus.sessionCount === 1 ? 'it' : 'them'}:
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={deleteStatusBusy}
                onClick={() => setPendingDeleteStatus(null)}
                aria-label="Cancel status deletion"
                className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <label
                className={`block p-3.5 rounded-2xl border cursor-pointer transition-colors space-y-2.5 ${
                  deleteStatusMode === 'reassign'
                    ? 'border-gcal-blue bg-gcal-blueTint/20'
                    : 'border-gcal-borderLight bg-gcal-surface hover:bg-gcal-hover/40'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="delete-status-mode"
                    checked={deleteStatusMode === 'reassign'}
                    onChange={() => setDeleteStatusMode('reassign')}
                    className="mt-0.5 accent-gcal-blue"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium text-gcal-text">
                      Reassign sessions to another status
                    </div>
                    <div className="text-[11px] text-gcal-textSubtle mt-0.5">
                      If you don&apos;t pick another status, they default to{' '}
                      <strong className="font-medium text-gcal-text">Pending</strong>{' '}
                      (Excluded) so your attendance % isn&apos;t affected.
                    </div>
                  </div>
                </div>

                {deleteStatusMode === 'reassign' && (() => {
                  const candidateStatuses = statuses.filter(
                    (s) => s.id !== pendingDeleteStatus.status.id
                  );
                  const pendingOption = findPendingStatus(candidateStatuses);
                  return (
                    <div className="pl-6">
                      <select
                        aria-label="Replacement status for sessions"
                        value={reassignTargetId}
                        onChange={(e) => setReassignTargetId(e.target.value)}
                        className="w-full h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                      >
                        {!pendingOption && (
                          <option value="">Pending (Excluded · default)</option>
                        )}
                        {candidateStatuses.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.label} ({CATEGORY_META[s.category].label}
                            {isPendingStatus(s) ? ' · default' : ''})
                          </option>
                        ))}
                      </select>
                    </div>
                  );
                })()}
              </label>

              <label
                className={`block p-3.5 rounded-2xl border cursor-pointer transition-colors ${
                  deleteStatusMode === 'delete_sessions'
                    ? 'border-red-500 bg-red-500/10'
                    : 'border-gcal-borderLight bg-gcal-surface hover:bg-gcal-hover/40'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="delete-status-mode"
                    checked={deleteStatusMode === 'delete_sessions'}
                    onChange={() => setDeleteStatusMode('delete_sessions')}
                    className="mt-0.5 accent-red-600"
                  />
                  <div>
                    <div className="text-[13px] font-medium text-red-700 dark:text-red-300">
                      Delete {pendingDeleteStatus.sessionCount} session
                      {pendingDeleteStatus.sessionCount === 1 ? '' : 's'} too
                    </div>
                    <div className="text-[11px] text-gcal-textSubtle mt-0.5">
                      Permanently removes{' '}
                      {pendingDeleteStatus.sessionCount === 1 ? 'this session' : 'these sessions'}{' '}
                      from your timeline.
                    </div>
                  </div>
                </div>
              </label>
            </div>

            {deleteStatusError && (
              <div className="p-2.5 rounded-xl border border-red-500/30 bg-red-500/10 text-[12px] text-red-700 dark:text-red-300">
                {deleteStatusError}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={deleteStatusBusy}
                onClick={() => setPendingDeleteStatus(null)}
                className="h-9 px-4 rounded-xl border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[13px] font-medium text-gcal-text transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteStatusBusy}
                onClick={() => void handleConfirmDeleteStatus()}
                className={`h-9 px-4 rounded-xl text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-opacity disabled:opacity-60 ${
                  deleteStatusMode === 'delete_sessions'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-gcal-blue hover:opacity-90'
                }`}
              >
                {deleteStatusBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {deleteStatusMode === 'delete_sessions'
                    ? `Delete status & ${pendingDeleteStatus.sessionCount} session${
                        pendingDeleteStatus.sessionCount === 1 ? '' : 's'
                      }`
                    : 'Delete status & move sessions'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

