import { useMemo, useState } from 'react';
import {
  CalendarDays,
  CalendarPlus,
  Check,
  Compass,
  Download,
  LayoutTemplate,
  X,
} from 'lucide-react';
import { pickNextSubjectColor } from '../utils/colors';
import {
  ATTENDANCE_PRESET_TEMPLATES,
  downloadPresetTemplate,
  SEM8_TEMPLATE_ID,
} from '../utils/presetTemplates';
import {
  STARTER_STATUS_PRESETS,
  STARTER_SUBJECT_PRESETS,
} from '../utils/starterTemplate';

interface OnboardingWelcomeCardProps {
  open: boolean;
  variant?: 'initial' | 'post-tour';
  onApplyStarter: (selection: {
    subjectKeys: string[];
    statusKeys: string[];
  }) => Promise<void>;
  onApplyPresetTemplate?: (
    templateId: string,
    options: { includeSessions: boolean }
  ) => Promise<void>;
  onStartTour: () => void;
  onDismissBlank: () => void;
}

export function OnboardingWelcomeCard({
  open,
  variant = 'initial',
  onApplyStarter,
  onApplyPresetTemplate,
  onStartTour,
  onDismissBlank,
}: OnboardingWelcomeCardProps) {
  const isPostTour = variant === 'post-tour';
  const [setupTab, setSetupTab] = useState<'starter' | 'preset'>('starter');
  const [selectedPresetId, setSelectedPresetId] = useState<string>(SEM8_TEMPLATE_ID);
  const [includeSampleSessions, setIncludeSampleSessions] = useState(true);
  const [selectedSubjects, setSelectedSubjects] = useState<string[]>(() =>
    STARTER_SUBJECT_PRESETS.map((s) => s.key)
  );
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>(() =>
    STARTER_STATUS_PRESETS.map((s) => s.key)
  );
  const [applying, setApplying] = useState(false);

  const activePreset =
    ATTENDANCE_PRESET_TEMPLATES.find((t) => t.id === selectedPresetId) ??
    ATTENDANCE_PRESET_TEMPLATES[0];

  const previewSubjectColors = useMemo(() => {
    const colorMap = new Map<string, string>();
    const pool: { name: string; color: string }[] = [];
    for (const preset of STARTER_SUBJECT_PRESETS) {
      const hex = pickNextSubjectColor(pool, preset.name, [...STARTER_STATUS_PRESETS]);
      colorMap.set(preset.key, hex);
      pool.push({ name: preset.name, color: hex });
    }
    return colorMap;
  }, []);

  if (!open) return null;

  const toggleSubject = (key: string) => {
    setSelectedSubjects((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleStatus = (key: string) => {
    setSelectedStatuses((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectedCount = selectedSubjects.length + selectedStatuses.length;
  const isPresetMode = Boolean(onApplyPresetTemplate && activePreset && setupTab === 'preset');

  const handleApply = async () => {
    if (applying) return;
    if (isPresetMode && activePreset && onApplyPresetTemplate) {
      setApplying(true);
      try {
        await onApplyPresetTemplate(activePreset.id, {
          includeSessions: includeSampleSessions,
        });
      } finally {
        setApplying(false);
      }
      return;
    }
    if (selectedCount === 0) return;
    setApplying(true);
    try {
      await onApplyStarter({
        subjectKeys: selectedSubjects,
        statusKeys: selectedStatuses,
      });
    } finally {
      setApplying(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/20 dark:bg-black/55"
      onClick={onDismissBlank}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-welcome-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto gcal-scroll rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.06] dark:ring-white/10 p-5 sm:p-6 space-y-5"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gcal-blueTint text-gcal-blue flex items-center justify-center shrink-0">
              <CalendarDays className="w-5 h-5" />
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-gcal-blue mb-0.5">
                {isPostTour ? 'Tour complete' : 'Quick Start'}
              </div>
              <h2
                id="onboarding-welcome-title"
                className="text-[19px] font-medium text-gcal-text leading-snug"
              >
                {isPostTour
                  ? 'How would you like to start?'
                  : 'Welcome to Dayroll'}
              </h2>
              <p className="text-[13px] text-gcal-textMuted mt-1 leading-relaxed">
                {isPostTour
                  ? 'That was sample demo data — your real calendar is still clean. Pick the Quick starter or a preset template below, or start with a blank canvas.'
                  : 'Your calendar starts blank so empty slots never affect your percentage. Load a simple starter setup in one click, or start from scratch.'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismissBlank}
            aria-label="Start with blank canvas"
            title="Start with blank canvas (Esc)"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 3-step micro overview (initial welcome only) */}
        {!isPostTour && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[12px]">
            {[
              { num: '1', text: 'Pick subjects & statuses' },
              { num: '2', text: 'Tap, click, or drag to log' },
              { num: '3', text: 'Track % & target buffer' },
            ].map((step) => (
              <div
                key={step.num}
                className="flex items-center gap-2 px-3 py-2 rounded-xl bg-gcal-shell/80 border border-gcal-borderLight text-gcal-textMuted"
              >
                <span className="w-5 h-5 rounded-full bg-gcal-blueTint text-gcal-blue text-[11px] font-semibold flex items-center justify-center shrink-0">
                  {step.num}
                </span>
                <span className="leading-tight">{step.text}</span>
              </div>
            ))}
          </div>
        )}

        {/* Starter / Template Selector */}
        <div className="rounded-2xl bg-gcal-surfaceAlt/70 border border-gcal-borderLight p-4 space-y-3.5">
          {onApplyPresetTemplate && activePreset && (
            <div
              role="tablist"
              aria-label="Setup template option"
              className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-gcal-shell/80 border border-gcal-borderLight"
            >
              <button
                type="button"
                role="tab"
                aria-selected={setupTab === 'starter'}
                onClick={() => setSetupTab('starter')}
                className={`h-8 px-2.5 rounded-lg text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                  setupTab === 'starter'
                    ? 'bg-gcal-surface text-gcal-text shadow-xs border border-gcal-borderLight'
                    : 'text-gcal-textMuted hover:text-gcal-text'
                }`}
              >
                <CalendarPlus className="w-3.5 h-3.5 text-gcal-blue shrink-0" />
                <span>Quick starter</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={setupTab === 'preset'}
                onClick={() => setSetupTab('preset')}
                className={`h-8 px-2.5 rounded-lg text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                  setupTab === 'preset'
                    ? 'bg-gcal-surface text-gcal-text shadow-xs border border-gcal-borderLight'
                    : 'text-gcal-textMuted hover:text-gcal-text'
                }`}
              >
                <LayoutTemplate className="w-3.5 h-3.5 text-gcal-blue shrink-0" />
                <span>{activePreset.shortName}</span>
              </button>
            </div>
          )}

          {isPresetMode && activePreset ? (
            <div className="space-y-3">
              {ATTENDANCE_PRESET_TEMPLATES.length > 1 && (
                <select
                  aria-label="Select template"
                  value={activePreset.id}
                  onChange={(e) => setSelectedPresetId(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-lg border border-gcal-border bg-gcal-surface text-[12px] text-gcal-text"
                >
                  {ATTENDANCE_PRESET_TEMPLATES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}

              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[13px] font-medium text-gcal-text">
                    {activePreset.name}
                  </div>
                  <p className="text-[11px] text-gcal-textSubtle mt-0.5 leading-snug">
                    {activePreset.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadPresetTemplate(activePreset, {
                      includeSessions: includeSampleSessions,
                    })
                  }
                  title="Download template JSON"
                  className="h-7 px-2.5 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[11px] font-medium text-gcal-textMuted inline-flex items-center gap-1 shrink-0 transition-colors"
                >
                  <Download className="w-3 h-3 text-gcal-blue" />
                  <span>JSON</span>
                </button>
              </div>

              <div>
                <div className="text-[11px] font-medium text-gcal-textMuted mb-1.5">
                  Subjects ({activePreset.payload.subjects.length})
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {activePreset.payload.subjects.map((subj) => (
                    <span
                      key={subj.id}
                      className="h-7 px-2.5 rounded-full bg-gcal-surface border border-gcal-borderLight text-[12px] font-medium text-gcal-text inline-flex items-center gap-1.5"
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: subj.color }}
                      />
                      <span>{subj.name}</span>
                    </span>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 border-t border-gcal-borderLight">
                <div>
                  <div className="text-[11px] font-medium text-gcal-textMuted mb-1">
                    Slot presets ({activePreset.payload.slotTypes.length})
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {activePreset.payload.slotTypes.map((slot) => (
                      <span
                        key={slot.id}
                        className="px-2 py-0.5 rounded-md bg-gcal-surface border border-gcal-borderLight text-[11px] text-gcal-textMuted tabular-nums"
                      >
                        {slot.name} ({slot.start_time})
                      </span>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-medium text-gcal-textMuted mb-1">
                    Semesters ({activePreset.payload.semesters?.length ?? 0}) &amp; Statuses
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {(activePreset.payload.semesters ?? []).map((sem) => (
                      <span
                        key={sem.id}
                        className="px-2 py-0.5 rounded-md bg-gcal-surface border border-gcal-borderLight text-[11px] text-gcal-text"
                      >
                        {sem.name}
                      </span>
                    ))}
                    {activePreset.payload.statuses.map((st) => (
                      <span
                        key={st.id}
                        className="px-2 py-0.5 rounded-md bg-gcal-surface border border-gcal-borderLight text-[11px] text-gcal-text inline-flex items-center gap-1"
                      >
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ backgroundColor: st.color }}
                        />
                        {st.label}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <label className="pt-2 border-t border-gcal-borderLight flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeSampleSessions}
                  onChange={(e) => setIncludeSampleSessions(e.target.checked)}
                  className="w-4 h-4 rounded accent-gcal-blue"
                />
                <span className="text-[12px] text-gcal-text">
                  Include {activePreset.payload.sessions.length} sample sessions
                  <span className="text-gcal-textSubtle">
                    {' '}
                    (uncheck for empty schedule)
                  </span>
                </span>
              </label>
            </div>
          ) : (
            <>
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[12px] font-medium text-gcal-text">
                    Starter subjects
                  </span>
                  <span className="text-[11px] text-gcal-textSubtle">
                    Editable &amp; recolorable anytime
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {STARTER_SUBJECT_PRESETS.map((subj) => {
                    const selected = selectedSubjects.includes(subj.key);
                    const swatch = previewSubjectColors.get(subj.key) ?? '#1a73e8';
                    return (
                      <button
                        key={subj.key}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleSubject(subj.key)}
                        className={`h-8 px-3 rounded-full text-[13px] font-medium inline-flex items-center gap-2 border transition-colors ${
                          selected
                            ? 'bg-gcal-surface border-gcal-blue text-gcal-text ring-1 ring-gcal-blue/30'
                            : 'bg-gcal-shell/60 border-gcal-border text-gcal-textSubtle opacity-75 hover:opacity-100'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: swatch }}
                        />
                        <span>{subj.name}</span>
                        {selected && <Check className="w-3.5 h-3.5 text-gcal-blue" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="pt-2 border-t border-gcal-borderLight">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[12px] font-medium text-gcal-text">
                    Starter statuses
                  </span>
                  <span className="text-[11px] text-gcal-textSubtle">
                    Off is Excluded by default
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {STARTER_STATUS_PRESETS.map((st) => {
                    const selected = selectedStatuses.includes(st.key);
                    return (
                      <button
                        key={st.key}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => toggleStatus(st.key)}
                        className={`text-left px-3 py-2 rounded-xl border transition-colors flex items-start justify-between gap-2 ${
                          selected
                            ? 'bg-gcal-surface border-gcal-blue ring-1 ring-gcal-blue/30'
                            : 'bg-gcal-shell/60 border-gcal-border opacity-75 hover:opacity-100'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: st.color }}
                            />
                            <span className="text-[13px] font-medium text-gcal-text truncate">
                              {st.label}
                            </span>
                          </div>
                          <div className="text-[11px] text-gcal-textSubtle mt-0.5 leading-snug">
                            {st.category === 'ATTENDED'
                              ? 'Attended'
                              : st.category === 'HELD_NOT_ATTENDED'
                                ? 'Missed'
                                : 'Excluded'}
                          </div>
                        </div>
                        {selected && (
                          <Check className="w-3.5 h-3.5 text-gcal-blue shrink-0 mt-0.5" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="space-y-2.5 pt-1">
          <button
            type="button"
            disabled={applying}
            onClick={onDismissBlank}
            className="w-full h-10 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright disabled:opacity-50 disabled:pointer-events-none text-gcal-onBlue text-[13px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            <span>{isPostTour ? 'Start with blank canvas' : 'Start blank'}</span>
          </button>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              disabled={(!isPresetMode && selectedCount === 0) || applying}
              onClick={() => void handleApply()}
              className="h-9 px-3 rounded-full text-[13px] font-medium text-gcal-textMuted hover:bg-gcal-hover disabled:opacity-50 disabled:pointer-events-none inline-flex items-center gap-1.5 transition-colors shrink-0"
            >
              {isPresetMode ? (
                <LayoutTemplate className="w-4 h-4 shrink-0" />
              ) : (
                <CalendarPlus className="w-4 h-4 shrink-0" />
              )}
              <span>
                {applying
                  ? 'Loading…'
                  : isPresetMode && activePreset
                    ? `Use ${activePreset.shortName}`
                    : selectedCount > 0
                      ? `Use starter setup (${selectedCount})`
                      : 'Select items above'}
              </span>
            </button>

            <button
              type="button"
              onClick={onStartTour}
              className="h-9 px-3.5 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[13px] font-medium text-gcal-text inline-flex items-center gap-1.5 transition-colors shrink-0"
            >
              <Compass className="w-4 h-4 text-gcal-blue" />
              <span>{isPostTour ? 'Replay tour' : 'Take quick tour'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
