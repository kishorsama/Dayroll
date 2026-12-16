import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  MoreVertical,
  Plus,
  SlidersHorizontal,
} from 'lucide-react';
import type { Status, Subject } from '../types';
import type { AttendanceSummary } from '../utils/attendance';
import { formatPercentage, formatPoints } from '../utils/attendance';
import {
  DEFAULT_SUBJECT_COLOR,
  getReadableTextColor,
  SUBJECT_SWATCHES,
} from '../utils/colors';
import { ColorSwatchPicker } from './ColorSwatchPicker';
import { MiniCalendar } from './MiniCalendar';

interface SidebarProps {
  open: boolean;
  anchorDate: Date;
  todayStr: string;
  weekStartsOn: 0 | 1;
  targetPercentage: number;
  subjects: Subject[];
  statuses: Status[];
  summary: AttendanceSummary;
  onCloseMobile: () => void;
  onSelectDate: (date: Date) => void;
  onQuickCreate: () => void;
  onAddSubject: (name: string) => Promise<void>;
  onUpdateSubjectColor: (subjectId: string, color: string) => Promise<void>;
  onRequestDisableSubject: (subject: Subject) => void;
  onEnableSubject: (subject: Subject) => Promise<void>;
  onOpenManageTab: (tab: 'slots' | 'statuses' | 'subjects' | 'preferences') => void;
}

