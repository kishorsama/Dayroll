import { useEffect, useState } from 'react';
import { CalendarOff, History, X } from 'lucide-react';
import type { DisabledMode, Subject } from '../types';

interface DisableSubjectModalProps {
  subject: Subject | null;
  todayStr: string;
  onClose: () => void;
  onConfirm: (subjectId: string, mode: DisabledMode, fromDate: string | null) => Promise<void>;
}

export function DisableSubjectModal({
  subject,
  todayStr,
  onClose,
  onConfirm,
}: DisableSubjectModalProps) {
  const [mode, setMode] = useState<'all' | 'from_date'>('from_date');
  const [fromDate, setFromDate] = useState(todayStr);

  useEffect(() => {
    if (!subject) return;
    if (subject.disabled_mode === 'all') {
      setMode('all');
    } else {
      setMode('from_date');
    }
    setFromDate(subject.disabled_from || todayStr);
  }, [subject, todayStr]);

  if (!subject) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onConfirm(subject.id, mode, mode === 'from_date' ? fromDate : null);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30">
      <div
        className="w-full max-w-md rounded-[24px] bg-white shadow-gcal-popover border border-gcal-border p-5"
        role="dialog"
        aria-modal="true"
      >
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[17px] font-medium text-gcal-text">
            Disable &ldquo;{subject.name}&rdquo;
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

        <p className="text-[13px] text-gcal-textMuted mb-4">
          History is never deleted — you can re-enable this subject anytime. Choose how
          existing sessions should affect your percentage:
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <label
            className={`flex items-start gap-3 p-3.5 rounded-2xl border cursor-pointer transition-colors ${
              mode === 'all'
                ? 'border-gcal-blue bg-gcal-blueTint/25'
                : 'border-gcal-border hover:bg-gcal-shell'
            }`}
          >
            <input
              type="radio"
              name="disable-mode"
              checked={mode === 'all'}
              onChange={() => setMode('all')}
              className="mt-1 accent-gcal-blue"
            />
            <div className="flex-1">
              <div className="flex items-center gap-1.5 text-[14px] font-medium text-gcal-text">
                <History className="w-4 h-4 text-gcal-blue" />
                <span>Exclude all history</span>
              </div>
              <p className="text-[12px] text-gcal-textMuted mt-0.5">
                Removes all past and future sessions of this subject from overall
                attendance %.
              </p>
            </div>
          </label>

          <label
            className={`flex items-start gap-3 p-3.5 rounded-2xl border cursor-pointer transition-colors ${
              mode === 'from_date'
                ? 'border-gcal-blue bg-gcal-blueTint/25'
                : 'border-gcal-border hover:bg-gcal-shell'
            }`}
          >
            <input
              type="radio"
              name="disable-mode"
              checked={mode === 'from_date'}
              onChange={() => setMode('from_date')}
              className="mt-1 accent-gcal-blue"
            />
            <div className="flex-1">
              <div className="flex items-center gap-1.5 text-[14px] font-medium text-gcal-text">
                <CalendarOff className="w-4 h-4 text-gcal-blue" />
                <span>Disable from a date forward</span>
              </div>
              <p className="text-[12px] text-gcal-textMuted mt-0.5">
                Keeps sessions before this date in your %, and excludes sessions on or
                after it.
              </p>

              {mode === 'from_date' && (
                <div className="mt-2.5">
                  <label className="block text-[11px] font-medium text-gcal-textMuted mb-1">
                    Exclude sessions from date (inclusive)
                  </label>
                  <input
                    type="date"
                    value={fromDate}
                    onChange={(e) => setFromDate(e.target.value)}
                    required
                    className="h-9 px-3 rounded-xl border border-gcal-border bg-white text-[13px] focus:outline-none focus:border-gcal-blue"
                  />
                </div>
              )}
            </div>
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-full text-[13px] font-medium text-gcal-textMuted hover:bg-gcal-hover"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-9 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-white text-[13px] font-medium"
            >
              Disable subject
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

