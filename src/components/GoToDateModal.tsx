import { useEffect, useState } from 'react';
import { Calendar, X } from 'lucide-react';
import { formatLocalDate, parseLocalDate } from '../utils/time';

interface GoToDateModalProps {
  open: boolean;
  anchorDate: Date;
  todayStr: string;
  onClose: () => void;
  onSelectDate: (date: Date) => void;
}

export function GoToDateModal({
  open,
  anchorDate,
  todayStr,
  onClose,
  onSelectDate,
}: GoToDateModalProps) {
  const [dateStr, setDateStr] = useState(() => formatLocalDate(anchorDate));

  useEffect(() => {
    if (open) {
      setDateStr(formatLocalDate(anchorDate));
    }
  }, [open, anchorDate]);

  if (!open) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dateStr) return;
    onSelectDate(parseLocalDate(dateStr));
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 dark:bg-black/60"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="goto-date-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xs rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 p-5"
      >
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-gcal-blue" />
            <h2 id="goto-date-title" className="text-[16px] font-medium text-gcal-text">
              Go to date
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-[11px] font-medium text-gcal-textMuted mb-1">
              Date
            </label>
            <input
              type="date"
              autoFocus
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
              required
              className="w-full h-10 px-3 rounded-xl border border-gcal-border bg-gcal-shell text-gcal-text text-[14px] focus:outline-none focus:border-gcal-blue"
            />
          </div>

          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                onSelectDate(parseLocalDate(todayStr));
                onClose();
              }}
              className="h-9 px-3 rounded-full text-[13px] font-medium text-gcal-blue hover:bg-gcal-blueTint/40"
            >
              Today
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-3.5 rounded-full text-[13px] font-medium text-gcal-textMuted hover:bg-gcal-hover"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="h-9 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium"
              >
                Go
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}

