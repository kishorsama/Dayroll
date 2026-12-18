import { useEffect, useState } from 'react';
import { Check, Layers, X } from 'lucide-react';
import type { RoomSuggestion, Session, Status, Subject } from '../types';
import { DEFAULT_SUBJECT_COLOR } from '../utils/colors';
import { formatDurationCompact, parseTimeToMinutes } from '../utils/time';
import { UserAvatar } from './UserAvatar';

export type OverlapResolutionChoice = 'replace' | 'keep_existing' | 'keep_both';

export interface SuggestionOverlapState {
  suggestion: RoomSuggestion;
  overlapping: Session[];
}

interface SuggestionOverlapModalProps {
  state: SuggestionOverlapState | null;
  subjectMap: Map<string, Subject>;
  statusMap: Map<string, Status>;
  onClose: () => void;
  onResolve: (choice: OverlapResolutionChoice) => Promise<void>;
}

export function SuggestionOverlapModal({
  state,
  subjectMap,
  statusMap,
  onClose,
  onResolve,
}: SuggestionOverlapModalProps) {
  const [busyChoice, setBusyChoice] = useState<OverlapResolutionChoice | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setBusyChoice(null);
    setError(null);
  }, [state]);

  if (!state) return null;

  const { suggestion, overlapping } = state;
  const incomingSubject = subjectMap.get(suggestion.localSubjectId);
  const incomingName = incomingSubject?.name ?? suggestion.sourceSubjectName;
  const incomingColor = incomingSubject?.color ?? DEFAULT_SUBJECT_COLOR;
  const incomingStart = parseTimeToMinutes(suggestion.start_time);
  const incomingEnd = parseTimeToMinutes(suggestion.end_time);
  const incomingStatusLabel = suggestion.isExcluded
    ? suggestion.sourceStatusLabel || 'Off'
    : 'Pending';

  const sortedOverlapping = [...overlapping].sort((a, b) =>
    a.start_time.localeCompare(b.start_time)
  );
  const firstExistingName =
    sortedOverlapping.length === 1
      ? subjectMap.get(sortedOverlapping[0].subject_id)?.name ?? 'existing session'
      : `${sortedOverlapping.length} existing sessions`;

  const handleChoice = async (choice: OverlapResolutionChoice) => {
    setBusyChoice(choice);
    setError(null);
    try {
      await onResolve(choice);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve overlap.');
    } finally {
      setBusyChoice(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/35 dark:bg-black/65"
      onClick={() => {
        if (!busyChoice) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="suggestion-overlap-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.06] dark:ring-white/10 p-5 space-y-4"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2">
          <div>
            <h2
              id="suggestion-overlap-title"
              className="text-[16px] font-medium text-gcal-text flex items-center gap-2"
            >
              <Layers className="w-4 h-4 text-gcal-blue shrink-0" />
              <span>Resolve time overlap</span>
            </h2>
            <p className="text-[12px] text-gcal-textMuted mt-1">
              Incoming suggestion overlaps{' '}
              {sortedOverlapping.length === 1
                ? 'a different-length session'
                : `${sortedOverlapping.length} sessions`}{' '}
              on {suggestion.date}. Choose which one to keep, or keep both.
            </p>
          </div>
          <button
            type="button"
            disabled={busyChoice !== null}
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Comparison cards */}
        <div className="space-y-2.5">
          {/* Incoming suggestion */}
          <div className="p-3 rounded-2xl border border-gcal-blue/35 bg-gcal-blueTint/25 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-gcal-blue">
              Incoming suggestion
            </div>
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: incomingColor }}
                />
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-gcal-text truncate">
                    {incomingName}
                  </div>
                  <div className="text-[11px] text-gcal-textMuted tabular-nums">
                    {suggestion.start_time} – {suggestion.end_time} ·{' '}
                    {formatDurationCompact(incomingStart, incomingEnd)}
                  </div>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-gcal-surface border border-gcal-borderLight text-[10px] font-medium text-gcal-textMuted shrink-0">
                {incomingStatusLabel}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-gcal-textSubtle pt-0.5">
              <UserAvatar user={suggestion.sourceUser} size="xs" />
              <span className="truncate">
                {suggestion.sourceUser.displayName} · {suggestion.roomName}
              </span>
            </div>
          </div>

          {/* Existing timeline session(s) */}
          <div className="p-3 rounded-2xl border border-gcal-borderLight bg-gcal-surface space-y-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-gcal-textSubtle">
              On your timeline ({sortedOverlapping.length})
            </div>
            <div className="space-y-2 max-h-40 overflow-y-auto gcal-scroll">
              {sortedOverlapping.map((sess) => {
                const subj = subjectMap.get(sess.subject_id);
                const status = statusMap.get(sess.status_id);
                const sMin = parseTimeToMinutes(sess.start_time);
                const eMin = parseTimeToMinutes(sess.end_time);
                return (
                  <div
                    key={sess.id}
                    className="flex items-center justify-between gap-2"
                  >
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

        {error && (
          <p className="text-[12px] text-red-600 dark:text-red-400">{error}</p>
        )}

        {/* Action options */}
        <div className="space-y-2 pt-1">
          <button
            type="button"
            disabled={busyChoice !== null}
            onClick={() => void handleChoice('replace')}
            className="w-full h-10 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Check className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {busyChoice === 'replace'
                ? 'Replacing…'
                : `Keep ${incomingName} only (replace ${firstExistingName})`}
            </span>
          </button>

          <button
            type="button"
            disabled={busyChoice !== null}
            onClick={() => void handleChoice('keep_existing')}
            className="w-full h-10 px-4 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[13px] font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <span className="truncate">
              {busyChoice === 'keep_existing'
                ? 'Dismissing suggestion…'
                : `Keep ${firstExistingName} only (dismiss incoming)`}
            </span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyChoice !== null}
              onClick={() => void handleChoice('keep_both')}
              className="flex-1 h-9 px-3 rounded-full bg-gcal-blueTint text-gcal-blue hover:brightness-95 text-[13px] font-medium disabled:opacity-50"
            >
              {busyChoice === 'keep_both' ? 'Saving…' : 'Keep both'}
            </button>
            <button
              type="button"
              disabled={busyChoice !== null}
              onClick={onClose}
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

