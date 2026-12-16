import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  autoUpdate,
  flip,
  offset,
  shift,
  useDismiss,
  useFloating,
  useInteractions,
} from '@floating-ui/react';
import { Copy, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type {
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
  computeDefaultPoints,
  computeDurationHours,
  getDefaultWeightModeForSubject,
} from '../utils/time';
import { ColorSwatchPicker } from './ColorSwatchPicker';

export interface SessionPopoverState {
  mode: 'create' | 'edit';
  session?: Session;
  date: string;
  start_time: string;
  end_time: string;
  slot_type_id?: string | null;
  anchorRect: { left: number; top: number; width: number; height: number };
}

interface SessionPopoverProps {
  state: SessionPopoverState | null;
  subjects: Subject[];
  statuses: Status[];
  slotTypes: SlotType[];
  semesters: Semester[];
  activeSemester: Semester | null;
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
  onDelete: (id: string) => Promise<void>;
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
  subjects,
  statuses,
  slotTypes,
  semesters,
  activeSemester,
  onClose,
  onDraftChange,
  onSave,
  onDelete,
  onQuickCreateSubject,
  onQuickCreateStatus,
}: SessionPopoverContentProps) {
  const isEdit = state.mode === 'edit' && Boolean(state.session);
  const editSession = state.session;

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
  const initialSubjectId = isEdit
    ? editSession!.subject_id
    : initialScopedSubjects.find((s) => s.disabled_mode === 'none')?.id ??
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
  const [note, setNote] = useState(() => (isEdit ? editSession?.note ?? '' : ''));
  const [isDuplicating, setIsDuplicating] = useState(false);
  const [error, setError] = useState('');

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

  const dismiss = useDismiss(context, { outsidePressEvent: 'pointerdown' });
  const { getFloatingProps } = useInteractions([dismiss]);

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
    const created = await onQuickCreateStatus({
      label: trimmed,
      category: newStatusCategory,
      color: newStatusColor,
    });
    setStatusId(created.id);
    setNewStatusLabel('');
    setShowAddStatus(false);
  };

  const handleSavePayload = async () => {
    setError('');
    if (!date) return setError('Please pick a date.');
    if (computeDurationHours(startTime, endTime) <= 0) {
      return setError('End time must be after start time.');
    }
    if (!subjectId) return setError('Please select or create a subject.');
    if (!statusId) return setError('Please select or create a status.');
    const parsedPts = Number(points);
    if (Number.isNaN(parsedPts) || parsedPts < 0) {
      return setError('Points must be 0 or greater.');
    }

    await onSave({
      id: isEdit && !isDuplicating ? state.session?.id : undefined,
      date,
      start_time: startTime,
      end_time: endTime,
      slot_type_id: slotTypeId || null,
      subject_id: subjectId,
      status_id: statusId,
      points: parsedPts,
      note,
      isDuplicate: isDuplicating,
    });
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleSavePayload();
  };

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/15 sm:bg-transparent"
        onPointerDown={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-hidden="true"
      />
      <div
        ref={refs.setFloating}
        style={{
          ...floatingStyles,
          visibility: isPositioned ? 'visible' : 'hidden',
        }}
        {...getFloatingProps()}
        className="z-50 w-[min(94vw,410px)] max-h-[88vh] overflow-y-auto gcal-scroll rounded-[28px] bg-[#f0f4f9] shadow-gcal-popover ring-1 ring-black/[0.04] p-4 max-sm:fixed max-sm:!left-1/2 max-sm:!top-1/2 max-sm:!-translate-x-1/2 max-sm:!-translate-y-1/2 max-sm:!transform"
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
              <p className="text-[11px] font-medium text-[#0b8043] mt-0.5">
                Creating a copy — original stays unchanged
              </p>
            )}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {state.mode === 'edit' && state.session && !isDuplicating && (
              <button
                type="button"
                onClick={async () => {
                  await onDelete(state.session!.id);
                  onClose();
                }}
                title="Delete session"
                aria-label="Delete session"
                className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-red-100 hover:text-red-700 transition-colors"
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
          {/* Date & Slot Type Preset */}
          <div className="grid grid-cols-2 gap-2">
            <div className="min-w-0">
              <label className="block text-[11px] font-medium text-gcal-textMuted mb-1">
                Date
              </label>
              <input
                type="date"
                value={date}
                onChange={(e) => handleDateChange(e.target.value)}
                className="w-full min-w-0 h-9 px-2.5 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
              />
            </div>

            <div className="min-w-0">
              <label className="block text-[11px] font-medium text-gcal-textMuted mb-1">
                Slot preset
              </label>
              <select
                value={slotTypeId}
                onChange={(e) => handleSlotChange(e.target.value)}
                className="w-full min-w-0 h-9 px-2 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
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
                className="w-full min-w-0 h-9 px-2.5 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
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
                className="w-full min-w-0 h-9 px-2.5 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
              />
            </div>
          </div>

          {/* Subject selector + Inline Add */}
          <div className="bg-white rounded-xl p-2.5 border border-gcal-borderLight space-y-2">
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
                className="w-3 h-3 rounded-full shrink-0 ring-1 ring-black/10"
                style={{
                  backgroundColor:
                    subjects.find((s) => s.id === subjectId)?.color ??
                    DEFAULT_SUBJECT_COLOR,
                }}
              />
              <select
                value={subjectId}
                onChange={(e) => handleSubjectChange(e.target.value)}
                className="flex-1 h-9 px-2.5 rounded-lg border border-gcal-border bg-gcal-shell text-[13px] focus:outline-none focus:border-gcal-blue"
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
                    className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-gcal-border bg-white text-[12px] focus:outline-none focus:border-gcal-blue"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateSubjectInline()}
                    className="h-8 px-2.5 rounded-lg bg-gcal-blue text-white text-[12px] font-medium"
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
          <div className="bg-white rounded-xl p-2.5 border border-gcal-borderLight space-y-2">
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
              <p className="text-[12px] text-gcal-textSubtle">
                No statuses yet. Click &ldquo;+ New status&rdquo; to create labels like P, AB, DL, or H.
              </p>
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
                          ? 'ring-2 ring-offset-1 ring-gcal-blue scale-[1.02]'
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
                    className="h-8 px-2 rounded-lg border border-gcal-border bg-white text-[12px] focus:outline-none focus:border-gcal-blue"
                  />
                  <select
                    value={newStatusCategory}
                    onChange={(e) => {
                      const cat = e.target.value as StatusCategory;
                      setNewStatusCategory(cat);
                      setNewStatusColor(CATEGORY_DEFAULT_COLOR[cat]);
                    }}
                    className="h-8 px-1.5 rounded-lg border border-gcal-border bg-white text-[12px] focus:outline-none focus:border-gcal-blue"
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
                    className="h-7 px-2.5 rounded-lg bg-gcal-blue text-white text-[12px] font-medium shrink-0"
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
          <div className="bg-white rounded-xl p-2.5 border border-gcal-borderLight">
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
                        : 'bg-white text-gcal-textMuted'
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
                        : 'bg-white text-gcal-textMuted'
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
                className="w-24 h-8 px-2.5 rounded-lg border border-gcal-border bg-gcal-shell text-[13px] font-medium tabular-nums focus:outline-none focus:border-gcal-blue"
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
              className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
            />
          </div>

          {error && <p className="text-[12px] text-red-600 font-medium">{error}</p>}

          <div className="flex items-center justify-between gap-2 pt-1">
            <div>
              {isEdit && !isDuplicating && (
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setIsDuplicating(true);
                  }}
                  title="Duplicate this session"
                  className="h-9 px-3 rounded-full border border-gcal-border bg-white hover:bg-gcal-hover text-[13px] font-medium text-gcal-text inline-flex items-center gap-1.5 transition-colors"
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
                className="h-9 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-white text-[13px] font-medium transition-colors"
              >
                {isDuplicating ? 'Save copy' : 'Save'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </>
  );
}

