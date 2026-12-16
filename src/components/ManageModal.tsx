import { useEffect, useState } from 'react';
import { Pencil, Plus, Trash2, X } from 'lucide-react';
import type {
  AppSettings,
  SlotType,
  Status,
  StatusCategory,
  Subject,
  WeightingMode,
} from '../types';
import {
  CATEGORY_DEFAULT_COLOR,
  CATEGORY_META,
  DEFAULT_SUBJECT_COLOR,
  getReadableTextColor,
  pickNextSubjectColor,
  STATUS_SWATCHES,
  SUBJECT_SWATCHES,
} from '../utils/colors';
import { computeDefaultPoints, computeDurationHours } from '../utils/time';
import { ColorSwatchPicker } from './ColorSwatchPicker';

export type ManageTab = 'slots' | 'statuses' | 'subjects' | 'preferences';

interface ManageModalProps {
  open: boolean;
  initialTab: ManageTab;
  subjects: Subject[];
  statuses: Status[];
  slotTypes: SlotType[];
  settings: AppSettings;
  onClose: () => void;
  onSaveSlotType: (input: Omit<SlotType, 'id' | 'created_at'> & { id?: string }) => Promise<unknown>;
  onDeleteSlotType: (id: string) => Promise<void>;
  onSaveStatus: (input: Omit<Status, 'id' | 'created_at'> & { id?: string }) => Promise<unknown>;
  onDeleteStatus: (id: string) => Promise<void>;
  onAddSubject: (name: string, color?: string) => Promise<unknown>;
  onRenameSubject: (id: string, name: string) => Promise<void>;
  onUpdateSubjectColor: (id: string, color: string) => Promise<void>;
  onDeleteSubject: (id: string) => Promise<void>;
  onRequestDisableSubject: (subject: Subject) => void;
  onEnableSubject: (subject: Subject) => Promise<void>;
  onUpdateSettings: (patch: Partial<AppSettings>) => Promise<void>;
}

