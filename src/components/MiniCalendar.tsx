import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import {
  addMonths,
  formatLocalDate,
  formatMonthYear,
  getMiniMonthWeeks,
} from '../utils/time';

interface MiniCalendarProps {
  anchorDate: Date;
  todayStr: string;
  weekStartsOn: 0 | 1;
  onSelectDate: (date: Date) => void;
}

export function MiniCalendar({
  anchorDate,
  todayStr,
  weekStartsOn,
  onSelectDate,
}: MiniCalendarProps) {
  const [displayMonth, setDisplayMonth] = useState(
    () => new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1)
  );

  useEffect(() => {
    setDisplayMonth(new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1));
  }, [anchorDate]);

  const anchorStr = formatLocalDate(anchorDate);
  const weeks = getMiniMonthWeeks(
    displayMonth.getFullYear(),
    displayMonth.getMonth(),
    weekStartsOn
  );

  const dayHeaders =
    weekStartsOn === 1
      ? ['M', 'T', 'W', 'T', 'F', 'S', 'S']
      : ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

  return (
    <div className="px-1 select-none">
      <div className="flex items-center justify-between mb-2 pl-2 pr-1">
        <span className="text-[14px] font-medium text-gcal-text">
          {formatMonthYear(displayMonth)}
        </span>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setDisplayMonth((d) => addMonths(d, -1))}
            className="w-7 h-7 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-surfaceAlt transition-colors"
            title="Previous month"
            aria-label="Previous month"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setDisplayMonth((d) => addMonths(d, 1))}
            className="w-7 h-7 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-surfaceAlt transition-colors"
            title="Next month"
            aria-label="Next month"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Header row */}
      <div className="grid grid-cols-[20px_repeat(7,1fr)] gap-y-0.5 text-center items-center mb-1">
        <span />
        {dayHeaders.map((lbl, idx) => (
          <span
            key={idx}
            className="text-[10px] font-medium text-gcal-textSubtle h-6 flex items-center justify-center"
          >
            {lbl}
          </span>
        ))}
      </div>

      {/* Weeks */}
      <div className="space-y-0.5">
        {weeks.map((week) => (
          <div
            key={week.weekNumber + '-' + week.days[0].dateStr}
            className="grid grid-cols-[20px_repeat(7,1fr)] items-center text-center"
          >
            <span className="text-[10px] text-gcal-textSubtle bg-gcal-surfaceAlt/80 rounded-sm py-0.5 font-medium tabular-nums">
              {week.weekNumber}
            </span>
            {week.days.map((cell) => {
              const isToday = cell.dateStr === todayStr;
              const isAnchor = cell.dateStr === anchorStr;
              return (
                <button
                  key={cell.dateStr}
                  type="button"
                  onClick={() => onSelectDate(cell.date)}
                  className={`mx-auto w-6 h-6 rounded-full text-[11px] flex items-center justify-center transition-colors tabular-nums ${
                    isToday
                      ? 'bg-gcal-blue text-gcal-onBlue font-semibold'
                      : isAnchor
                        ? 'bg-gcal-blueTint text-gcal-blue font-semibold'
                        : cell.inMonth
                          ? 'text-gcal-text hover:bg-gcal-hover'
                          : 'text-gcal-textSubtle/60 hover:bg-gcal-hover'
                  }`}
                >
                  {cell.date.getDate()}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

