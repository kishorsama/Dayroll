import { useEffect, useId, useLayoutEffect, useMemo, useState } from 'react';
import {
  autoUpdate,
  flip,
  offset,
  shift,
  useDismiss,
  useFloating,
  useInteractions,
} from '@floating-ui/react';
import { Calendar, Copy, Plus, Repeat, RotateCcw, Trash2, Users, X } from 'lucide-react';
import type { RecurrenceScope } from '../hooks/useAttendanceData';
import type {
  RecurrenceRule,
  Semester,
  Session,
  SlotType,
  Status,
  StatusCategory,
  Subject,
  WeightingMode,
} from '../types';
import {
  filterSubjectsBySemester,
  findDuplicateStatusLabel,
  isDateInSemester,
  resolveSubjectIdOnDateChange,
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
  areRecurrenceRulesEqual,
  buildRuleFromPreset,
  expandRecurrenceDates,
  filterNewOccurrenceDates,
  formatRecurrenceSummary,
  getRepeatPresetOptions,
  inferPresetFromRule,
  type RepeatPresetKey,
} from '../utils/recurrence';
import {
  computeDefaultPoints,
  computeDurationHours,
  formatShortDateLabel,
  getDefaultWeightModeForSubject,
  parseLocalDate,
} from '../utils/time';
import { ColorSwatchPicker } from './ColorSwatchPicker';
import { CustomRecurrenceModal } from './CustomRecurrenceModal';

export interface SessionPopoverState {
  mode: 'create' | 'edit';
  session?: Session;
  date: string;
  start_time: string;
  end_time: string;
  slot_type_id?: string | null;
  subject_id?: string;
  anchorRect: { left: number; top: number; width: number; height: number };
}

