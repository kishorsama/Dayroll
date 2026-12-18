import { useEffect, useState } from 'react';
import { ArrowLeft, Check, Layers, Loader2, Repeat, X } from 'lucide-react';
import type { Status, Subject } from '../types';
import { DEFAULT_SUBJECT_COLOR } from '../utils/colors';
import type {
  TimetableCollision,
  TimetableCollisionChoice,
} from '../utils/shareMerge';
import { formatDurationCompact, parseTimeToMinutes } from '../utils/time';

interface ShareCollisionModalProps {
  open: boolean;
  collisions: TimetableCollision[];
  subjectMap: Map<string, Subject>;
  statusMap: Map<string, Status>;
  applying: boolean;
  onCancel: () => void;
  onFinish: (choices: Record<string, TimetableCollisionChoice>) => Promise<void>;
}

export function ShareCollisionModal({
  open,
  collisions,
  subjectMap,
  statusMap,
  applying,
  onCancel,
  onFinish,
}: ShareCollisionModalProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [choices, setChoices] = useState<Record<string, TimetableCollisionChoice>>({});
  const [applyToRemaining, setApplyToRemaining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCurrentIndex(0);
      setChoices({});
      setApplyToRemaining(false);
      setError(null);
    }
  }, [open, collisions]);

  if (!open || collisions.length === 0) return null;

  const safeIndex = Math.min(currentIndex, collisions.length - 1);
  const collision = collisions[safeIndex];
  const remainingAfterCurrent = collisions.length - 1 - safeIndex;
  const { incoming, overlapping } = collision;
  const incomingStart = parseTimeToMinutes(incoming.start_time);
  const incomingEnd = parseTimeToMinutes(incoming.end_time);

  const firstExistingName =
    overlapping.length === 1
      ? subjectMap.get(overlapping[0].subject_id)?.name ?? 'existing class'
      : `${overlapping.length} existing classes`;

  const handleSelectChoice = async (choice: TimetableCollisionChoice) => {
    if (applying) return;
    setError(null);

    const nextChoices: Record<string, TimetableCollisionChoice> = {
      ...choices,
      [collision.id]: choice,
    };

    if (applyToRemaining || safeIndex >= collisions.length - 1) {
      if (applyToRemaining) {
        for (let i = safeIndex + 1; i < collisions.length; i += 1) {
          nextChoices[collisions[i].id] = choice;
        }
      }
      setChoices(nextChoices);
      try {
        await onFinish(nextChoices);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'Failed to apply timetable changes.'
        );
      }
      return;
    }

    setChoices(nextChoices);
    setCurrentIndex(safeIndex + 1);
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40 dark:bg-black/65"
      onClick={() => {
        if (!applying) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-collision-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.06] dark:ring-white/10 p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h2
                id="share-collision-title"
                className="text-[16px] font-medium text-gcal-text flex items-center gap-2"
              >
                <Layers className="w-4 h-4 text-gcal-blue shrink-0" />
                <span>Resolve schedule conflict</span>
              </h2>
              <span className="px-2 py-0.5 rounded-full bg-gcal-surfaceAlt border border-gcal-borderLight text-[11px] font-medium text-gcal-textMuted tabular-nums">
                {safeIndex + 1} of {collisions.length}
              </span>
            </div>
            <p className="text-[12px] text-gcal-textMuted mt-1">
              Incoming timetable slot overlaps{' '}
              {overlapping.length === 1
                ? 'an existing session'
                : `${overlapping.length} existing sessions`}{' '}
              on <strong className="font-medium text-gcal-text">{incoming.date}</strong>.
            </p>
          </div>
          <button
            type="button"
            disabled={applying}
            onClick={onCancel}
            aria-label="Cancel import"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Side-by-side / stacked comparison cards */}
        <div className="space-y-2.5">
          <div className="p-3 rounded-2xl border border-gcal-blue/35 bg-gcal-blueTint/25 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-gcal-blue">
                Incoming shared class
              </span>
              {incoming.recurrenceKey && (
                <span className="inline-flex items-center gap-1 text-[10px] text-gcal-blue font-medium">
                  <Repeat className="w-3 h-3" />
                  Series
                </span>
              )}
            </div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: incoming.subjectColor }}
                />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-gcal-text truncate">
                    {incoming.subjectName}
                  </div>
                  <div className="text-[11px] text-gcal-textMuted tabular-nums">
                    {incoming.start_time} – {incoming.end_time} ·{' '}
                    {formatDurationCompact(incomingStart, incomingEnd)}
                  </div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-gcal-surface border border-gcal-borderLight text-[10px] font-medium text-gcal-textMuted shrink-0">
                Pending
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl border border-gcal-borderLight bg-gcal-surface space-y-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-gcal-textSubtle">
              Already on your calendar ({overlapping.length})
            </div>
            <div className="space-y-2 max-h-36 overflow-y-auto gcal-scroll">
              {overlapping.map((sess) => {
                const subj = subjectMap.get(sess.subject_id);
                const status = statusMap.get(sess.status_id);
                const sMin = parseTimeToMinutes(sess.start_time);
                const eMin = parseTimeToMinutes(sess.end_time);
                return (
                  <div key={sess.id} className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: subj?.color ?? DEFAULT_SUBJECT_COLOR,
                        }}
                      />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-gcal-text truncate">
                          {subj?.name ?? 'Untitled subject'}
                        </div>
                        <div className="text-[11px] text-gcal-textMuted tabular-nums">
                          {sess.start_time} – {sess.end_time} ·{' '}
                          {formatDurationCompact(sMin, eMin)}
                        </div>
                      </div>
                    </div>
                    {status && (
                      <span className="px-2 py-0.5 rounded-full bg-gcal-shell border border-gcal-borderLight text-[10px] font-medium text-gcal-textMuted inline-flex items-center gap-1 shrink-0">
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: status.color }}
                        />
                        {status.label}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {remainingAfterCurrent > 0 && (
          <label className="flex items-center gap-2 px-1 cursor-pointer select-none">
            <input
              type="checkbox"
              disabled={applying}
              checked={applyToRemaining}
              onChange={(e) => setApplyToRemaining(e.target.checked)}
              className="w-4 h-4 accent-gcal-blue rounded"
            />
            <span className="text-[12px] text-gcal-text">
              Do this for the remaining {remainingAfterCurrent} conflict
              {remainingAfterCurrent === 1 ? '' : 's'}
            </span>
          </label>
        )}

        {error && (
          <p className="text-[12px] text-red-600 dark:text-red-400">{error}</p>
        )}

        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={applying}
            onClick={() => void handleSelectChoice('replace')}
            className="w-full h-10 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            {applying ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Check className="w-4 h-4 shrink-0" />
            )}
            <span className="truncate">
              Replace {firstExistingName} with {incoming.subjectName}
            </span>
          </button>

          <button
            type="button"
            disabled={applying}
            onClick={() => void handleSelectChoice('keep_existing')}
            className="w-full h-10 px-4 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[13px] font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <span className="truncate">Keep {firstExistingName} (skip incoming)</span>
          </button>

          <div className="flex items-center gap-2">
            {safeIndex > 0 && (
              <button
                type="button"
                disabled={applying}
                onClick={() => setCurrentIndex(safeIndex - 1)}
                className="h-9 px-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12.5px] font-medium text-gcal-text inline-flex items-center gap-1 disabled:opacity-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
            <button
              type="button"
              disabled={applying}
              onClick={() => void handleSelectChoice('keep_both')}
              className="flex-1 h-9 px-3 rounded-full bg-gcal-blueTint text-gcal-blue hover:brightness-95 text-[13px] font-medium disabled:opacity-50"
            >
              Keep both
            </button>
            <button
              type="button"
              disabled={applying}
              onClick={onCancel}
              className="h-9 px-4 rounded-full text-[13px] font-medium text-gcal-textMuted hover:bg-gcal-hover disabled:opacity-50"
            >
              Cancel
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

