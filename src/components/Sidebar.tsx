import { useState } from 'react';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Cloud,
  Compass,
  DatabaseBackup,
  Download,
  HelpCircle,
  Info,
  Laptop,
  Moon,
  MoreVertical,
  Plus,
  Settings,
  Share2,
  SlidersHorizontal,
  Smartphone,
  Sun,
  Trash2,
  Users,
} from 'lucide-react';
import type { FileSyncState } from '../db/fileSync';
import type { Semester, Status, Subject } from '../types';
import type { AttendanceSummary } from '../utils/attendance';
import { formatPercentage, formatPoints, getAttendanceGrade } from '../utils/attendance';
import {
  DEFAULT_SUBJECT_COLOR,
  getReadableTextColor,
  SUBJECT_SWATCHES,
} from '../utils/colors';
import { useTheme, type ThemePreference } from '../utils/theme';
import { isMobilePlatform } from '../utils/pwaInstall';
import {
  APP_BUILD_DATE,
  APP_VERSION_LABEL,
  APP_VERSION_SUMMARY,
} from '../utils/appVersion';
import { handleInternalLinkClick } from '../utils/appRoute';
import { formatShortDateLabel } from '../utils/time';
import { ColorSwatchPicker } from './ColorSwatchPicker';
import { MiniCalendar } from './MiniCalendar';
import { UserAvatar } from './UserAvatar';
import type { ManageTab } from './ManageModal';

interface SidebarProps {
  open: boolean;
  anchorDate: Date;
  todayStr: string;
  weekStartsOn: 0 | 1;
  targetPercentage: number;
  subjects: Subject[];
  statuses: Status[];
  semesters: Semester[];
  activeSemester: Semester | null;
  summary: AttendanceSummary;
  fileSync: FileSyncState;
  onCloseMobile: () => void;
  onSelectDate: (date: Date) => void;
  onQuickCreate: () => void;
  onAddSubject: (name: string) => Promise<void>;
  onUpdateSubjectColor: (subjectId: string, color: string) => Promise<void>;
  onRequestDisableSubject: (subject: Subject) => void;
  onEnableSubject: (subject: Subject) => Promise<void>;
  onSelectSemester: (semesterId: string | null) => void | Promise<void>;
  onOpenManageTab: (tab: ManageTab, focusSubjectId?: string) => void;
  onOpenSettings: () => void;
  onOpenBackup: () => void;
  onOpenShortcuts: () => void;
  onOpenTour: () => void;
  onOpenSyncModal: () => void;
  onOpenRooms: () => void;
  roomsBadgeCount?: number;
  onApplyStarterSubjects: () => Promise<void>;
  onApplyStarterStatuses: () => Promise<void>;
  canInstallApp?: boolean;
  hasNativeInstallPrompt?: boolean;
  onInstallApp?: () => void;
  onShareApp?: () => void;
}