interface SessionPopoverProps {
  state: SessionPopoverState | null;
  todayStr: string;
  weekStartsOn: 0 | 1;
  subjects: Subject[];
  statuses: Status[];
  slotTypes: SlotType[];
  semesters: Semester[];
  activeSemester: Semester | null;
  existingSessions: Session[];
  onClose: () => void;
  onDraftChange?: (draft: {
    date: string;
    start_time: string;
    end_time: string;
    subjectName?: string;
    subjectColor?: string;
    statusLabel?: string;
    statusColor?: string;
    statusCategory?: StatusCategory;
  }) => void;
  onSave: (payload: {
    id?: string;
    date: string;
    start_time: string;
    end_time: string;
    slot_type_id?: string | null;
    subject_id: string;
    status_id: string;
    points: number;
    note?: string;
    isDuplicate?: boolean;
  }) => Promise<void>;
  onSaveRecurring: (payload: {
    anchorId?: string;
    date: string;
    start_time: string;
    end_time: string;
    slot_type_id?: string | null;
    subject_id: string;
    status_id: string;
    points: number;
    note?: string;
    dates: string[];
    rule: RecurrenceRule;
  }) => Promise<void>;
  onUpdateRecurring: (
    session: Session,
    patch: Omit<Session, 'id' | 'created_at' | 'updated_at'>,
    scope: RecurrenceScope
  ) => Promise<void>;
  onReconcileRecurring: (
    session: Session,
    patch: Omit<Session, 'id' | 'created_at' | 'updated_at'>,
    nextRule: RecurrenceRule | null,
    scope: RecurrenceScope,
    targetSemester: Semester | null
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onDeleteRecurring: (session: Session, scope: RecurrenceScope) => Promise<void>;
  onQuickCreateSubject: (
    name: string,
    color?: string,
    semesterId?: string | null
  ) => Promise<Subject>;
  onQuickCreateStatus: (input: {
    label: string;
    category: StatusCategory;
    color: string;
  }) => Promise<Status>;
  onQuickCreateStarterSubjects?: (semesterId: string | null) => Promise<Subject[]>;
  onQuickCreateStarterStatuses?: () => Promise<Status[]>;
}

export function SessionPopover(props: SessionPopoverProps) {
  if (!props.state) return null;
  const openKey = `${props.state.mode}:${props.state.session?.id ?? ''}:${props.state.date}:${props.state.start_time}:${props.state.end_time}:${props.state.anchorRect.left}:${props.state.anchorRect.top}`;
  return <SessionPopoverContent key={openKey} {...props} state={props.state} />;
}

type SessionPopoverContentProps = Omit<SessionPopoverProps, 'state'> & {
  state: SessionPopoverState;
};

function SessionPopoverContent({
  state,
  todayStr,
  weekStartsOn,
  subjects,
  statuses,
  slotTypes,
  semesters,
  activeSemester,
  existingSessions,
  onClose,
  onDraftChange,
  onSave,
  onSaveRecurring,
  onUpdateRecurring,
  onReconcileRecurring,
  onDelete,
  onDeleteRecurring,
  onQuickCreateSubject,
  onQuickCreateStatus,
  onQuickCreateStarterSubjects,
  onQuickCreateStarterStatuses,
}: SessionPopoverContentProps) {
  const isEdit = state.mode === 'edit' && Boolean(state.session);
  const editSession = state.session;
  const dateInputId = useId();

  const initialDate = isEdit ? editSession!.date : state.date;
  const initialSemester =
    semesters.find((sem) => isDateInSemester(initialDate, sem)) ?? activeSemester;
  const initialScopedSubjects = filterSubjectsBySemester(
    subjects,
    initialSemester?.id ?? null
  );

  const initialSlotId = isEdit ? editSession?.slot_type_id ?? '' : state.slot_type_id ?? '';
  const initialSlot = slotTypes.find((sl) => sl.id === initialSlotId);
  const initialStart = isEdit ? editSession!.start_time : state.start_time;
  const initialEnd = isEdit ? editSession!.end_time : state.end_time;
  const prefilledSubject =
    !isEdit && state.subject_id
      ? initialScopedSubjects.find((s) => s.id === state.subject_id) ??
        subjects.find((s) => s.id === state.subject_id)
      : undefined;
  const initialSubjectId = isEdit
    ? editSession!.subject_id
    : prefilledSubject?.id ??
      initialScopedSubjects.find((s) => s.disabled_mode === 'none')?.id ??
      initialScopedSubjects[0]?.id ??
      '';
  const initialSubject = subjects.find((s) => s.id === initialSubjectId);
  const initialWeightMode: WeightingMode = initialSlot
    ? initialSlot.weighting_mode
    : getDefaultWeightModeForSubject(initialSubject?.name);
  const isInitialCustomPoints =
    isEdit &&
    Math.abs(
      editSession!.points -
        computeDefaultPoints(initialWeightMode, initialStart, initialEnd)
    ) >= 0.01;

  const [date, setDate] = useState(initialDate);
  const [startTime, setStartTime] = useState(initialStart);
  const [endTime, setEndTime] = useState(initialEnd);
  const [slotTypeId, setSlotTypeId] = useState<string>(initialSlotId);
  const [customWeightMode, setCustomWeightMode] = useState<WeightingMode>(initialWeightMode);
  const [subjectId, setSubjectId] = useState<string>(initialSubjectId);
  const [statusId, setStatusId] = useState<string>(() =>
    isEdit ? editSession!.status_id : statuses[0]?.id ?? ''
  );
  const [points, setPoints] = useState<string>(() =>
    isEdit
      ? String(editSession!.points)
      : String(computeDefaultPoints(initialWeightMode, initialStart, initialEnd))
  );
  const [pointsOverridden, setPointsOverridden] = useState(isEdit);
  const [hasManualPointsEdit, setHasManualPointsEdit] = useState(isInitialCustomPoints);
  const initialSeriesRule: RecurrenceRule | null = useMemo(() => {
    if (!isEdit || !editSession?.recurrence_id) return null;
    if (editSession.recurrence_rule) return editSession.recurrence_rule;
    return (
      existingSessions.find(
        (s) => s.recurrence_id === editSession.recurrence_id && s.recurrence_rule
      )?.recurrence_rule ?? null
    );
  }, [isEdit, editSession, existingSessions]);

  const [note, setNote] = useState(() => (isEdit ? editSession?.note ?? '' : ''));
  const [isDuplicating, setIsDuplicating] = useState(false);
  const [repeatRule, setRepeatRule] = useState<RecurrenceRule | null>(
    () => initialSeriesRule
  );
  const [repeatPreset, setRepeatPreset] = useState<RepeatPresetKey>(() =>
    inferPresetFromRule(initialSeriesRule, initialDate)
  );
  const [customRecurrenceOpen, setCustomRecurrenceOpen] = useState(false);
  const [pendingScopeAction, setPendingScopeAction] = useState<'save' | 'delete' | null>(
    null
  );
  const [selectedScope, setSelectedScope] = useState<RecurrenceScope>('single');
  const [pendingSavePayload, setPendingSavePayload] = useState<{
    date: string;
    start_time: string;
    end_time: string;
    slot_type_id?: string | null;
    subject_id: string;
    status_id: string;
    points: number;
    note?: string;
  } | null>(null);
  const [error, setError] = useState('');

  const isSeriesItem = isEdit && !isDuplicating && Boolean(editSession?.recurrence_id);
  const repeatRuleChanged =
    isSeriesItem && !areRecurrenceRulesEqual(repeatRule, initialSeriesRule);
  const seriesCount = useMemo(() => {
    if (!isSeriesItem || !editSession?.recurrence_id) return 0;
    return existingSessions.filter(
      (s) => s.recurrence_id === editSession.recurrence_id
    ).length;
  }, [isSeriesItem, editSession, existingSessions]);

  const popoverSemester = useMemo(
    () => semesters.find((sem) => isDateInSemester(date, sem)) ?? activeSemester,
    [semesters, date, activeSemester]
  );

  const selectableSubjects = useMemo(() => {
    const scoped = filterSubjectsBySemester(subjects, popoverSemester?.id ?? null);
    if (subjectId && !scoped.some((s) => s.id === subjectId)) {
      const current = subjects.find((s) => s.id === subjectId);
      if (current) return [...scoped, current];
    }
    return scoped;
  }, [subjects, popoverSemester, subjectId]);

  const semesterNameMap = useMemo(
    () => new Map(semesters.map((s) => [s.id, s.name])),
    [semesters]
  );

  // Inline quick-add subject
  const [showAddSubject, setShowAddSubject] = useState(false);
  const [newSubjName, setNewSubjName] = useState('');
  const [newSubjColor, setNewSubjColor] = useState(() =>
    pickNextSubjectColor(initialScopedSubjects, '', statuses)
  );

  // Inline quick-add status
  const [showAddStatus, setShowAddStatus] = useState(false);
  const [newStatusLabel, setNewStatusLabel] = useState('');
  const [newStatusCategory, setNewStatusCategory] = useState<StatusCategory>('ATTENDED');
  const [newStatusColor, setNewStatusColor] = useState(CATEGORY_DEFAULT_COLOR.ATTENDED);

  const selectedSlot = useMemo(
    () => slotTypes.find((s) => s.id === slotTypeId),
    [slotTypes, slotTypeId]
  );

  const effectiveWeightMode: WeightingMode = selectedSlot
    ? selectedSlot.weighting_mode
    : customWeightMode;

  const autoPoints = useMemo(
    () => computeDefaultPoints(effectiveWeightMode, startTime, endTime),
    [effectiveWeightMode, startTime, endTime]
  );

  // Keep auto-points synced when not manually overridden
  useEffect(() => {
    if (!pointsOverridden) {
      setPoints(String(autoPoints));
    }
  }, [autoPoints, pointsOverridden]);

  // Keep timeline draft preview synced while create popover is open
  useEffect(() => {
    if (state.mode === 'create' && onDraftChange && date) {
      const subj = subjects.find((s) => s.id === subjectId);
      const st = statuses.find((s) => s.id === statusId);
      onDraftChange({
        date,
        start_time: startTime,
        end_time: endTime,
        subjectName: subj?.name,
        subjectColor: subj?.color,
        statusLabel: st?.label,
        statusColor: st?.color,
        statusCategory: st?.category,
      });
    }
  }, [state.mode, date, startTime, endTime, subjectId, statusId, subjects, statuses, onDraftChange]);

  const virtualReference = useMemo(() => {
    const { left, top, width, height } = state.anchorRect;
    return {
      getBoundingClientRect: () => ({
        x: left,
        y: top,
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
      }),
    };
  }, [state.anchorRect]);

  const { refs, floatingStyles, context, isPositioned } = useFloating({
    open: true,
    onOpenChange: (open) => {
      if (!open) onClose();
    },
    strategy: 'fixed',
    placement: 'right-start',
    middleware: [
      offset(12),
      flip({
        fallbackPlacements: ['left-start', 'bottom-start', 'top-start', 'bottom-end', 'top-end'],
        padding: 16,
      }),
      shift({ padding: 16, crossAxis: true }),
    ],
    whileElementsMounted: autoUpdate,
  });

  useLayoutEffect(() => {
    refs.setPositionReference(virtualReference);
  }, [refs, virtualReference]);

  const dismiss = useDismiss(context, {
    outsidePressEvent: 'pointerdown',
    enabled: !customRecurrenceOpen && !pendingScopeAction,
  });
  const { getFloatingProps } = useInteractions([dismiss]);

  useEffect(() => {
    if (!customRecurrenceOpen && !pendingScopeAction) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (customRecurrenceOpen) {
        setCustomRecurrenceOpen(false);
        setRepeatPreset(repeatRule ? inferPresetFromRule(repeatRule, date) : 'NONE');
      } else if (pendingScopeAction) {
        setPendingScopeAction(null);
        setPendingSavePayload(null);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [customRecurrenceOpen, pendingScopeAction, repeatRule, date]);

  const repeatPresetOptions = useMemo(() => getRepeatPresetOptions(date), [date]);

  const { dayAndDateLabel, dayAndDateTitle } = useMemo(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return { dayAndDateLabel: '', dayAndDateTitle: undefined };
    }
    const parsed = parseLocalDate(date);
    if (Number.isNaN(parsed.getTime())) {
      return { dayAndDateLabel: '', dayAndDateTitle: undefined };
    }
    return {
      dayAndDateLabel: parsed.toLocaleDateString(undefined, {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }),
      dayAndDateTitle: parsed.toLocaleDateString(undefined, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }),
    };
  }, [date]);

