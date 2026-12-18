import {
  AlertCircle,
  BarChart3,
  CalendarDays,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Compass,
  DatabaseBackup,
  Download,
  HardDrive,
  HelpCircle,
  Laptop,
  Loader2,
  LogIn,
  Menu,
  Moon,
  Settings,
  Smartphone,
  Sun,
  Users,
} from 'lucide-react';
import type { FileSyncState } from '../db/fileSync';
import { usePeriodTransition } from '../hooks/usePeriodTransition';
import type { ViewMode } from '../types';
import { usePeriodSwipe } from '../utils/periodSwipe';
import { isMobilePlatform } from '../utils/pwaInstall';
import { useTheme, type ThemePreference } from '../utils/theme';
import { UserAvatar } from './UserAvatar';
import {
  formatLocalDate,
  formatMonthYear,
  formatWeekRangeTitle,
  getISOWeekNumber,
} from '../utils/time';

interface TopBarProps {
  todayDate: Date;
  anchorDate: Date;
  weekDates: Date[];
  viewMode: ViewMode;
  sidebarOpen: boolean;
  fileSync: FileSyncState;
  onToggleSidebar: () => void;
  onToday: () => void;
  onPrevPeriod: () => void;
  onNextPeriod: () => void;
  onChangeView: (mode: ViewMode) => void;
  onOpenSettings: () => void;
  onOpenBackup: () => void;
  onOpenShortcuts: () => void;
  onOpenTour: () => void;
  onRetryFileSync: () => void;
  onOpenSyncModal: () => void;
  onOpenRooms: () => void;
  roomsBadgeCount?: number;
  showInstallAction?: boolean;
  onInstallApp?: () => void;
}

const MONTH_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function formatCompactTitle(isMonth: boolean, anchorDate: Date, weekDates: Date[]): string {
  if (isMonth || weekDates.length === 0) {
    return `${MONTH_SHORT[anchorDate.getMonth()]} ${anchorDate.getFullYear()}`;
  }
  const first = weekDates[0];
  const last = weekDates[weekDates.length - 1];
  if (first.getMonth() === last.getMonth() && first.getFullYear() === last.getFullYear()) {
    return `${MONTH_SHORT[first.getMonth()]} ${first.getFullYear()}`;
  }
  if (first.getFullYear() === last.getFullYear()) {
    return `${MONTH_SHORT[first.getMonth()]}–${MONTH_SHORT[last.getMonth()]} ${last.getFullYear()}`;
  }
  return `${MONTH_SHORT[first.getMonth()]} ${String(first.getFullYear()).slice(-2)}–${MONTH_SHORT[last.getMonth()]} ${String(last.getFullYear()).slice(-2)}`;
}