export function Sidebar({
  open,
  anchorDate,
  todayStr,
  weekStartsOn,
  targetPercentage,
  subjects,
  statuses,
  summary,
  onCloseMobile,
  onSelectDate,
  onQuickCreate,
  onAddSubject,
  onUpdateSubjectColor,
  onRequestDisableSubject,
  onEnableSubject,
  onOpenManageTab,
}: SidebarProps) {
  const [subjectsExpanded, setSubjectsExpanded] = useState(true);
  const [statusesExpanded, setStatusesExpanded] = useState(true);
  const [addingSubject, setAddingSubject] = useState(false);
  const [newSubjectName, setNewSubjectName] = useState('');
  const [colorMenuSubjectId, setColorMenuSubjectId] = useState<string | null>(null);

  if (!open) return null;

  const overallPct = summary.overall.percentage;
  const isHealthy = overallPct !== null && overallPct >= targetPercentage;

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSubjectName.trim();
    if (!trimmed) return;
    await onAddSubject(trimmed);
    setNewSubjectName('');
    setAddingSubject(false);
  };

  const sidebarBody = (
    <div className="w-[256px] h-full flex flex-col bg-gcal-shell px-3 pb-4 overflow-y-auto gcal-scroll select-none">
      {/* Google Calendar "+ Create" M3 pill FAB */}
      <div className="pt-1 pb-4">
        <button
          type="button"
          onClick={() => {
            onQuickCreate();
            onCloseMobile();
          }}
          title="Log session (c)"
          className="h-14 pl-4 pr-6 rounded-2xl bg-white hover:bg-[#edf2fa] shadow-gcal-fab text-[14px] font-medium text-gcal-text inline-flex items-center gap-3 transition-all active:scale-[0.98]"
        >
          <Plus className="w-6 h-6 text-gcal-blueBright" />
          <span>Log session</span>
        </button>
      </div>

      {/* Mini Month Calendar */}
      <div className="mb-4">
        <MiniCalendar
          anchorDate={anchorDate}
          todayStr={todayStr}
          weekStartsOn={weekStartsOn}
          onSelectDate={(d) => {
            onSelectDate(d);
            onCloseMobile();
          }}
        />
      </div>

      {/* Compact Overall Summary (occupies the world-clock slot in GCal) */}
      <div className="mx-1 mb-4 px-3 py-2.5 rounded-xl bg-white border border-gcal-borderLight">
        <div className="flex items-center justify-between text-[12px] text-gcal-textMuted mb-1">
          <span>Overall attendance</span>
          <span className="text-[11px] text-gcal-textSubtle">
            Target {targetPercentage}%
          </span>
        </div>
        <div className="flex items-baseline justify-between">
          <span
            className={`text-[20px] font-semibold tabular-nums ${
              overallPct === null
                ? 'text-gcal-textSubtle'
                : isHealthy
                  ? 'text-[#0b8043]'
                  : 'text-[#d50000]'
            }`}
          >
            {formatPercentage(overallPct)}
          </span>
          <span className="text-[12px] text-gcal-textMuted tabular-nums">
            {formatPoints(summary.overall.attendedPoints)} /{' '}
            {formatPoints(summary.overall.heldPoints)} pts
          </span>
        </div>
      </div>

      {/* My Subjects (replaces "My calendars") */}
      <div className="mb-3">
        <div className="flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-gcal-hover/60">
          <button
            type="button"
            onClick={() => setSubjectsExpanded((v) => !v)}
            className="flex items-center gap-2 text-[13px] font-medium text-gcal-text flex-1 text-left"
          >
            <span>Subjects</span>
            {subjectsExpanded ? (
              <ChevronUp className="w-4 h-4 text-gcal-textMuted" />
            ) : (
              <ChevronDown className="w-4 h-4 text-gcal-textMuted" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              setSubjectsExpanded(true);
              setAddingSubject((v) => !v);
            }}
            title="Add subject"
            aria-label="Add subject"
            className="w-6 h-6 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        {subjectsExpanded && (
          <div className="mt-1 space-y-0.5">
            {addingSubject && (
              <form onSubmit={handleCreateSubject} className="px-2 py-1.5 flex gap-1.5">
                <input
                  type="text"
                  autoFocus
                  value={newSubjectName}
                  onChange={(e) => setNewSubjectName(e.target.value)}
                  placeholder="Subject name..."
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
                />
                <button
                  type="submit"
                  className="h-8 px-2.5 rounded-lg bg-gcal-blue text-white text-[12px] font-medium hover:bg-gcal-blueBright"
                >
                  Add
                </button>
              </form>
            )}

            {subjects.length === 0 && !addingSubject && (
              <p className="px-2 py-1.5 text-[12px] text-gcal-textSubtle">
                No subjects yet. Click + to add one.
              </p>
            )}

            {subjects.map((subject) => {
              const stat = summary.subjectMap.get(subject.id);
              const isDisabled = subject.disabled_mode !== 'none';
              const pct = stat?.percentage ?? null;
              const subjColor = subject.color || DEFAULT_SUBJECT_COLOR;
              const checkTextColor = getReadableTextColor(subjColor);
              const isColorMenuOpen = colorMenuSubjectId === subject.id;

              return (
                <div key={subject.id} className="rounded-lg">
                  <div className="group flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg hover:bg-gcal-hover/70 text-[13px]">
                    <button
                      type="button"
                      onClick={() => {
                        if (isDisabled) {
                          void onEnableSubject(subject);
                        } else {
                          onRequestDisableSubject(subject);
                        }
                      }}
                      title={
                        isDisabled
                          ? 'Click to re-enable subject'
                          : 'Click to exclude all history (disable)'
                      }
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left"
                    >
                      <span
                        className="w-4 h-4 rounded-[4px] flex items-center justify-center shrink-0 transition-colors"
                        style={
                          !isDisabled
                            ? { backgroundColor: subjColor, color: checkTextColor }
                            : {
                                border: `2px solid ${subjColor}`,
                                backgroundColor: 'transparent',
                              }
                        }
                      >
                        {!isDisabled && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div
                          className={`truncate ${
                            isDisabled
                              ? 'line-through text-gcal-textSubtle'
                              : 'text-gcal-text'
                          }`}
                        >
                          {subject.name}
                        </div>
                        {subject.disabled_mode === 'from_date' &&
                          subject.disabled_from && (
                            <div className="text-[10px] text-gcal-textSubtle">
                              Off ≥ {subject.disabled_from}
                            </div>
                          )}
                        {subject.disabled_mode === 'all' && (
                          <div className="text-[10px] text-gcal-textSubtle">
                            History excluded
                          </div>
                        )}
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <span
                        className={`text-[11px] font-medium tabular-nums ${
                          pct === null
                            ? 'text-gcal-textSubtle'
                            : pct >= targetPercentage
                              ? 'text-[#0b8043]'
                              : 'text-[#d50000]'
                        }`}
                      >
                        {formatPercentage(pct)}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setColorMenuSubjectId((cur) =>
                            cur === subject.id ? null : subject.id
                          )
                        }
                        title="Change subject color"
                        aria-label={`Change color for ${subject.name}`}
                        className={`w-5 h-5 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-surfaceAlt transition-opacity ${
                          isColorMenuOpen
                            ? 'opacity-100 bg-gcal-surfaceAlt'
                            : 'opacity-0 group-hover:opacity-100 focus:opacity-100'
                        }`}
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isColorMenuOpen && (
                    <div className="mx-2 mb-1.5 mt-0.5 p-2 rounded-xl bg-white border border-gcal-borderLight shadow-sm">
                      <ColorSwatchPicker
                        swatches={SUBJECT_SWATCHES}
                        value={subjColor}
                        size="sm"
                        onChange={(hex) => {
                          void onUpdateSubjectColor(subject.id, hex);
                          setColorMenuSubjectId(null);
                        }}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Statuses Legend */}
      <div className="mb-3">
        <div className="flex items-center justify-between px-2 py-1.5 rounded-lg hover:bg-gcal-hover/60">
          <button
            type="button"
            onClick={() => setStatusesExpanded((v) => !v)}
            className="flex items-center gap-2 text-[13px] font-medium text-gcal-text flex-1 text-left"
          >
            <span>Statuses</span>
            {statusesExpanded ? (
              <ChevronUp className="w-4 h-4 text-gcal-textMuted" />
            ) : (
              <ChevronDown className="w-4 h-4 text-gcal-textMuted" />
            )}
          </button>
          <button
            type="button"
            onClick={() => onOpenManageTab('statuses')}
            title="Manage statuses"
            aria-label="Manage statuses"
            className="w-6 h-6 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
          </button>
        </div>

        {statusesExpanded && (
          <div className="mt-1 px-2 flex flex-wrap gap-1.5">
            {statuses.length === 0 ? (
              <p className="text-[12px] text-gcal-textSubtle py-1">
                No statuses yet. Add labels like P, AB, H in Settings or when logging.
              </p>
            ) : (
              statuses.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => onOpenManageTab('statuses')}
                  title={`${st.label} (${st.category})`}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white border border-gcal-borderLight text-[11px] font-medium text-gcal-text hover:bg-gcal-surfaceAlt"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: st.color }}
                  />
                  <span>{st.label}</span>
                </button>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="hidden lg:block shrink-0 h-full">{sidebarBody}</aside>

      {/* Mobile overlay drawer */}
      <div className="lg:hidden fixed inset-0 z-40 flex">
        <div
          className="fixed inset-0 bg-black/25"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
        <aside className="relative z-10 h-full bg-gcal-shell shadow-xl pt-2">
          {sidebarBody}
        </aside>
      </div>
    </>
  );
}