  const { previewRepeatDates, skippedRepeatCount, hasFutureRepeatDates } = useMemo(() => {
    if (!repeatRule) {
      return { previewRepeatDates: [], skippedRepeatCount: 0, hasFutureRepeatDates: false };
    }
    const expanded = expandRecurrenceDates(date, repeatRule, popoverSemester);
    const occupiedPool =
      isSeriesItem && editSession?.recurrence_id
        ? existingSessions.filter((s) => s.recurrence_id !== editSession.recurrence_id)
        : isEdit && !isDuplicating && editSession
          ? existingSessions.filter((s) => s.id !== editSession.id)
          : existingSessions;
    const { newDates, skippedCount } = filterNewOccurrenceDates(expanded, occupiedPool, {
      start_time: startTime,
      end_time: endTime,
      subject_id: subjectId,
    });
    const hasFuture = newDates.some(
      (d) => d > todayStr && !(isEdit && !isDuplicating && d === date)
    );
    return {
      previewRepeatDates: newDates,
      skippedRepeatCount: skippedCount,
      hasFutureRepeatDates: hasFuture,
    };
  }, [
    repeatRule,
    isSeriesItem,
    date,
    popoverSemester,
    isEdit,
    isDuplicating,
    editSession,
    existingSessions,
    startTime,
    endTime,
    subjectId,
    todayStr,
  ]);

