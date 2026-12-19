import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  BarChart3,
  CalendarDays,
  CalendarRange,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Compass,
  DatabaseBackup,
  Download,
  HardDrive,
  HelpCircle,
  Info,
  Keyboard,
  Laptop,
  Loader2,
  LogIn,
  Menu,
  Moon,
  Settings,
  Share2,
  Smartphone,
  Sun,
  Users,
} from 'lucide-react';
import type { FileSyncState } from '../db/fileSync';
import { usePeriodTransition } from '../hooks/usePeriodTransition';
import type { ViewMode } from '../types';
import { usePeriodSwipe } from '../utils/periodSwipe';
import { APP_VERSION_LABEL, APP_VERSION_SUMMARY } from '../utils/appVersion';
import { isMobilePlatform } from '../utils/pwaInstall';
import {
  getSystemPrefersDark,
  useTheme,
  type ThemePreference,
} from '../utils/theme';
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
  onOpenGoToDate?: () => void;
  onOpenSettings: () => void;
  onOpenBackup: () => void;
  onOpenShortcuts: () => void;
  onOpenTour: () => void;
  onOpenAbout?: () => void;
  onShareApp?: () => void;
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
  onOpenGoToDate,
  onOpenSettings,
  onOpenBackup,
  onOpenShortcuts,
  onOpenTour,
  onOpenAbout,
  onShareApp,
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
  const { preference, setThemePreference } = useTheme();
  const [helpMenuOpen, setHelpMenuOpen] = useState(false);
  const helpMenuRef = useRef<HTMLDivElement>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressTitleClickRef = useRef(false);

  useEffect(() => {
    if (!helpMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (helpMenuRef.current && !helpMenuRef.current.contains(e.target as Node)) {
        setHelpMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        setHelpMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [helpMenuOpen]);

  const systemDark = getSystemPrefersDark();
  const nextThemePreference: ThemePreference =
    preference === 'system'
      ? systemDark
        ? 'light'
        : 'dark'
      : systemDark
        ? preference === 'light'
          ? 'dark'
          : 'system'
        : preference === 'dark'
          ? 'light'
          : 'system';

  const THEME_LABEL: Record<ThemePreference, string> = {
    system: 'System',
    light: 'Light',
    dark: 'Dark',
  };
  const SystemThemeIcon = isMobilePlatform() ? Smartphone : Laptop;
  const ActiveThemeIcon =
    preference === 'light'
      ? Sun
      : preference === 'dark'
        ? Moon
        : SystemThemeIcon;
  const themeTooltip = `Theme: ${THEME_LABEL[preference]} (click for ${THEME_LABEL[nextThemePreference]})`;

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
        <div
          title={`Dayroll ${APP_VERSION_SUMMARY}`}
          className="hidden md:flex items-center gap-2.5 pr-1 lg:pr-3 shrink-0"
        >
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
            {onOpenGoToDate ? (
              <button
                type="button"
                onPointerDown={(e) => {
                  if (e.pointerType !== 'mouse') {
                    swipeStartRef.current = { x: e.clientX, y: e.clientY };
                    suppressTitleClickRef.current = false;
                  }
                }}
                onPointerMove={(e) => {
                  if (e.pointerType !== 'mouse' && swipeStartRef.current) {
                    const dx = e.clientX - swipeStartRef.current.x;
                    const dy = e.clientY - swipeStartRef.current.y;
                    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) {
                      suppressTitleClickRef.current = true;
                    }
                  }
                }}
                onClick={() => {
                  if (suppressTitleClickRef.current) {
                    suppressTitleClickRef.current = false;
                    swipeStartRef.current = null;
                    return;
                  }
                  onOpenGoToDate();
                }}
                title="Go to date (g)"
                aria-label={`${titleText} — Go to date`}
                className="min-w-0 inline-flex items-center gap-1 px-1.5 sm:px-2 py-1 -mx-1 rounded-lg hover:bg-gcal-hover active:bg-gcal-surfaceAlt transition-colors"
              >
                <h1
                  key={titleTransition.transitionKey}
                  className={`text-[14px] sm:text-[19px] lg:text-[21px] font-normal text-gcal-text truncate ${
                    titleTransition.transitionKey > 0 ? 'animate-gcal-title-fade' : ''
                  }`}
                >
                  <span className="sm:hidden">{compactTitleText}</span>
                  <span className="hidden sm:inline">{titleText}</span>
                </h1>
                <ChevronDown className="w-3.5 h-3.5 text-gcal-textMuted shrink-0" />
              </button>
            ) : (
              <h1
                key={titleTransition.transitionKey}
                className={`text-[14px] sm:text-[19px] lg:text-[21px] font-normal text-gcal-text truncate ${
                  titleTransition.transitionKey > 0 ? 'animate-gcal-title-fade' : ''
                }`}
              >
                <span className="sm:hidden">{compactTitleText}</span>
                <span className="hidden sm:inline">{titleText}</span>
              </h1>
            )}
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

      {/* Right cluster: Sync notices, Rooms, View Switcher, Utilities, Account */}
      <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
        {fileSync.status === 'conflict' ? (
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
        ) : fileSync.status === 'synced' && fileSync.storage === 'local-file' ? (
          <span
            title="Auto-saving to data/attendance.json"
            className="hidden xl:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-gcal-surface border border-gcal-borderLight text-gcal-textMuted text-[11px] font-medium"
          >
            <HardDrive className="w-3.5 h-3.5 text-gcal-green" />
            <span>attendance.json</span>
          </span>
        ) : null}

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
          data-tour="topbar-rooms"
          onClick={onOpenRooms}
          title="Rooms & Clubs — sync & share setup with classmates"
          aria-label="Rooms and Clubs"
          className="hidden sm:inline-flex relative items-center gap-1.5 h-8 sm:h-9 px-3 rounded-full border border-gcal-borderLight bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[12px] sm:text-[13px] font-medium transition-colors shrink-0"
        >
          <Users className="w-3.5 h-3.5 text-gcal-blue shrink-0" />
          <span className="hidden md:inline">Rooms</span>
          {roomsBadgeCount > 0 && (
            <span className="px-1.5 py-[1px] rounded-full bg-gcal-blue text-gcal-onBlue text-[10px] font-semibold tabular-nums leading-none">
              {roomsBadgeCount}
            </span>
          )}
        </button>

        <span
          aria-hidden="true"
          className="hidden sm:block h-5 w-px bg-gcal-borderLight mx-0.5 shrink-0"
        />

        {/* Google Calendar style segmented pill toggle */}
        <div
          role="tablist"
          aria-label="View mode"
          className="inline-flex items-center rounded-full border border-gcal-border dark:border-[#5f6368]/70 overflow-hidden bg-transparent"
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
            <CalendarRange className="w-4 h-4 shrink-0" />
            <span className="hidden lg:inline">Timeline</span>
          </button>

          <button
            type="button"
            role="tab"
            data-tour="topbar-month-tab"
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
            <CalendarDays className="w-4 h-4 shrink-0" />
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
            <BarChart3 className="w-4 h-4 shrink-0" />
            <span className="hidden lg:inline">Summary</span>
          </button>
        </div>

        <span
          aria-hidden="true"
          className="hidden sm:block h-5 w-px bg-gcal-borderLight mx-0.5 shrink-0"
        />

        {/* Desktop utility cluster: Backup, Help menu, Settings, Theme */}
        <div className="hidden sm:flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            data-tour="topbar-backup"
            onClick={onOpenBackup}
            title="Backup & Templates (JSON / CSV)"
            aria-label="Backup and Templates"
            className="w-9 h-9 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
          >
            <DatabaseBackup className="w-[18px] h-[18px]" />
          </button>

          <div ref={helpMenuRef} className="relative">
            <button
              type="button"
              onClick={() => setHelpMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={helpMenuOpen}
              title="Help, tour & shortcuts (?)"
              aria-label="Help menu"
              className={`w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                helpMenuOpen
                  ? 'bg-gcal-hover text-gcal-text'
                  : 'text-gcal-textMuted hover:bg-gcal-hover'
              }`}
            >
              <HelpCircle className="w-[18px] h-[18px]" />
            </button>

            {helpMenuOpen && (
              <TopBarHelpMenu
                onOpenTour={() => {
                  setHelpMenuOpen(false);
                  onOpenTour();
                }}
                onOpenShortcuts={() => {
                  setHelpMenuOpen(false);
                  onOpenShortcuts();
                }}
                onOpenAbout={() => {
                  setHelpMenuOpen(false);
                  (onOpenAbout ?? onOpenSettings)();
                }}
                onShareApp={
                  onShareApp
                    ? () => {
                        setHelpMenuOpen(false);
                        onShareApp();
                      }
                    : undefined
                }
              />
            )}
          </div>

          <button
            type="button"
            data-tour="topbar-settings"
            onClick={onOpenSettings}
            title="Manage Slots, Statuses & Preferences (s)"
            aria-label="Settings"
            className="w-9 h-9 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
          >
            <Settings className="w-[19px] h-[19px]" />
          </button>

          <button
            type="button"
            onClick={() => setThemePreference(nextThemePreference)}
            title={themeTooltip}
            aria-label={themeTooltip}
            className="w-9 h-9 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
          >
            <ActiveThemeIcon className="w-[18px] h-[18px]" />
          </button>
        </div>

        {/* Far-right Account anchor */}
        {fileSync.status === 'locked' ? (
          <button
            type="button"
            onClick={onOpenSyncModal}
            title="Sign in to sync your attendance across devices"
            aria-label="Sign in"
            className="inline-flex items-center justify-center gap-1.5 w-8 h-8 sm:w-auto sm:h-9 sm:px-3 rounded-full bg-gcal-blueTint/60 text-gcal-blue border border-gcal-blue/25 text-[12px] font-medium hover:bg-gcal-blueTint transition-colors shrink-0"
          >
            <LogIn className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Sign in</span>
          </button>
        ) : fileSync.storage === 'cloud' ? (
          <button
            type="button"
            onClick={onOpenSyncModal}
            title={
              fileSync.user
                ? `${fileSync.user.displayName} (@${fileSync.user.username}) · Cloud synced`
                : 'Cloud Account & Sync'
            }
            aria-label={
              fileSync.user
                ? `Cloud Account (${fileSync.user.displayName})`
                : 'Cloud Account and Sync'
            }
            className="hidden sm:flex w-9 h-9 rounded-full items-center justify-center hover:bg-gcal-hover transition-colors shrink-0"
          >
            {fileSync.user ? (
              <UserAvatar
                user={fileSync.user}
                size="sm"
                className="!w-7 !h-7 text-[12px]"
              />
            ) : (
              <Cloud className="w-[18px] h-[18px] text-gcal-green" />
            )}
          </button>
        ) : null}
      </div>
    </header>
  );
}

/** Help dropdown menu rendered on desktop/tablet TopBar. */
export function TopBarHelpMenu({
  onOpenTour,
  onOpenShortcuts,
  onOpenAbout,
  onShareApp,
}: {
  onOpenTour: () => void;
  onOpenShortcuts: () => void;
  onOpenAbout: () => void;
  onShareApp?: () => void;
}) {
  return (
    <div
      role="menu"
      aria-label="Help options"
      className="absolute right-0 top-full mt-1.5 w-60 rounded-2xl bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.06] dark:ring-white/10 border border-gcal-borderLight p-1.5 z-50"
    >
      {onShareApp && (
        <button
          type="button"
          role="menuitem"
          onClick={onShareApp}
          className="w-full px-3 py-2 rounded-xl flex items-center gap-2.5 text-left text-[13px] text-gcal-text hover:bg-gcal-hover transition-colors"
        >
          <Share2 className="w-4 h-4 text-gcal-blue shrink-0" />
          <span>Share Dayroll</span>
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        onClick={onOpenTour}
        className="w-full px-3 py-2 rounded-xl flex items-center gap-2.5 text-left text-[13px] text-gcal-text hover:bg-gcal-hover transition-colors"
      >
        <Compass className="w-4 h-4 text-gcal-blue shrink-0" />
        <span>Quick app tour</span>
      </button>
      <button
        type="button"
        role="menuitem"
        onClick={onOpenShortcuts}
        className="w-full px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-left text-[13px] text-gcal-text hover:bg-gcal-hover transition-colors"
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Keyboard className="w-4 h-4 text-gcal-textMuted shrink-0" />
          <span className="truncate">Gestures &amp; shortcuts</span>
        </span>
        <kbd className="px-1.5 py-0.5 rounded bg-gcal-shell border border-gcal-borderLight font-mono text-[10px] text-gcal-textSubtle shrink-0">
          ?
        </kbd>
      </button>
      <div className="my-1 border-t border-gcal-borderLight" />
      <button
        type="button"
        role="menuitem"
        onClick={onOpenAbout}
        className="w-full px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-left text-[13px] text-gcal-text hover:bg-gcal-hover transition-colors"
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Info className="w-4 h-4 text-gcal-textMuted shrink-0" />
          <span className="truncate">App info &amp; version</span>
        </span>
        <span className="px-1.5 py-0.5 rounded bg-gcal-shell border border-gcal-borderLight font-mono text-[10px] text-gcal-textSubtle tabular-nums shrink-0">
          {APP_VERSION_LABEL}
        </span>
      </button>
    </div>
  );
}

