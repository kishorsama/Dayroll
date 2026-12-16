import { useState } from 'react';
import type {
  RecurrenceEndType,
  RecurrenceFrequency,
  RecurrenceMonthlyMode,
  RecurrenceRule,
  Semester,
} from '../types';
import {
  MAX_RECURRENCE_OCCURRENCES,
  WEEKDAY_INITIAL,
  getOrdinalWeekdayInfo,
} from '../utils/recurrence';
import { addDays, formatLocalDate, parseLocalDate, shiftMonths } from '../utils/time';

interface CustomRecurrenceModalProps {
  open: boolean;
  startDate: string;
  weekStartsOn: 0 | 1;
  initialRule: RecurrenceRule;
  targetSemester?: Semester | null;
  onCancel: () => void;
  onDone: (rule: RecurrenceRule) => void;
}

export function CustomRecurrenceModal({
  open,
  startDate,
  weekStartsOn,
  initialRule,
  targetSemester,
  onCancel,
  onDone,
}: CustomRecurrenceModalProps) {
  const validStart = /^\d{4}-\d{2}-\d{2}$/.test(startDate);
  const startDay = validStart ? parseLocalDate(startDate).getDay() : 1;
  const ordinalInfo = validStart ? getOrdinalWeekdayInfo(startDate) : null;

  const defaultEndDate =
    targetSemester && targetSemester.end_date >= startDate
      ? targetSemester.end_date
      : validStart
        ? formatLocalDate(shiftMonths(parseLocalDate(startDate), 3))
        : formatLocalDate(addDays(new Date(), 90));

  const [interval, setInterval] = useState<string>(String(initialRule.interval || 1));
  const [frequency, setFrequency] = useState<RecurrenceFrequency>(initialRule.frequency);
  const [weekdays, setWeekdays] = useState<number[]>(() =>
    initialRule.weekdays && initialRule.weekdays.length > 0
      ? initialRule.weekdays
      : [startDay]
  );
  const [monthlyMode, setMonthlyMode] = useState<RecurrenceMonthlyMode>(
    initialRule.monthlyMode ?? 'ORDINAL_WEEKDAY'
  );
  const [endType, setEndType] = useState<RecurrenceEndType>(initialRule.endType);
  const [endDate, setEndDate] = useState<string>(
    initialRule.endDate && initialRule.endDate >= startDate
      ? initialRule.endDate
      : defaultEndDate
  );
  const [count, setCount] = useState<string>(String(initialRule.count ?? 13));

  if (!open) return null;

  const weekdayOrder =
    weekStartsOn === 1 ? [1, 2, 3, 4, 5, 6, 0] : [0, 1, 2, 3, 4, 5, 6];

  const toggleWeekday = (day: number) => {
    setWeekdays((prev) => {
      if (prev.includes(day)) {
        if (prev.length === 1) return prev;
        return prev.filter((d) => d !== day);
      }
      return [...prev, day].sort((a, b) => a - b);
    });
  };

  const handleSave = () => {
    const parsedInterval = Math.max(1, Math.min(52, Math.floor(Number(interval) || 1)));
    const parsedCount = Math.max(
      1,
      Math.min(MAX_RECURRENCE_OCCURRENCES, Math.floor(Number(count) || 13))
    );

    const nextRule: RecurrenceRule = {
      frequency,
      interval: parsedInterval,
      endType,
      ...(frequency === 'WEEKLY'
        ? { weekdays: weekdays.length > 0 ? weekdays : [startDay] }
        : {}),
      ...(frequency === 'MONTHLY' ? { monthlyMode } : {}),
      ...(endType === 'DATE'
        ? { endDate: endDate >= startDate ? endDate : startDate }
        : {}),
      ...(endType === 'COUNT' ? { count: parsedCount } : {}),
    };
    onDone(nextRule);
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/35 dark:bg-black/60"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="custom-recurrence-title"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[340px] rounded-[24px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.06] dark:ring-white/10 p-5 space-y-4"
      >
        <h3
          id="custom-recurrence-title"
          className="text-[18px] font-normal text-gcal-text"
        >
          Custom recurrence
        </h3>

        {/* Repeat every N [day | week | month] */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="text-[13px] text-gcal-text">Repeat every</span>
          <input
            type="number"
            min={1}
            max={52}
            aria-label="Repeat interval"
            value={interval}
            onChange={(e) => setInterval(e.target.value)}
            className="w-14 h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-shell text-gcal-text text-[13px] text-center tabular-nums focus:outline-none focus:border-gcal-blue"
          />
          <select
            aria-label="Repeat frequency"
            value={frequency}
            onChange={(e) => setFrequency(e.target.value as RecurrenceFrequency)}
            className="flex-1 min-w-[96px] h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-shell text-[13px] text-gcal-text focus:outline-none focus:border-gcal-blue"
          >
            <option value="DAILY">{Number(interval) === 1 ? 'day' : 'days'}</option>
            <option value="WEEKLY">{Number(interval) === 1 ? 'week' : 'weeks'}</option>
            <option value="MONTHLY">{Number(interval) === 1 ? 'month' : 'months'}</option>
          </select>
        </div>

        {/* Repeat on (weekday pills for WEEKLY) */}
        {frequency === 'WEEKLY' && (
          <div className="space-y-2">
            <div className="text-[12px] font-medium text-gcal-textMuted">
              Repeat on
            </div>
            <div className="flex items-center justify-between gap-1">
              {weekdayOrder.map((dayIdx) => {
                const active = weekdays.includes(dayIdx);
                return (
                  <button
                    key={dayIdx}
                    type="button"
                    onClick={() => toggleWeekday(dayIdx)}
                    aria-pressed={active}
                    className={`w-9 h-9 rounded-full text-[12px] font-medium flex items-center justify-center transition-colors ${
                      active
                        ? 'bg-gcal-blue text-gcal-onBlue shadow-xs'
                        : 'bg-gcal-surfaceAlt text-gcal-textMuted hover:bg-gcal-hover'
                    }`}
                  >
                    {WEEKDAY_INITIAL[dayIdx]}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Monthly pattern */}
        {frequency === 'MONTHLY' && ordinalInfo && (
          <div className="space-y-1.5">
            <div className="text-[12px] font-medium text-gcal-textMuted">
              Monthly pattern
            </div>
            <select
              aria-label="Monthly pattern"
              value={monthlyMode}
              onChange={(e) => setMonthlyMode(e.target.value as RecurrenceMonthlyMode)}
              className="w-full h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-shell text-[13px] text-gcal-text focus:outline-none focus:border-gcal-blue"
            >
              <option value="DAY_OF_MONTH">
                Monthly on day {ordinalInfo.dayOfMonth}
              </option>
              <option value="ORDINAL_WEEKDAY">
                Monthly on the {ordinalInfo.ordinalLabel} {ordinalInfo.weekdayName}
              </option>
            </select>
          </div>
        )}

        {/* Ends */}
        <div className="space-y-2.5">
          <div className="text-[12px] font-medium text-gcal-textMuted">Ends</div>

          <label className="flex items-start gap-2.5 cursor-pointer">
            <input
              type="radio"
              name="recurrence-end"
              checked={endType === 'NEVER'}
              onChange={() => setEndType('NEVER')}
              className="mt-0.5 accent-gcal-blue"
            />
            <div>
              <div className="text-[13px] text-gcal-text">Never</div>
              <div className="text-[11px] text-gcal-textSubtle">
                {targetSemester && targetSemester.end_date >= startDate
                  ? `Up to ${targetSemester.name} end (${targetSemester.end_date})`
                  : `Up to 6 months (${MAX_RECURRENCE_OCCURRENCES} max)`}
              </div>
            </div>
          </label>

          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="radio"
              name="recurrence-end"
              checked={endType === 'DATE'}
              onChange={() => setEndType('DATE')}
              className="accent-gcal-blue shrink-0"
            />
            <span className="text-[13px] text-gcal-text w-10 shrink-0">On</span>
            <input
              type="date"
              min={startDate}
              value={endDate}
              disabled={endType !== 'DATE'}
              onChange={(e) => setEndDate(e.target.value)}
              className="flex-1 min-w-0 h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-shell text-gcal-text text-[13px] disabled:opacity-50 focus:outline-none focus:border-gcal-blue"
            />
          </label>

          <label className="flex items-center gap-2.5 cursor-pointer">
            <input
              type="radio"
              name="recurrence-end"
              checked={endType === 'COUNT'}
              onChange={() => setEndType('COUNT')}
              className="accent-gcal-blue shrink-0"
            />
            <span className="text-[13px] text-gcal-text w-10 shrink-0">After</span>
            <div className="flex-1 flex items-center gap-2 min-w-0">
              <input
                type="number"
                min={1}
                max={MAX_RECURRENCE_OCCURRENCES}
                value={count}
                disabled={endType !== 'COUNT'}
                onChange={(e) => setCount(e.target.value)}
                className="w-16 h-9 px-2.5 rounded-xl border border-gcal-border bg-gcal-shell text-gcal-text text-[13px] text-center tabular-nums disabled:opacity-50 focus:outline-none focus:border-gcal-blue"
              />
              <span
                className={`text-[13px] ${
                  endType !== 'COUNT' ? 'text-gcal-textSubtle' : 'text-gcal-text'
                }`}
              >
                occurrences
              </span>
            </div>
          </label>
        </div>

        {/* Footer */}
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onCancel}
            className="h-9 px-4 rounded-full text-[13px] font-medium text-gcal-blue hover:bg-gcal-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="h-9 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