  const handleSubjectChange = (nextSubjectId: string, nextSubjectObj?: Subject) => {
    setError('');
    setSubjectId(nextSubjectId);
    const subj = nextSubjectObj ?? subjects.find((s) => s.id === nextSubjectId);
    const nextMode = getDefaultWeightModeForSubject(subj?.name);
    setCustomWeightMode(nextMode);
    if (!selectedSlot && !hasManualPointsEdit) {
      setPointsOverridden(false);
      setPoints(String(computeDefaultPoints(nextMode, startTime, endTime)));
    }
  };

  const handleSlotChange = (id: string) => {
    setSlotTypeId(id);
    const found = slotTypes.find((s) => s.id === id);
    if (found) {
      setStartTime(found.start_time);
      setEndTime(found.end_time);
      setHasManualPointsEdit(false);
      setPointsOverridden(false);
    } else {
      const currentSubj = subjects.find((s) => s.id === subjectId);
      const nextMode = getDefaultWeightModeForSubject(currentSubj?.name);
      setCustomWeightMode(nextMode);
      if (!hasManualPointsEdit) {
        setPointsOverridden(false);
        setPoints(String(computeDefaultPoints(nextMode, startTime, endTime)));
      }
    }
  };

  const handleDateChange = (nextDate: string) => {
    setError('');
    setDate(nextDate);
    if (
      repeatRule &&
      (repeatPreset === 'WEEKLY_DAY' || repeatPreset === 'MONTHLY_ORDINAL') &&
      /^\d{4}-\d{2}-\d{2}$/.test(nextDate)
    ) {
      setRepeatRule(buildRuleFromPreset(repeatPreset, nextDate));
    }
    const resolvedId = resolveSubjectIdOnDateChange({
      nextDate,
      currentSubjectId: subjectId,
      preserveExistingSubject: isEdit,
      subjects,
      semesters,
      activeSemester,
    });
    if (resolvedId === subjectId) return;
    if (resolvedId) {
      const found = subjects.find((s) => s.id === resolvedId);
      handleSubjectChange(resolvedId, found);
    } else {
      setSubjectId('');
    }
  };

  const handleCreateSubjectInline = async () => {
    const trimmed = newSubjName.trim();
    if (!trimmed) return;
    const created = await onQuickCreateSubject(
      trimmed,
      newSubjColor,
      popoverSemester?.id ?? null
    );
    handleSubjectChange(created.id, created);
    setNewSubjName('');
    setNewSubjColor(
      pickNextSubjectColor([...selectableSubjects, created], '', statuses)
    );
    setShowAddSubject(false);
  };

