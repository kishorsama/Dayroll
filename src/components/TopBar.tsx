import {
  BarChart3,
  CalendarRange,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Menu,
  Settings,
} from 'lucide-react';
import type { ViewMode } from '../types';
import { formatWeekRangeTitle, getISOWeekNumber } from '../utils/time';

interface TopBarProps {
  todayDate: Date;
  weekDates: Date[];
  viewMode: ViewMode;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  onToday: () => void;
  onPrevWeek: () => void;
  onNextWeek: () => void;
  onChangeView: (mode: ViewMode) => void;
  onOpenSettings: () => void;
  onOpenBackup: () => void;
}

export function TopBar({
  todayDate,
  weekDates,
  viewMode,
  sidebarOpen,
  onToggleSidebar,
  onToday,
  onPrevWeek,
  onNextWeek,
  onChangeView,
  onOpenSettings,
  onOpenBackup,
}: TopBarProps) {
  const weekNum = weekDates[3] ? getISOWeekNumber(weekDates[3]) : getISOWeekNumber(todayDate);
  const titleText = formatWeekRangeTitle(weekDates);

  return (
    <header className="h-16 px-3 sm:px-4 flex items-center justify-between gap-2 bg-gcal-shell shrink-0 select-none">
      {/* Left cluster: Hamburger + Calendar Logo + Today + Arrows + Month Title */}
      <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-expanded={sidebarOpen}
          aria-label="Toggle sidebar"
          className="w-10 h-10 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors shrink-0"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* GCal-style date tile icon + title */}
        <div className="flex items-center gap-2.5 pr-1 sm:pr-4 shrink-0">
          <div className="w-9 h-9 rounded-lg bg-white border border-gcal-border shadow-xs flex flex-col overflow-hidden">
            <div className="h-2.5 bg-gcal-blueBright w-full" />
            <div className="flex-1 flex items-center justify-center text-[13px] font-semibold text-gcal-blue leading-none tabular-nums">
              {todayDate.getDate()}
            </div>
          </div>
          <span className="hidden md:inline text-[21px] text-[#3c4043] font-normal tracking-tight">
            Attendance
          </span>
        </div>

        {/* Today + week arrows (shown prominently in timeline, still accessible anytime) */}
        <button
          type="button"
          onClick={onToday}
          className="h-9 px-3.5 sm:px-4 rounded-full border border-[#747775]/45 bg-transparent hover:bg-gcal-hover text-[13px] font-medium text-gcal-text transition-colors shrink-0"
        >
          Today
        </button>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onPrevWeek}
            aria-label="Previous week"
            title="Previous week"
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={onNextWeek}
            aria-label="Next week"
            title="Next week"
            className="w-8 h-8 sm:w-9 sm:h-9 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-[16px] sm:text-[21px] font-normal text-[#3c4043] truncate">
            {titleText}
          </h1>
          <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded bg-gcal-surfaceAlt text-gcal-textMuted text-[11px] font-medium shrink-0">
            Week {weekNum}
          </span>
        </div>
      </div>

      {/* Right cluster: Backup, Settings, Segmented Grid/Summary Toggle */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpenBackup}
          title="Backup & Restore (JSON / CSV)"
          aria-label="Backup and Restore"
          className="w-9 h-9 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
        >
          <Download className="w-[18px] h-[18px]" />
        </button>

        <button
          type="button"
          onClick={onOpenSettings}
          title="Manage Slots, Statuses & Preferences"
          aria-label="Settings"
          className="w-9 h-9 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
        >
          <Settings className="w-[19px] h-[19px]" />
        </button>

        {/* Google Calendar style segmented pill toggle */}
        <div
          role="tablist"
          aria-label="View mode"
          className="inline-flex items-center rounded-full border border-[#747775]/45 overflow-hidden bg-transparent ml-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'grid'}
            onClick={() => onChangeView('grid')}
            className={`h-9 px-3 sm:px-3.5 flex items-center gap-1.5 text-[13px] font-medium transition-colors border-r border-[#747775]/45 ${
              viewMode === 'grid'
                ? 'bg-[#c2e7ff] text-[#001d35]'
                : 'text-gcal-textMuted hover:bg-gcal-hover'
            }`}
            title="Horizontal Timeline"
          >
            {viewMode === 'grid' ? (
              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            ) : (
              <CalendarRange className="w-4 h-4" />
            )}
            <span className="hidden sm:inline">Timeline</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={viewMode === 'dashboard'}
            onClick={() => onChangeView('dashboard')}
            className={`h-9 px-3 sm:px-3.5 flex items-center gap-1.5 text-[13px] font-medium transition-colors ${
              viewMode === 'dashboard'
                ? 'bg-[#c2e7ff] text-[#001d35]'
                : 'text-gcal-textMuted hover:bg-gcal-hover'
            }`}
            title="Attendance Summary"
          >
            {viewMode === 'dashboard' ? (
              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            ) : (
              <BarChart3 className="w-4 h-4" />
            )}
            <span className="hidden sm:inline">Summary</span>
          </button>
        </div>
      </div>
    </header>
  );
}