export function TopBar({
  todayDate,
  anchorDate,
  weekDates,
  viewMode,
  sidebarOpen,
  fileSync,
  onToggleSidebar,
  onToday,
  onPrevPeriod,
  onNextPeriod,
  onChangeView,
  onOpenSettings,
  onOpenBackup,
  onOpenShortcuts,
  onOpenTour,
  onRetryFileSync,
  onOpenSyncModal,
  onOpenRooms,
  roomsBadgeCount = 0,
  showInstallAction = false,
  onInstallApp,
}: TopBarProps) {
  const weekNum = weekDates[3] ? getISOWeekNumber(weekDates[3]) : getISOWeekNumber(todayDate);
  const isMonth = viewMode === 'month';
  const periodKey = isMonth
    ? `${anchorDate.getFullYear()}-${String(anchorDate.getMonth() + 1).padStart(2, '0')}`
    : weekDates[0]
      ? formatLocalDate(weekDates[0])
      : '';
  const titleTransition = usePeriodTransition(periodKey);
  const titleText = isMonth ? formatMonthYear(anchorDate) : formatWeekRangeTitle(weekDates);
  const compactTitleText = formatCompactTitle(isMonth, anchorDate, weekDates);
  const prevLabel = isMonth ? 'Previous month' : 'Previous week';
  const nextLabel = isMonth ? 'Next month' : 'Next week';
  const titleSwipeHandlers = usePeriodSwipe({
    onPrevPeriod,
    onNextPeriod,
  });
  const { preference, isDark, setThemePreference, toggleTheme } = useTheme();

  return (
    <header className="h-14 sm:h-16 px-1.5 sm:px-4 flex items-center justify-between gap-1.5 sm:gap-2 bg-gcal-shell shrink-0 select-none">
      {/* Left cluster: Hamburger + Calendar Logo + Today + Arrows + Month Title */}
      <div className="flex-1 min-w-0 flex items-center gap-1 sm:gap-2.5 overflow-hidden">
        <button
          type="button"
          data-tour="topbar-menu-btn"
          onClick={onToggleSidebar}
          aria-expanded={sidebarOpen}
          aria-label="Toggle sidebar"
          className="relative w-8 h-8 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors shrink-0"
        >
          <Menu className="w-5 h-5" />
          {roomsBadgeCount > 0 && (
            <span
              aria-hidden="true"
              className="sm:hidden absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-gcal-blue"
            />
          )}
        </button>

        {/* GCal-style date tile icon + title (hidden on narrow windows to keep header spacious) */}
        <div className="hidden md:flex items-center gap-2.5 pr-1 lg:pr-3 shrink-0">
          <div className="w-9 h-9 rounded-lg bg-gcal-surface border border-gcal-border shadow-xs flex flex-col overflow-hidden">
            <div className="h-2.5 bg-gcal-blueBright w-full" />
            <div className="flex-1 flex items-center justify-center text-[13px] font-semibold text-gcal-blue leading-none tabular-nums">
              {todayDate.getDate()}
            </div>
          </div>
          <span className="hidden xl:inline text-[21px] text-gcal-text font-normal tracking-tight">
            Dayroll
          </span>
        </div>

        {/* Today + period arrows */}
        <button
          type="button"
          onClick={onToday}
          title="Today (t)"
          className="h-8 sm:h-9 px-2 sm:px-4 rounded-full border border-gcal-border dark:border-[#5f6368]/70 bg-transparent hover:bg-gcal-hover text-[12px] sm:text-[13px] font-medium text-gcal-text transition-colors shrink-0"
        >
          Today
        </button>

        <div
          {...titleSwipeHandlers}
          className="flex-1 sm:flex-initial flex items-center sm:gap-0.5 min-w-0 touch-pan-y"
        >
          <button
            type="button"
            onClick={onPrevPeriod}
            aria-label={prevLabel}
            title={`${prevLabel} (k or p)`}
            className="w-7 h-7 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover active:bg-gcal-surfaceAlt transition-colors shrink-0"
          >
            <ChevronLeft className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          {/* Desktop: keep Prev/Next paired to the left of the title */}
          <button
            type="button"
            onClick={onNextPeriod}
            aria-label={nextLabel}
            title={`${nextLabel} (j or n)`}
            className="hidden sm:flex w-9 h-9 rounded-full items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors shrink-0"
          >
            <ChevronRight className="w-5 h-5" />
          </button>

          <div className="flex-1 sm:flex-initial flex items-center justify-center sm:justify-start gap-2 min-w-0 sm:ml-1.5 px-0.5 sm:px-0">
            <h1
              key={titleTransition.transitionKey}
              className={`text-[14px] sm:text-[19px] lg:text-[21px] font-normal text-gcal-text truncate ${
                titleTransition.transitionKey > 0 ? 'animate-gcal-title-fade' : ''
              }`}
            >
              <span className="sm:hidden">{compactTitleText}</span>
              <span className="hidden sm:inline">{titleText}</span>
            </h1>
            {!isMonth && (
              <span className="hidden xl:inline-flex items-center px-2 py-0.5 rounded bg-gcal-surfaceAlt text-gcal-textMuted text-[11px] font-medium tabular-nums shrink-0">
                Week {weekNum}
              </span>
            )}
          </div>

          {/* Mobile: keep Next anchored right before the view switcher */}
          <button
            type="button"
            onClick={onNextPeriod}
            aria-label={nextLabel}
            title={`${nextLabel} (j or n)`}
            className="sm:hidden w-7 h-7 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover active:bg-gcal-surfaceAlt transition-colors shrink-0"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Right cluster: File sync status, Backup, Settings, Segmented View Toggle */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        {fileSync.status === 'locked' ? (
          <button
            type="button"
            onClick={onOpenSyncModal}
            title="Sign in to sync your attendance across devices"
            aria-label="Sign in"
            className="inline-flex items-center justify-center gap-1.5 w-8 h-8 sm:w-auto sm:px-2.5 rounded-full bg-gcal-blueTint/60 text-gcal-blue border border-gcal-blue/25 text-[11px] font-medium hover:bg-gcal-blueTint transition-colors shrink-0"
          >
            <LogIn className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Sign in</span>
          </button>
        ) : fileSync.status === 'conflict' ? (
          <button
            type="button"
            onClick={onOpenSyncModal}
            title="Offline changes conflict with cloud — click to choose which to keep"
            aria-label="Sync conflict"
            className="inline-flex items-center justify-center gap-1.5 w-8 h-8 sm:w-auto sm:px-2.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700/60 text-[11px] font-medium hover:bg-amber-100 dark:hover:bg-amber-900/60 transition-colors shrink-0"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Sync conflict</span>
          </button>
        ) : fileSync.status === 'error' ? (
          <button
            type="button"
            onClick={
              fileSync.storage === 'cloud' ? onOpenSyncModal : onRetryFileSync
            }
            title={
              fileSync.error ??
              (fileSync.storage === 'cloud'
                ? 'Cloud sync error — click for details'
                : 'Failed to save data/attendance.json — click to retry')
            }
            className="inline-flex items-center gap-1.5 h-8 px-2 sm:px-2.5 rounded-full bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-200 border border-red-200 dark:border-red-800/60 text-[11px] font-medium hover:bg-red-100 dark:hover:bg-red-900/60 transition-colors"
          >
            <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden md:inline">Retry save</span>
          </button>
        ) : fileSync.status === 'saving' ? (
          <span
            title={
              fileSync.storage === 'cloud'
                ? 'Saving to Cloudflare D1...'
                : 'Saving to data/attendance.json...'
            }
            className="hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-gcal-surfaceAlt text-gcal-textMuted text-[11px] font-medium"
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin text-gcal-blue" />
            <span>Saving…</span>
          </span>
        ) : fileSync.status === 'synced' ? (
          fileSync.storage === 'cloud' ? (
            <button
              type="button"
              onClick={onOpenSyncModal}
              title={
                fileSync.user
                  ? `Signed in as ${fileSync.user.displayName} — click to manage`
                  : 'Synced to cloud — click to manage'
              }
              className={`hidden sm:inline-flex items-center gap-1.5 h-8 ${
                fileSync.user ? 'pl-1.5 pr-2.5' : 'px-2.5'
              } rounded-full bg-gcal-surface border border-gcal-borderLight text-gcal-textMuted hover:bg-gcal-hover text-[11px] font-medium transition-colors max-w-[140px]`}
            >
              {fileSync.user ? (
                <UserAvatar user={fileSync.user} size="xs" />
              ) : (
                <Cloud className="w-3.5 h-3.5 text-gcal-green shrink-0" />
              )}
              <span className="hidden md:inline truncate">
                {fileSync.user ? fileSync.user.displayName : 'Cloud synced'}
              </span>
            </button>
          ) : (
            <span
              title="Auto-saving to data/attendance.json"
              className="hidden xl:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-gcal-surface border border-gcal-borderLight text-gcal-textMuted text-[11px] font-medium"
            >
              <HardDrive className="w-3.5 h-3.5 text-gcal-green" />
              <span>attendance.json</span>
            </span>
          )
        ) : null}

        <div
          role="radiogroup"
          aria-label="Theme preference"
          className="hidden md:inline-flex items-center rounded-full border border-gcal-border dark:border-[#5f6368]/70 p-0.5 bg-gcal-surface/70 shrink-0"
        >
          {(
            [
              {
                id: 'system',
                label: 'As per system',
                Icon: isMobilePlatform() ? Smartphone : Laptop,
              },
              { id: 'light', label: 'Light mode', Icon: Sun },
              { id: 'dark', label: 'Dark mode', Icon: Moon },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = preference === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                title={label}
                aria-label={label}
                onClick={() => setThemePreference(id as ThemePreference)}
                className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                  active
                    ? 'bg-gcal-selectedBg text-gcal-selectedText'
                    : 'text-gcal-textMuted hover:bg-gcal-hover'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => toggleTheme()}
          title={isDark ? 'Switch to light mode' : 'Switch to night mode'}
          aria-label={isDark ? 'Switch to light mode' : 'Switch to night mode'}
          className="hidden sm:flex md:hidden w-9 h-9 rounded-full items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
        >
          {isDark ? <Sun className="w-[18px] h-[18px]" /> : <Moon className="w-[18px] h-[18px]" />}
        </button>

        {showInstallAction && onInstallApp && (
          <button
            type="button"
            onClick={onInstallApp}
            title="Install Dayroll app"
            aria-label="Install Dayroll app"
            className="hidden lg:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-gcal-blueTint/65 hover:bg-gcal-blueTint text-gcal-blue text-[12px] font-medium transition-colors shrink-0"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Install</span>
          </button>
        )}

        <button
          type="button"
          onClick={onOpenRooms}
          title="Rooms & Clubs — sync & share setup with classmates"
          aria-label="Rooms and Clubs"
          className="hidden sm:inline-flex relative items-center gap-1.5 h-8 px-2.5 rounded-full border border-gcal-borderLight bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[12px] font-medium transition-colors shrink-0"
        >
          <Users className="w-3.5 h-3.5 text-gcal-blue shrink-0" />
          <span className="hidden xl:inline">Rooms</span>
          {roomsBadgeCount > 0 && (
            <span className="px-1.5 py-[1px] rounded-full bg-gcal-blue text-gcal-onBlue text-[10px] font-semibold tabular-nums leading-none">
              {roomsBadgeCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={onOpenTour}
          title="Quick app tour"
          aria-label="Quick app tour"
          className="hidden sm:flex w-9 h-9 rounded-full items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
        >
          <Compass className="w-[18px] h-[18px]" />
        </button>

        <button
          type="button"
          onClick={onOpenShortcuts}
          title="Shortcuts & gestures (?)"
          aria-label="Shortcuts and gestures"
          className="hidden sm:flex w-9 h-9 rounded-full items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
        >
          <HelpCircle className="w-[18px] h-[18px]" />
        </button>

        <button
          type="button"
          onClick={onOpenBackup}
          title="Backup & Templates (JSON / CSV)"
          aria-label="Backup and Templates"
          className="hidden sm:flex w-9 h-9 rounded-full items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
        >
          <DatabaseBackup className="w-[18px] h-[18px]" />
        </button>

        <button
          type="button"
          data-tour="topbar-settings"
          onClick={onOpenSettings}
          title="Manage Slots, Statuses & Preferences (s)"
          aria-label="Settings"
          className="hidden sm:flex w-9 h-9 rounded-full items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
        >
          <Settings className="w-[19px] h-[19px]" />
        </button>

        {/* Google Calendar style segmented pill toggle */}
        <div
          role="tablist"
          aria-label="View mode"
          className="inline-flex items-center rounded-full border border-gcal-border dark:border-[#5f6368]/70 overflow-hidden bg-transparent ml-0.5 sm:ml-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'grid'}
            aria-label="Timeline view"
            onClick={() => onChangeView('grid')}
            className={`h-8 sm:h-9 px-2 sm:px-2.5 lg:px-3.5 flex items-center gap-1.5 text-[13px] font-medium transition-colors border-r border-gcal-border dark:border-[#5f6368]/70 ${
              viewMode === 'grid'
                ? 'bg-gcal-selectedBg text-gcal-selectedText'
                : 'text-gcal-textMuted hover:bg-gcal-hover'
            }`}
            title="Horizontal Timeline (w or 1)"
          >
            {viewMode === 'grid' && (
              <Check className="hidden lg:block w-3.5 h-3.5 stroke-[2.5]" />
            )}
            <CalendarRange
              className={`w-4 h-4 ${viewMode === 'grid' ? 'lg:hidden' : ''}`}
            />
            <span className="hidden lg:inline">Timeline</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'month'}
            aria-label="Month view"
            onClick={() => onChangeView('month')}
            className={`h-8 sm:h-9 px-2 sm:px-2.5 lg:px-3.5 flex items-center gap-1.5 text-[13px] font-medium transition-colors border-r border-gcal-border dark:border-[#5f6368]/70 ${
              viewMode === 'month'
                ? 'bg-gcal-selectedBg text-gcal-selectedText'
                : 'text-gcal-textMuted hover:bg-gcal-hover'
            }`}
            title="Month view with daily attendance % (m or 2)"
          >
            {viewMode === 'month' && (
              <Check className="hidden lg:block w-3.5 h-3.5 stroke-[2.5]" />
            )}
            <CalendarDays
              className={`w-4 h-4 ${viewMode === 'month' ? 'lg:hidden' : ''}`}
            />
            <span className="hidden lg:inline">Month</span>
          </button>

          <button
            type="button"
            role="tab"
            data-tour="topbar-summary-tab"
            aria-selected={viewMode === 'dashboard'}
            aria-label="Summary view"
            onClick={() => onChangeView('dashboard')}
            className={`h-8 sm:h-9 px-2 sm:px-2.5 lg:px-3.5 flex items-center gap-1.5 text-[13px] font-medium transition-colors ${
              viewMode === 'dashboard'
                ? 'bg-gcal-selectedBg text-gcal-selectedText'
                : 'text-gcal-textMuted hover:bg-gcal-hover'
            }`}
            title="Attendance Summary (a or 3)"
          >
            {viewMode === 'dashboard' && (
              <Check className="hidden lg:block w-3.5 h-3.5 stroke-[2.5]" />
            )}
            <BarChart3
              className={`w-4 h-4 ${viewMode === 'dashboard' ? 'lg:hidden' : ''}`}
            />
            <span className="hidden lg:inline">Summary</span>
          </button>
        </div>
      </div>
    </header>
  );
}