export function Sidebar({
  open,
  anchorDate,
  todayStr,
  weekStartsOn,
  targetPercentage,
  subjects,
  statuses,
  semesters,
  activeSemester,
  summary,
  fileSync,
  onCloseMobile,
  onSelectDate,
  onQuickCreate,
  onAddSubject,
  onUpdateSubjectColor,
  onRequestDisableSubject,
  onEnableSubject,
  onSelectSemester,
  onOpenManageTab,
  onOpenSettings,
  onOpenBackup,
  onOpenShortcuts,
  onOpenTour,
  onOpenSyncModal,
  onOpenRooms,
  roomsBadgeCount = 0,
  onApplyStarterSubjects,
  onApplyStarterStatuses,
  canInstallApp = false,
  hasNativeInstallPrompt = false,
  onInstallApp,
  onShareApp,
}: SidebarProps) {
  const [subjectsExpanded, setSubjectsExpanded] = useState(true);
  const [statusesExpanded, setStatusesExpanded] = useState(true);
  const [addingSubject, setAddingSubject] = useState(false);
  const [newSubjectName, setNewSubjectName] = useState('');
  const [colorMenuSubjectId, setColorMenuSubjectId] = useState<string | null>(null);
  const { preference, isDark, setThemePreference } = useTheme();
  const SystemThemeIcon = isMobilePlatform() ? Smartphone : Laptop;

  if (!open) return null;

  const overallPct = summary.overall.percentage;
  const overallGrade = getAttendanceGrade(overallPct, targetPercentage, isDark);

  const handleCreateSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newSubjectName.trim();
    if (!trimmed) return;
    await onAddSubject(trimmed);
    setNewSubjectName('');
    setAddingSubject(false);
  };

  const sidebarBody = (
    <div className="w-[256px] h-full flex flex-col bg-gcal-shell px-3 pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto gcal-scroll select-none">
      {/* Google Calendar "+ Create" M3 pill FAB */}
      <div className="pt-1 pb-4">
        <button
          type="button"
          onClick={() => {
            onQuickCreate();
            onCloseMobile();
          }}
          title="Log session (c)"
          className="h-14 pl-4 pr-6 rounded-2xl bg-gcal-elevated hover:bg-gcal-hover shadow-gcal-fab border border-gcal-borderLight/60 dark:border-gcal-border text-[14px] font-medium text-gcal-text inline-flex items-center gap-3 transition-all active:scale-[0.98]"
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

      {/* Compact Overall Summary + Semester Scope */}
      <div
        data-tour="sidebar-semester"
        className="mx-1 mb-4 px-3 py-2.5 rounded-xl bg-gcal-surface border border-gcal-borderLight space-y-2"
      >
        {semesters.length > 0 ? (
          <div className="space-y-1 pb-1.5 border-b border-gcal-borderLight">
            <div className="flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-gcal-blue shrink-0" />
              <select
                aria-label="Active semester"
                value={activeSemester?.id ?? ''}
                onChange={(e) => void onSelectSemester(e.target.value || null)}
                className="flex-1 min-w-0 h-7 px-1.5 rounded-lg border border-gcal-borderLight bg-gcal-shell text-[12px] font-medium text-gcal-text focus:outline-none focus:border-gcal-blue"
              >
                <option value="">All time</option>
                {semesters.map((sem) => (
                  <option key={sem.id} value={sem.id}>
                    {sem.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => {
                  onOpenManageTab('semesters');
                  onCloseMobile();
                }}
                title="Manage semesters"
                aria-label="Manage semesters"
                className="w-6 h-6 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            {activeSemester && (
              <div className="text-[10px] text-gcal-textSubtle tabular-nums pl-5">
                {formatShortDateLabel(activeSemester.start_date)} –{' '}
                {formatShortDateLabel(activeSemester.end_date)}
              </div>
            )}
          </div>
        ) : null}

        <div>
          <div className="flex items-center justify-between text-[12px] text-gcal-textMuted mb-1">
            <span>{activeSemester ? activeSemester.name : 'Overall attendance'}</span>
            <span className="text-[11px] text-gcal-textSubtle">
              Target {targetPercentage}%
            </span>
          </div>
          <div className="flex items-baseline justify-between">
            <span
              className="text-[20px] font-semibold tabular-nums"
              style={{ color: overallGrade.textHex }}
              title={overallGrade.label}
            >
              {formatPercentage(overallPct)}
            </span>
            <span className="text-[12px] text-gcal-textMuted tabular-nums">
              {formatPoints(summary.overall.attendedPoints)} /{' '}
              {formatPoints(summary.overall.heldPoints)} pts
            </span>
          </div>
        </div>

        {semesters.length === 0 && (
          <button
            type="button"
            onClick={() => {
              onOpenManageTab('semesters');
              onCloseMobile();
            }}
            className="w-full pt-1.5 border-t border-gcal-borderLight text-[11px] font-medium text-gcal-blue hover:underline inline-flex items-center justify-center gap-1"
          >
            <Plus className="w-3 h-3" /> Track by semester
          </button>
        )}
      </div>

      {/* My Subjects (replaces "My calendars") */}
      <div data-tour="sidebar-subjects" className="mb-3">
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
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] focus:outline-none focus:border-gcal-blue"
                />
                <button
                  type="submit"
                  className="h-8 px-2.5 rounded-lg bg-gcal-blue text-gcal-onBlue text-[12px] font-medium hover:bg-gcal-blueBright"
                >
                  Add
                </button>
              </form>
            )}

            {subjects.length === 0 && !addingSubject && (
              <div className="px-2 py-1.5 space-y-1.5">
                <p className="text-[12px] text-gcal-textSubtle">
                  No subjects yet. Click + to add one.
                </p>
                <button
                  type="button"
                  onClick={() => void onApplyStarterSubjects()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-gcal-blueTint/65 hover:bg-gcal-blueTint text-gcal-blue text-[11px] font-medium transition-colors"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add DBMS, ML, IOT</span>
                </button>
              </div>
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
                        className="text-[11px] font-medium tabular-nums"
                        style={{
                          color: getAttendanceGrade(pct, targetPercentage, isDark).textHex,
                        }}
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
                        title="Subject options"
                        aria-label={`Options for ${subject.name}`}
                        className={`w-5 h-5 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-surfaceAlt transition-colors ${
                          isColorMenuOpen ? 'bg-gcal-surfaceAlt text-gcal-text' : ''
                        }`}
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {isColorMenuOpen && (
                    <div className="mx-2 mb-1.5 mt-0.5 p-2 rounded-xl bg-gcal-elevated border border-gcal-borderLight shadow-sm space-y-2">
                      <ColorSwatchPicker
                        swatches={SUBJECT_SWATCHES}
                        value={subjColor}
                        size="sm"
                        onChange={(hex) => {
                          void onUpdateSubjectColor(subject.id, hex);
                          setColorMenuSubjectId(null);
                        }}
                      />
                      <div className="pt-1.5 border-t border-gcal-borderLight">
                        <button
                          type="button"
                          onClick={() => {
                            setColorMenuSubjectId(null);
                            onOpenManageTab('subjects', subject.id);
                            onCloseMobile();
                          }}
                          className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[12px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 transition-colors text-left"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          <span>Delete subject</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Statuses Legend */}
      <div data-tour="sidebar-statuses" className="mb-3">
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
              <div className="space-y-1.5 py-1">
                <p className="text-[12px] text-gcal-textSubtle">
                  No statuses yet. Add labels like Present, Absent, Off in Settings or when logging.
                </p>
                <button
                  type="button"
                  onClick={() => void onApplyStarterStatuses()}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-gcal-blueTint/65 hover:bg-gcal-blueTint text-gcal-blue text-[11px] font-medium transition-colors"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Present, Absent, Off</span>
                </button>
              </div>
            ) : (
              statuses.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => onOpenManageTab('statuses')}
                  title={`${st.label} (${st.category})`}
                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-gcal-surface border border-gcal-borderLight text-[11px] font-medium text-gcal-text hover:bg-gcal-surfaceAlt"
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

      {/* Mobile-only settings & account actions (moved out of top bar on < 640px) */}
      <div className="sm:hidden mt-2 pt-3 border-t border-gcal-borderLight space-y-4">
        {fileSync.storage === 'cloud' && (
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onOpenSyncModal();
            }}
            className="w-full px-2.5 py-2 rounded-xl bg-gcal-surface border border-gcal-borderLight hover:bg-gcal-hover/60 flex items-center justify-between gap-2.5 text-left transition-colors"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              {fileSync.status !== 'locked' && fileSync.user ? (
                <UserAvatar user={fileSync.user} size="sm" />
              ) : (
                <span className="w-6 h-6 rounded-full bg-gcal-blueTint text-gcal-blue flex items-center justify-center shrink-0">
                  <Cloud className="w-3.5 h-3.5" />
                </span>
              )}
              <span className="min-w-0">
                <span className="block text-[13px] font-medium text-gcal-text truncate leading-tight">
                  {fileSync.status === 'locked'
                    ? 'Sign in & Sync'
                    : fileSync.user?.displayName || 'Cloud Account'}
                </span>
                <span className="block text-[10.5px] text-gcal-textSubtle truncate leading-tight mt-0.5">
                  {fileSync.status === 'locked'
                    ? 'Sync across devices'
                    : fileSync.status === 'conflict'
                      ? 'Sync conflict · Tap to resolve'
                      : fileSync.status === 'error'
                        ? 'Sync issue · Tap for details'
                        : fileSync.status === 'saving'
                          ? 'Saving to cloud…'
                          : 'Cloud synced'}
                </span>
              </span>
            </span>
            <ChevronRight className="w-4 h-4 text-gcal-textSubtle shrink-0" />
          </button>
        )}

        <div className="space-y-0.5">
          <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-gcal-textSubtle">
            Collaborate &amp; Data
          </div>
          {(
            [
              {
                label: 'Rooms & Clubs',
                subtitle: 'Sync & share with classmates',
                Icon: Users,
                onClick: onOpenRooms,
                dataTour: 'sidebar-rooms',
                badge: roomsBadgeCount,
              },
              {
                label: 'Settings',
                Icon: Settings,
                onClick: onOpenSettings,
                dataTour: 'sidebar-settings',
              },
              {
                label: 'Backup & Templates',
                Icon: DatabaseBackup,
                onClick: onOpenBackup,
                dataTour: 'sidebar-backup',
              },
            ] as Array<{
              label: string;
              subtitle?: string;
              Icon: typeof Settings;
              onClick: () => void;
              dataTour?: string;
              badge?: number;
            }>
          ).map(({ label, subtitle, Icon, onClick, dataTour, badge }) => (
            <button
              key={label}
              type="button"
              data-tour={dataTour}
              onClick={() => {
                onCloseMobile();
                onClick();
              }}
              className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2.5 text-left text-[13px] text-gcal-text hover:bg-gcal-hover/70 transition-colors"
            >
              <span
                className={`flex ${subtitle ? 'items-start' : 'items-center'} gap-2.5 min-w-0`}
              >
                <Icon
                  className={`w-4 h-4 text-gcal-textMuted shrink-0 ${
                    subtitle ? 'mt-[2px]' : ''
                  }`}
                />
                <span className="min-w-0">
                  <span className="block truncate leading-tight">{label}</span>
                  {subtitle && (
                    <span className="block text-[10.5px] text-gcal-textSubtle truncate leading-tight mt-0.5">
                      {subtitle}
                    </span>
                  )}
                </span>
              </span>
              {badge && badge > 0 ? (
                <span className="px-1.5 py-[1px] rounded-full bg-gcal-blue text-gcal-onBlue text-[10px] font-semibold tabular-nums shrink-0">
                  {badge}
                </span>
              ) : null}
            </button>
          ))}
        </div>

        <div className="space-y-0.5">
          <div className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-wider text-gcal-textSubtle">
            Preferences &amp; Help
          </div>
          <div
            role="radiogroup"
            aria-label="Theme preference"
            className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-gcal-surface border border-gcal-borderLight mb-1"
          >
            {(
              [
                {
                  id: 'system',
                  label: 'System',
                  ariaLabel: 'System theme',
                  Icon: SystemThemeIcon,
                },
                { id: 'light', label: 'Light', ariaLabel: 'Light theme', Icon: Sun },
                { id: 'dark', label: 'Dark', ariaLabel: 'Dark theme', Icon: Moon },
              ] as const
            ).map(({ id, label, ariaLabel, Icon }) => {
              const active = preference === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  aria-label={ariaLabel}
                  onClick={() => setThemePreference(id as ThemePreference)}
                  className={`h-8 px-2 rounded-lg text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-gcal-selectedBg text-gcal-selectedText'
                      : 'text-gcal-textMuted hover:bg-gcal-hover/70 hover:text-gcal-text'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </div>

          {(
            [
              { label: 'Quick app tour', Icon: Compass, onClick: onOpenTour },
              {
                label: 'Gestures & shortcuts',
                Icon: HelpCircle,
                onClick: onOpenShortcuts,
              },
            ] as const
          ).map(({ label, Icon, onClick }) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                onCloseMobile();
                onClick();
              }}
              className="w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-left text-[13px] text-gcal-text hover:bg-gcal-hover/70 transition-colors"
            >
              <Icon className="w-4 h-4 text-gcal-textMuted shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onOpenManageTab('about');
            }}
            className="w-full px-2.5 py-2 rounded-lg flex items-center justify-between gap-2 text-left text-[13px] text-gcal-text hover:bg-gcal-hover/70 transition-colors"
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Info className="w-4 h-4 text-gcal-textMuted shrink-0" />
              <span className="truncate">App info &amp; version</span>
            </span>
            <span className="px-1.5 py-0.5 rounded bg-gcal-surface border border-gcal-borderLight font-mono text-[10.5px] text-gcal-textSubtle tabular-nums shrink-0">
              {APP_VERSION_LABEL}
            </span>
          </button>
        </div>
      </div>

      {/* Share + Install prompt + subtle legal footer */}
      <div className="mt-auto pt-4 space-y-2.5">
        {onShareApp && (
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onShareApp();
            }}
            className="w-full px-3 py-2 rounded-xl bg-gcal-surface hover:bg-gcal-hover border border-gcal-borderLight flex items-center gap-2.5 text-left transition-colors"
          >
            <Share2 className="w-4 h-4 text-gcal-blue shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-medium text-gcal-text leading-tight">
                Share Dayroll
              </div>
              <div className="text-[10.5px] text-gcal-textSubtle leading-tight truncate mt-0.5">
                {fileSync.user?.referralCode
                  ? 'Invite friends with your link'
                  : 'Send app link to friends'}
              </div>
            </div>
          </button>
        )}

        {canInstallApp && onInstallApp && (
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onInstallApp();
            }}
            className="w-full px-3 py-2.5 rounded-xl bg-gcal-blueTint/55 hover:bg-gcal-blueTint border border-gcal-blue/20 flex items-center gap-2.5 text-left transition-colors"
          >
            <span className="w-7 h-7 rounded-lg bg-gcal-surface border border-gcal-borderLight p-1 flex items-center justify-center shrink-0">
              <img src="/icon.svg" alt="" className="w-full h-full" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-medium text-gcal-blue leading-tight">
                Install Dayroll app
              </div>
              <div className="text-[11px] text-gcal-textSubtle leading-tight truncate mt-0.5">
                {hasNativeInstallPrompt
                  ? 'Offline & full-screen ready'
                  : 'Add to home screen'}
              </div>
            </div>
            <Download className="w-3.5 h-3.5 text-gcal-blue shrink-0" />
          </button>
        )}

        <div className="px-1 flex items-center justify-between gap-1.5 text-[10.5px] text-gcal-textSubtle">
          <div className="flex items-center gap-1 min-w-0 whitespace-nowrap">
            <a
              href="/privacy"
              aria-label="Privacy Policy"
              onClick={(e) => {
                onCloseMobile();
                handleInternalLinkClick(e, '/privacy');
              }}
              className="hover:text-gcal-blue hover:underline transition-colors"
            >
              Privacy
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="/terms"
              onClick={(e) => {
                onCloseMobile();
                handleInternalLinkClick(e, '/terms');
              }}
              className="hover:text-gcal-blue hover:underline transition-colors"
            >
              Terms
            </a>
            <span aria-hidden="true">·</span>
            <a
              href="/credits"
              onClick={(e) => {
                onCloseMobile();
                handleInternalLinkClick(e, '/credits');
              }}
              className="hover:text-gcal-blue hover:underline transition-colors"
            >
              Credits
            </a>
          </div>
          <button
            type="button"
            onClick={() => {
              onCloseMobile();
              onOpenManageTab('about');
            }}
            title={`Dayroll ${APP_VERSION_SUMMARY}${
              APP_BUILD_DATE ? ` · Built ${APP_BUILD_DATE}` : ''
            } — View app info`}
            aria-label={`App version ${APP_VERSION_LABEL}`}
            className="font-mono text-[10px] text-gcal-textSubtle hover:text-gcal-blue hover:underline transition-colors tabular-nums shrink-0"
          >
            {APP_VERSION_LABEL}
          </button>
        </div>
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
          className="fixed inset-0 bg-black/25 dark:bg-black/60"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
        <aside className="relative z-10 h-full bg-gcal-shell shadow-xl pt-[max(0.5rem,env(safe-area-inset-top))]">
          {sidebarBody}
        </aside>
      </div>
    </>
  );
}