  const handleCreateStatusInline = async () => {
    const trimmed = newStatusLabel.trim();
    if (!trimmed) return;
    const dup = findDuplicateStatusLabel(trimmed, statuses);
    if (dup) {
      setError(`A status named "${dup.label}" already exists.`);
      return;
    }
    setError('');
    try {
      const created = await onQuickCreateStatus({
        label: trimmed,
        category: newStatusCategory,
        color: newStatusColor,
      });
      setStatusId(created.id);
      setNewStatusLabel('');
      setShowAddStatus(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create status.');
    }
  };

  const handleSavePayload = async () => {
    if (pendingScopeAction) return;
    setError('');
    if (!date) return setError('Please pick a date.');
    if (computeDurationHours(startTime, endTime) <= 0) {
      return setError('End time must be after start time.');
    }
    if (!subjectId) return setError('Please select or create a subject.');
    if (!statusId) return setError('Please select or create a status.');
    const parsedPts = Number(points);
    if (!Number.isFinite(parsedPts) || parsedPts < 0 || parsedPts > 1000) {
      return setError('Points must be between 0 and 1000.');
    }

    const basePayload = {
      date,
      start_time: startTime,
      end_time: endTime,
      slot_type_id: slotTypeId || null,
      subject_id: subjectId,
      status_id: statusId,
      points: parsedPts,
      note,
    };

    if (isSeriesItem && editSession) {
      if (repeatRuleChanged && repeatRule && previewRepeatDates.length === 0) {
        return setError(
          'No sessions to create (all dates already exist or are outside the end bound).'
        );
      }
      setPendingSavePayload(basePayload);
      setSelectedScope(repeatRuleChanged && repeatRule ? 'following' : 'single');
      setPendingScopeAction('save');
      return;
    }

    if (repeatRule) {
      if (previewRepeatDates.length === 0) {
        return setError(
          'No sessions to create (all dates already exist or are outside the end bound).'
        );
      }
      await onSaveRecurring({
        anchorId: isEdit && !isDuplicating ? editSession?.id : undefined,
        ...basePayload,
        dates: previewRepeatDates,
        rule: repeatRule,
      });
      onClose();
      return;
    }

    await onSave({
      id: isEdit && !isDuplicating ? editSession?.id : undefined,
      ...basePayload,
      isDuplicate: isDuplicating,
    });
    onClose();
  };

  const handleConfirmScope = async (scope: RecurrenceScope) => {
    if (!editSession || !pendingScopeAction) return;
    if (pendingScopeAction === 'save' && pendingSavePayload) {
      if (repeatRuleChanged) {
        await onReconcileRecurring(
          editSession,
          pendingSavePayload,
          repeatRule,
          scope,
          popoverSemester ?? null
        );
      } else {
        await onUpdateRecurring(editSession, pendingSavePayload, scope);
      }
      onClose();
      return;
    }
    if (pendingScopeAction === 'delete') {
      await onDeleteRecurring(editSession, scope);
      onClose();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleSavePayload();
  };

  return (
    <>
      <div
        className="fixed inset-0 z-[52] bg-black/15 dark:bg-black/45 sm:bg-transparent sm:dark:bg-transparent"
        onPointerDown={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-hidden="true"
      />
      <div
        ref={refs.setFloating}
        data-tour-subdialog="true"
        style={{
          ...floatingStyles,
          visibility: isPositioned ? 'visible' : 'hidden',
        }}
        {...getFloatingProps()}
        className="z-[55] w-[min(94vw,410px)] max-h-[88vh] overflow-y-auto gcal-scroll rounded-[28px] bg-gcal-surfaceAlt shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 p-4 max-sm:fixed max-sm:!left-1/2 max-sm:!top-1/2 max-sm:!-translate-x-1/2 max-sm:!-translate-y-1/2 max-sm:!transform"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            <h2 className="text-[15px] font-medium text-gcal-text leading-tight">
              {isDuplicating
                ? 'Duplicate session'
                : state.mode === 'edit'
                  ? 'Edit session'
                  : 'Log session'}
            </h2>
            {isDuplicating && (
              <p className="text-[11px] font-medium text-gcal-green mt-0.5">
                Creating a copy — original stays unchanged
              </p>
            )}
            {isSeriesItem && (
              <p className="text-[11px] font-medium text-gcal-blue mt-0.5 flex items-center gap-1">
                <Repeat className="w-3 h-3 shrink-0" />
                <span>Repeating session · {seriesCount} in series</span>
              </p>
            )}
            {isEdit && !isDuplicating && editSession?.room_source && (
              <p className="text-[11px] font-medium text-gcal-textMuted mt-0.5 flex items-center gap-1">
                <Users className="w-3 h-3 shrink-0 text-gcal-blue" />
                <span>
                  From {editSession.room_source.displayName} (@
                  {editSession.room_source.username}) · {editSession.room_source.roomName}
                </span>
              </p>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {state.mode === 'edit' && state.session && !isDuplicating && (
              <button
                type="button"
                onClick={async () => {
                  if (isSeriesItem) {
                    setSelectedScope('single');
                    setPendingScopeAction('delete');
                    return;
                  }
                  await onDelete(state.session!.id);
                  onClose();
                }}
                title="Delete session"
                aria-label="Delete session"
                className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-red-100 hover:text-red-700 dark:hover:bg-red-950/60 dark:hover:text-red-400 transition-colors"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && (e.key === 'Enter' || e.key.toLowerCase() === 's')) {
              e.preventDefault();
              void handleSavePayload();
            }
          }}
          className="space-y-3"
        >
          {/* Day & Date & Slot Type Preset */}
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0">
              <label
                htmlFor={dateInputId}
                className="block text-[11px] font-medium text-gcal-textMuted mb-1"
              >
                Day &amp; date
              </label>
              <div
                title={dayAndDateTitle}
                className="relative w-full min-w-0 h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] flex items-center justify-between gap-1.5 focus-within:border-gcal-blue transition-colors"
              >
                <span
                  className={`truncate tabular-nums ${
                    dayAndDateLabel ? 'text-gcal-text' : 'text-gcal-textSubtle'
                  }`}
                >
                  {dayAndDateLabel || 'Select date'}
                </span>
                <Calendar className="w-4 h-4 text-gcal-textMuted shrink-0" aria-hidden="true" />
                <input
                  id={dateInputId}
                  type="date"
                  value={date}
                  onChange={(e) => handleDateChange(e.target.value)}
                  onClick={(e) => {
                    try {
                      e.currentTarget.showPicker?.();
                    } catch {
                      // Fall back to default browser date input interaction
                    }
                  }}
                  className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                />
              </div>
            </div>

            <div className="min-w-0">
              <label className="block text-[11px] font-medium text-gcal-textMuted mb-1">
                Slot preset
              </label>
              <select
                value={slotTypeId}
                onChange={(e) => handleSlotChange(e.target.value)}
                className="w-full min-w-0 h-9 px-2 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
              >
                <option value="">Custom time</option>
                {slotTypes.map((sl) => (
                  <option key={sl.id} value={sl.id}>
                    {sl.name} ({sl.start_time}–{sl.end_time})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Start / End Time */}
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0">
              <label className="block text-[11px] font-medium text-gcal-textMuted mb-1">
                Start time
              </label>
              <input
                type="time"
                value={startTime}
                onChange={(e) => setStartTime(e.target.value)}
                className="w-full min-w-0 h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
              />
            </div>
            <div className="min-w-0">
              <label className="block text-[11px] font-medium text-gcal-textMuted mb-1">
                End time
              </label>
              <input
                type="time"
                value={endTime}
                onChange={(e) => setEndTime(e.target.value)}
                className="w-full min-w-0 h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
              />
            </div>
          </div>

          {/* Repeat selector (always visible so repeat rules can be viewed or updated) */}
          <div className="bg-gcal-surface rounded-xl p-2.5 border border-gcal-borderLight space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-medium text-gcal-textMuted inline-flex items-center gap-1 shrink-0">
                <Repeat className="w-3.5 h-3.5 text-gcal-textSubtle" />
                <span>Repeat</span>
              </label>
              {repeatRule && (
                <button
                  type="button"
                  onClick={() => setCustomRecurrenceOpen(true)}
                  className="text-[11px] font-medium text-gcal-blue hover:underline"
                >
                  Customize
                </button>
              )}
            </div>

            <select
              aria-label="Repeat session"
              value={repeatPreset}
              onChange={(e) => {
                const chosen = e.target.value as RepeatPresetKey;
                setError('');
                if (chosen === 'CUSTOM') {
                  if (!repeatRule) {
                    setRepeatRule(buildRuleFromPreset('CUSTOM', date));
                  }
                  setRepeatPreset('CUSTOM');
                  setCustomRecurrenceOpen(true);
                  return;
                }
                setRepeatPreset(chosen);
                setRepeatRule(buildRuleFromPreset(chosen, date));
              }}
              className="w-full h-9 px-2.5 rounded-lg border border-gcal-border bg-gcal-shell text-[13px] text-gcal-text focus:outline-none focus:border-gcal-blue"
            >
              {repeatPresetOptions.map((opt) => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>

            {repeatRule && (
              <div className="text-[11px] text-gcal-textMuted space-y-0.5 pt-0.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="font-medium text-gcal-text">
                    {formatRecurrenceSummary(repeatRule, date)}
                  </span>
                  {(!isSeriesItem || repeatRuleChanged) && (
                    <span className="tabular-nums text-gcal-blue font-medium">
                      {previewRepeatDates.length} session
                      {previewRepeatDates.length === 1 ? '' : 's'}
                      {previewRepeatDates.length > 0
                        ? ` (${formatShortDateLabel(previewRepeatDates[0])} – ${formatShortDateLabel(
                            previewRepeatDates[previewRepeatDates.length - 1]
                          )})`
                        : ''}
                    </span>
                  )}
                </div>
                {(!isSeriesItem || repeatRuleChanged) && skippedRepeatCount > 0 && (
                  <div className="text-gcal-textSubtle">
                    {skippedRepeatCount} date{skippedRepeatCount === 1 ? '' : 's'} already logged
                    (skipped)
                  </div>
                )}
                {(!isSeriesItem || repeatRuleChanged) && hasFutureRepeatDates && (
                  <div className="text-gcal-textSubtle">
                    Future dates (&gt; today) default to{' '}
                    <strong className="font-medium text-gcal-textMuted">Pending</strong> (Excluded).
                  </div>
                )}
              </div>
            )}

            {isSeriesItem && !repeatRule && (
              <div className="text-[11px] text-gcal-textSubtle pt-0.5">
                Repeat removed — saving lets you detach this session or delete following/all.
              </div>
            )}
          </div>

          {/* Subject selector + Inline Add */}
          <div className="bg-gcal-surface rounded-xl p-2.5 border border-gcal-borderLight space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-gcal-textMuted">
                Subject{popoverSemester ? ` · ${popoverSemester.name}` : ''}
              </label>
              <button
                type="button"
                onClick={() => setShowAddSubject((v) => !v)}
                className="text-[11px] font-medium text-gcal-blue hover:underline inline-flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> New subject
              </button>
            </div>

            <div className="flex items-center gap-2">
              <span
                className="w-3 h-3 rounded-full shrink-0 ring-1 ring-black/10 dark:ring-white/20"
                style={{
                  backgroundColor:
                    subjects.find((s) => s.id === subjectId)?.color ??
                    DEFAULT_SUBJECT_COLOR,
                }}
              />
              <select
                value={subjectId}
                onChange={(e) => handleSubjectChange(e.target.value)}
                className="flex-1 h-9 px-2.5 rounded-lg border border-gcal-border bg-gcal-shell text-[13px] text-gcal-text focus:outline-none focus:border-gcal-blue"
              >
                {selectableSubjects.length === 0 ? (
                  <option value="">
                    {popoverSemester
                      ? `No subjects in ${popoverSemester.name} yet`
                      : 'No subjects yet'}
                  </option>
                ) : (
                  !subjectId && <option value="">Select a subject...</option>
                )}
                {selectableSubjects.map((s) => {
                  const semLabel =
                    !popoverSemester && s.semester_id
                      ? semesterNameMap.get(s.semester_id)
                      : undefined;
                  return (
                    <option key={s.id} value={s.id}>
                      {s.name}
                      {semLabel ? ` (${semLabel})` : ''}
                      {s.disabled_mode !== 'none' ? ' (Disabled)' : ''}
                    </option>
                  );
                })}
              </select>
            </div>

            {selectableSubjects.length === 0 && !showAddSubject && onQuickCreateStarterSubjects && (
              <button
                type="button"
                onClick={async () => {
                  const created = await onQuickCreateStarterSubjects(
                    popoverSemester?.id ?? null
                  );
                  if (created[0]) {
                    handleSubjectChange(created[0].id, created[0]);
                  }
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-gcal-blueTint/65 hover:bg-gcal-blueTint text-gcal-blue text-[11px] font-medium transition-colors"
              >
                <Plus className="w-3 h-3" />
                <span>Add starter (DBMS, ML, IOT)</span>
              </button>
            )}

            {showAddSubject && (
              <div className="p-2 rounded-lg bg-gcal-shell border border-gcal-border space-y-2">
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={newSubjName}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewSubjName(val);
                      setNewSubjColor(
                        pickNextSubjectColor(selectableSubjects, val, statuses)
                      );
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleCreateSubjectInline();
                      }
                    }}
                    placeholder="e.g. DBMS or DBMS Lab"
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-gcal-border bg-gcal-surface text-gcal-text text-[12px] focus:outline-none focus:border-gcal-blue"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateSubjectInline()}
                    className="h-8 px-2.5 rounded-lg bg-gcal-blue text-gcal-onBlue text-[12px] font-medium"
                  >
                    Create
                  </button>
                </div>
                <ColorSwatchPicker
                  swatches={SUBJECT_SWATCHES}
                  value={newSubjColor}
                  onChange={setNewSubjColor}
                  size="sm"
                />
              </div>
            )}
          </div>

          {/* Status selector + Inline Add */}
          <div className="bg-gcal-surface rounded-xl p-2.5 border border-gcal-borderLight space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-gcal-textMuted">
                Status
              </label>
              <button
                type="button"
                onClick={() => setShowAddStatus((v) => !v)}
                className="text-[11px] font-medium text-gcal-blue hover:underline inline-flex items-center gap-0.5"
              >
                <Plus className="w-3 h-3" /> New status
              </button>
            </div>

            {statuses.length === 0 ? (
              <div className="space-y-1.5">
                <p className="text-[12px] text-gcal-textSubtle">
                  No statuses yet. Click &ldquo;+ New status&rdquo; to create labels like Present, Absent, or Off.
                </p>
                {!showAddStatus && onQuickCreateStarterStatuses && (
                  <button
                    type="button"
                    onClick={async () => {
                      const created = await onQuickCreateStarterStatuses();
                      const preferred =
                        created.find((st) => st.category === 'ATTENDED') ?? created[0];
                      if (preferred) setStatusId(preferred.id);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-gcal-blueTint/65 hover:bg-gcal-blueTint text-gcal-blue text-[11px] font-medium transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Present, Absent, Off</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {statuses.map((st) => {
                  const selected = st.id === statusId;
                  const textCol = getReadableTextColor(st.color);
                  return (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => setStatusId(st.id)}
                      className={`px-2.5 py-1 rounded-lg text-[12px] font-medium transition-all ${
                        selected
                          ? 'ring-2 ring-offset-1 dark:ring-offset-[#1b1c1f] ring-gcal-blue scale-[1.02]'
                          : 'opacity-80 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: st.color, color: textCol }}
                    >
                      {st.label}
                    </button>
                  );
                })}
              </div>
            )}

            {showAddStatus && (
              <div className="p-2.5 rounded-lg bg-gcal-shell border border-gcal-border space-y-2">
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="text"
                    value={newStatusLabel}
                    onChange={(e) => setNewStatusLabel(e.target.value)}
                    placeholder="Label (e.g. Present, Absent, Off)"
                    className="h-8 px-2 rounded-lg border border-gcal-border bg-gcal-surface text-gcal-text text-[12px] focus:outline-none focus:border-gcal-blue"
                  />
                  <select
                    value={newStatusCategory}
                    onChange={(e) => {
                      const cat = e.target.value as StatusCategory;
                      setNewStatusCategory(cat);
                      setNewStatusColor(CATEGORY_DEFAULT_COLOR[cat]);
                    }}
                    className="h-8 px-1.5 rounded-lg border border-gcal-border bg-gcal-surface text-gcal-text text-[12px] focus:outline-none focus:border-gcal-blue"
                  >
                    {STATUS_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {CATEGORY_META[cat].label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <ColorSwatchPicker
                    swatches={STATUS_SWATCHES}
                    value={newStatusColor}
                    onChange={setNewStatusColor}
                    size="sm"
                    allowCustom={false}
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateStatusInline()}
                    className="h-7 px-2.5 rounded-lg bg-gcal-blue text-gcal-onBlue text-[12px] font-medium shrink-0"
                  >
                    Add
                  </button>
                </div>
                <p className="text-[10px] text-gcal-textSubtle">
                  {CATEGORY_META[newStatusCategory].shortDesc}
                </p>
              </div>
            )}
          </div>

          {/* Weighting & Points */}
          <div className="bg-gcal-surface rounded-xl p-2.5 border border-gcal-borderLight">
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-[11px] font-medium text-gcal-textMuted">
                Points weight
              </label>
              {!selectedSlot && (
                <div className="inline-flex rounded-md border border-gcal-border overflow-hidden text-[10px]">
                  <button
                    type="button"
                    onClick={() => {
                      setCustomWeightMode('FIXED');
                      setHasManualPointsEdit(false);
                      setPointsOverridden(false);
                    }}
                    className={`px-2 py-0.5 ${
                      customWeightMode === 'FIXED'
                        ? 'bg-gcal-blueTint text-gcal-blue font-medium'
                        : 'bg-gcal-surface text-gcal-textMuted'
                    }`}
                  >
                    Fixed (1pt)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCustomWeightMode('PER_HOUR');
                      setHasManualPointsEdit(false);
                      setPointsOverridden(false);
                    }}
                    className={`px-2 py-0.5 ${
                      customWeightMode === 'PER_HOUR'
                        ? 'bg-gcal-blueTint text-gcal-blue font-medium'
                        : 'bg-gcal-surface text-gcal-textMuted'
                    }`}
                  >
                    Per hour
                  </button>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <input
                type="number"
                step="0.25"
                min="0"
                value={points}
                onChange={(e) => {
                  setPoints(e.target.value);
                  setHasManualPointsEdit(true);
                  setPointsOverridden(true);
                }}
                className="w-24 h-8 px-2.5 rounded-lg border border-gcal-border bg-gcal-shell text-[13px] text-gcal-text font-medium tabular-nums focus:outline-none focus:border-gcal-blue"
              />
              <span className="text-[11px] text-gcal-textSubtle flex-1">
                {selectedSlot
                  ? `${selectedSlot.weighting_mode === 'FIXED' ? 'Fixed 1 pt' : '1 pt/hr'} (${selectedSlot.name})`
                  : effectiveWeightMode === 'FIXED'
                    ? 'Fixed 1 pt (Lab rule)'
                    : `${computeDurationHours(startTime, endTime)} hr × 1 pt/hr`}
              </span>
              {pointsOverridden && Number(points) !== autoPoints && (
                <button
                  type="button"
                  onClick={() => {
                    setHasManualPointsEdit(false);
                    setPointsOverridden(false);
                    setPoints(String(autoPoints));
                  }}
                  title={`Reset to default (${autoPoints})`}
                  className="text-[11px] text-gcal-blue hover:underline inline-flex items-center gap-0.5"
                >
                  <RotateCcw className="w-3 h-3" /> {autoPoints}
                </button>
              )}
            </div>
          </div>

          {/* Note */}
          <div>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional note (e.g. substitute lecture in lab slot)"
              className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
            />
          </div>

          {error && <p className="text-[12px] text-red-600 dark:text-red-400 font-medium">{error}</p>}

          <div className="flex items-center justify-between gap-2 pt-1">
            <div>
              {isEdit && !isDuplicating && (
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setPendingScopeAction(null);
                    setRepeatRule(null);
                    setRepeatPreset('NONE');
                    setIsDuplicating(true);
                  }}
                  title="Duplicate this session"
                  className="h-9 px-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[13px] font-medium text-gcal-text inline-flex items-center gap-1.5 transition-colors"
                >
                  <Copy className="w-3.5 h-3.5 text-gcal-textMuted" />
                  <span>Duplicate</span>
                </button>
              )}
              {isEdit && isDuplicating && (
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setRepeatRule(initialSeriesRule);
                    setRepeatPreset(inferPresetFromRule(initialSeriesRule, date));
                    setIsDuplicating(false);
                  }}
                  className="h-9 px-3 rounded-full text-[13px] font-medium text-gcal-textMuted hover:bg-gcal-hover transition-colors"
                >
                  Back
                </button>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 rounded-full text-[13px] font-medium text-gcal-textMuted hover:bg-gcal-hover"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium transition-colors"
              >
                {isDuplicating
                  ? 'Save copy'
                  : isSeriesItem
                    ? 'Save'
                    : repeatRule
                      ? `Save (${previewRepeatDates.length})`
                      : 'Save'}
              </button>
            </div>
          </div>
        </form>
      </div>

      {pendingScopeAction && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/35 dark:bg-black/60"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setPendingScopeAction(null);
            setPendingSavePayload(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="recurrence-scope-title"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-[320px] rounded-[24px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.06] dark:ring-white/10 p-5 space-y-4"
          >
            <h3
              id="recurrence-scope-title"
              className="text-[18px] font-normal text-gcal-text"
            >
              {pendingScopeAction === 'delete'
                ? 'Delete recurring session'
                : 'Edit recurring session'}
            </h3>

            <div className="space-y-3">
              {(
                pendingScopeAction === 'save' && repeatRuleChanged && repeatRule !== null
                  ? ([
                      { scope: 'following', label: 'This and following sessions' },
                      { scope: 'all', label: 'All sessions' },
                    ] as const)
                  : ([
                      { scope: 'single', label: 'This session' },
                      { scope: 'following', label: 'This and following sessions' },
                      { scope: 'all', label: 'All sessions' },
                    ] as const)
              ).map((opt) => (
                <label
                  key={opt.scope}
                  className="flex items-center gap-3 cursor-pointer text-[14px] text-gcal-text"
                >
                  <input
                    type="radio"
                    name="recurrence-scope"
                    checked={selectedScope === opt.scope}
                    onChange={() => setSelectedScope(opt.scope)}
                    className="w-4 h-4 accent-gcal-blue"
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setPendingScopeAction(null);
                  setPendingSavePayload(null);
                }}
                className="h-9 px-4 rounded-full text-[13px] font-medium text-gcal-blue hover:bg-gcal-hover"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmScope(selectedScope)}
                className="h-9 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {customRecurrenceOpen && (
        <CustomRecurrenceModal
          open={customRecurrenceOpen}
          startDate={date}
          weekStartsOn={weekStartsOn}
          initialRule={repeatRule ?? buildRuleFromPreset('CUSTOM', date)!}
          targetSemester={popoverSemester}
          onCancel={() => {
            setCustomRecurrenceOpen(false);
            if (!repeatRule) {
              setRepeatPreset('NONE');
            } else {
              setRepeatPreset(inferPresetFromRule(repeatRule, date));
            }
          }}
          onDone={(nextRule) => {
            setRepeatRule(nextRule);
            setRepeatPreset(inferPresetFromRule(nextRule, date));
            setCustomRecurrenceOpen(false);
          }}
        />
      )}
    </>
  );
}