export function ManageModal({
  open,
  initialTab,
  subjects,
  statuses,
  slotTypes,
  settings,
  onClose,
  onSaveSlotType,
  onDeleteSlotType,
  onSaveStatus,
  onDeleteStatus,
  onAddSubject,
  onRenameSubject,
  onUpdateSubjectColor,
  onDeleteSubject,
  onRequestDisableSubject,
  onEnableSubject,
  onUpdateSettings,
}: ManageModalProps) {
  const [tab, setTab] = useState<ManageTab>(initialTab);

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

  // Subject form state
  const [newSubj, setNewSubj] = useState('');
  const [newSubjColor, setNewSubjColor] = useState<string>(() =>
    pickNextSubjectColor(subjects, '', statuses)
  );
  const [editingSubjId, setEditingSubjId] = useState<string | null>(null);
  const [editingSubjName, setEditingSubjName] = useState('');
  const [colorPickerSubjId, setColorPickerSubjId] = useState<string | null>(null);

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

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
  };

  const handleSaveStatusSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusLabel.trim()) return;
    await onSaveStatus({
      id: editingStatusId,
      label: statusLabel.trim(),
      category: statusCategory,
      color: statusColor,
    });
    resetStatusForm();
  };

  const tabs: { id: ManageTab; label: string }[] = [
    { id: 'slots', label: 'Slot Types' },
    { id: 'statuses', label: 'Statuses' },
    { id: 'subjects', label: 'Subjects' },
    { id: 'preferences', label: 'Timeline & Target' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-[28px] bg-white shadow-gcal-popover ring-1 ring-black/[0.04] overflow-hidden"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 pt-4 pb-3 border-b border-gcal-border flex items-center justify-between">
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
        <div className="px-5 pt-2 border-b border-gcal-border flex gap-1 overflow-x-auto bg-gcal-shell/60">
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 text-[13px] font-medium border-b-2 transition-colors whitespace-nowrap ${
                tab === t.id
                  ? 'border-gcal-blue text-gcal-blue'
                  : 'border-transparent text-gcal-textMuted hover:text-gcal-text'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto gcal-scroll p-5 space-y-5">
          {/* SLOT TYPES TAB */}
          {tab === 'slots' && (
            <>
              <form
                onSubmit={handleSaveSlot}
                className="p-4 rounded-2xl bg-gcal-surfaceAlt/70 border border-gcal-borderLight space-y-3"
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

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <input
                    type="text"
                    value={slotName}
                    onChange={(e) => setSlotName(e.target.value)}
                    placeholder="e.g. Lab 8:15–10:15"
                    className="sm:col-span-2 h-9 px-3 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
                  />
                  <input
                    type="time"
                    value={slotStart}
                    onChange={(e) => setSlotStart(e.target.value)}
                    className="h-9 px-2.5 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
                  />
                  <input
                    type="time"
                    value={slotEnd}
                    onChange={(e) => setSlotEnd(e.target.value)}
                    className="h-9 px-2.5 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[12px]">
                    <span className="text-gcal-textMuted">Weighting rule:</span>
                    <button
                      type="button"
                      onClick={() => setSlotMode('FIXED')}
                      className={`px-2.5 py-1 rounded-full border text-[12px] ${
                        slotMode === 'FIXED'
                          ? 'bg-gcal-blueTint border-gcal-blue text-gcal-blue font-medium'
                          : 'bg-white border-gcal-border text-gcal-textMuted'
                      }`}
                    >
                      Fixed = 1 pt (Lab)
                    </button>
                    <button
                      type="button"
                      onClick={() => setSlotMode('PER_HOUR')}
                      className={`px-2.5 py-1 rounded-full border text-[12px] ${
                        slotMode === 'PER_HOUR'
                          ? 'bg-gcal-blueTint border-gcal-blue text-gcal-blue font-medium'
                          : 'bg-white border-gcal-border text-gcal-textMuted'
                      }`}
                    >
                      Per hour (1 pt/hr)
                    </button>
                    <span className="text-[11px] text-gcal-textSubtle">
                      Default: {computeDefaultPoints(slotMode, slotStart, slotEnd)} pt
                    </span>
                  </div>

                  <button
                    type="submit"
                    className="h-9 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-white text-[13px] font-medium inline-flex items-center gap-1"
                  >
                    <Plus className="w-4 h-4" />
                    {editingSlotId ? 'Update slot' : 'Add slot'}
                  </button>
                </div>
                {slotError && <p className="text-[12px] text-red-600">{slotError}</p>}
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
                      className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-gcal-borderLight bg-white"
                    >
                      <div>
                        <div className="text-[14px] font-medium text-gcal-text">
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
                      <div className="flex items-center gap-1">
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
                          className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-red-50 hover:text-red-600"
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
                    onChange={(e) => setStatusLabel(e.target.value)}
                    placeholder="Label (e.g. P, AB, DL, H, AAI-PR)"
                    className="h-9 px-3 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
                  />
                  <select
                    value={statusCategory}
                    onChange={(e) => {
                      const cat = e.target.value as StatusCategory;
                      setStatusCategory(cat);
                      if (!editingStatusId) setStatusColor(CATEGORY_DEFAULT_COLOR[cat]);
                    }}
                    className="h-9 px-2.5 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
                  >
                    <option value="ATTENDED">Attended (numerator + denominator)</option>
                    <option value="HELD_NOT_ATTENDED">Held · Not Attended (denominator only)</option>
                    <option value="EXCLUDED">Excluded (neither)</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <ColorSwatchPicker
                    swatches={STATUS_SWATCHES}
                    value={statusColor}
                    onChange={setStatusColor}
                  />

                  <button
                    type="submit"
                    className="h-9 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-white text-[13px] font-medium inline-flex items-center gap-1"
                  >
                    <Plus className="w-4 h-4" />
                    {editingStatusId ? 'Update status' : 'Add status'}
                  </button>
                </div>
              </form>

              <div className="space-y-2">
                {statuses.length === 0 ? (
                  <p className="text-[13px] text-gcal-textSubtle text-center py-6">
                    No statuses defined yet. Add your own free-form status labels above.
                  </p>
                ) : (
                  statuses.map((st) => (
                    <div
                      key={st.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-gcal-borderLight bg-white"
                    >
                      <div className="flex items-center gap-3">
                        <span
                          className="px-2.5 py-1 rounded-md text-[12px] font-semibold"
                          style={{
                            backgroundColor: st.color,
                            color: getReadableTextColor(st.color),
                          }}
                        >
                          {st.label}
                        </span>
                        <div>
                          <div className="text-[13px] font-medium text-gcal-text">
                            {CATEGORY_META[st.category].label}
                          </div>
                          <div className="text-[11px] text-gcal-textSubtle">
                            {CATEGORY_META[st.category].shortDesc}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingStatusId(st.id);
                            setStatusLabel(st.label);
                            setStatusCategory(st.category);
                            setStatusColor(st.color);
                          }}
                          className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
                          aria-label={`Edit ${st.label}`}
                        >
                          <Pencil className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void onDeleteStatus(st.id)}
                          className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-red-50 hover:text-red-600"
                          aria-label={`Delete ${st.label}`}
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

          {/* SUBJECTS TAB */}
          {tab === 'subjects' && (
            <>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newSubj.trim()) return;
                  await onAddSubject(newSubj.trim(), newSubjColor);
                  setNewSubj('');
                  setNewSubjColor(pickNextSubjectColor(subjects, '', statuses));
                }}
                className="p-4 rounded-2xl bg-gcal-surfaceAlt/70 border border-gcal-borderLight space-y-2.5"
              >
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newSubj}
                    onChange={(e) => {
                      const val = e.target.value;
                      setNewSubj(val);
                      setNewSubjColor(pickNextSubjectColor(subjects, val, statuses));
                    }}
                    placeholder="New subject name (e.g. DBMS, DBMS Lab)"
                    className="flex-1 h-10 px-3 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
                  />
                  <button
                    type="submit"
                    className="h-10 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-white text-[13px] font-medium inline-flex items-center gap-1"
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

              <div className="space-y-2">
                {subjects.length === 0 ? (
                  <p className="text-[13px] text-gcal-textSubtle text-center py-6">
                    No subjects created yet.
                  </p>
                ) : (
                  subjects.map((subj) => {
                    const subjColor = subj.color || DEFAULT_SUBJECT_COLOR;
                    const showPalette = colorPickerSubjId === subj.id;
                    return (
                      <div
                        key={subj.id}
                        className="px-4 py-2.5 rounded-xl border border-gcal-borderLight bg-white space-y-2"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              setColorPickerSubjId((cur) =>
                                cur === subj.id ? null : subj.id
                              )
                            }
                            title="Change subject color"
                            aria-label={`Change color for ${subj.name}`}
                            className="w-4 h-4 rounded-full shrink-0 ring-1 ring-black/10 hover:scale-110 transition-transform"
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
                                  className="h-8 px-2.5 rounded-lg border border-gcal-blue text-[13px] flex-1"
                                />
                                <button
                                  type="submit"
                                  className="h-8 px-3 rounded-lg bg-gcal-blue text-white text-[12px]"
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

                          <div className="flex items-center gap-1.5 shrink-0">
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
                              className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-red-50 hover:text-red-600"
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
                  })
                )}
              </div>
            </>
          )}

          {/* PREFERENCES TAB */}
          {tab === 'preferences' && (
            <div className="space-y-4">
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
                    className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-white text-[13px]"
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
                    className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-white text-[13px]"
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
                    className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-white text-[13px]"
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
                    className="w-full h-9 px-3 rounded-xl border border-gcal-border bg-white text-[13px]"
                  >
                    <option value={0}>Sunday (Google Calendar default)</option>
                    <option value={1}>Monday</option>
                  </select>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

