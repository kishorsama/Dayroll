import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  autoUpdate,
  flip,
  offset,
  shift,
  useDismiss,
  useFloating,
  useInteractions,
} from '@floating-ui/react';
import { Check, Info, Layers, RefreshCw, X } from 'lucide-react';
import type { RoomSuggestion, Status, Subject, SuggestionStack } from '../types';
import { DEFAULT_SUBJECT_COLOR } from '../utils/colors';
import { formatDurationCompact, parseTimeToMinutes } from '../utils/time';
import { UserAvatar } from './UserAvatar';

export interface SuggestionPopoverState {
  stack?: SuggestionStack;
  updateSuggestion?: RoomSuggestion;
  initialIndex?: number;
  anchorRect: { left: number; top: number; width: number; height: number };
}

interface SuggestionPopoverProps {
  state: SuggestionPopoverState | null;
  subjectMap: Map<string, Subject>;
  statusMap?: Map<string, Status>;
  onClose: () => void;
  onAccept: (suggestion: RoomSuggestion) => Promise<void>;
  onReject: (suggestion: RoomSuggestion) => Promise<void>;
  onApplyUpdate: (suggestion: RoomSuggestion) => Promise<void>;
  onDismissUpdate: (suggestion: RoomSuggestion) => Promise<void>;
}

export function SuggestionPopover(props: SuggestionPopoverProps) {
  if (!props.state) return null;
  const openKey = props.state.stack
    ? `stack:${props.state.stack.id}:${props.state.stack.items.length}`
    : `upd:${props.state.updateSuggestion?.key ?? ''}`;
  return <SuggestionPopoverContent key={openKey} {...props} state={props.state} />;
}

function SuggestionPopoverContent({
  state,
  subjectMap,
  statusMap,
  onClose,
  onAccept,
  onReject,
  onApplyUpdate,
  onDismissUpdate,
}: Omit<SuggestionPopoverProps, 'state'> & { state: SuggestionPopoverState }) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [orderedItems, setOrderedItems] = useState<RoomSuggestion[]>(() => {
    if (!state.stack) return [];
    const idx = Math.max(
      0,
      Math.min(state.stack.items.length - 1, state.initialIndex ?? 0)
    );
    const items = [...state.stack.items];
    if (idx > 0) {
      const [chosen] = items.splice(idx, 1);
      items.unshift(chosen);
    }
    return items;
  });

  useEffect(() => {
    if (!state.stack) return;
    setOrderedItems(state.stack.items);
  }, [state.stack]);

  const virtualReference = useMemo(() => {
    const { left, top, width, height } = state.anchorRect;
    return {
      getBoundingClientRect: () => ({
        x: left,
        y: top,
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
      }),
    };
  }, [state.anchorRect]);

  const { refs, floatingStyles, context, isPositioned } = useFloating({
    open: true,
    onOpenChange: (open) => {
      if (!open) onClose();
    },
    strategy: 'fixed',
    placement: 'right-start',
    middleware: [
      offset(12),
      flip({
        fallbackPlacements: ['left-start', 'bottom-start', 'top-start', 'bottom-end', 'top-end'],
        padding: 16,
      }),
      shift({ padding: 16, crossAxis: true }),
    ],
    whileElementsMounted: autoUpdate,
  });

  useLayoutEffect(() => {
    refs.setPositionReference(virtualReference);
  }, [refs, virtualReference]);

  const dismiss = useDismiss(context, { outsidePressEvent: 'pointerdown' });
  const { getFloatingProps } = useInteractions([dismiss]);

  const updateItem = state.updateSuggestion;

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/15 dark:bg-black/45 sm:bg-transparent sm:dark:bg-transparent"
        onPointerDown={(e) => {
          e.stopPropagation();
          onClose();
        }}
        aria-hidden="true"
      />
      <div
        ref={refs.setFloating}
        style={{
          ...floatingStyles,
          visibility: isPositioned ? 'visible' : 'hidden',
        }}
        {...getFloatingProps()}
        className="z-50 w-[min(94vw,420px)] max-h-[82vh] overflow-y-auto gcal-scroll rounded-[26px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.06] dark:ring-white/10 p-4 max-sm:fixed max-sm:!left-1/2 max-sm:!top-1/2 max-sm:!-translate-x-1/2 max-sm:!-translate-y-1/2 max-sm:!transform"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-2 mb-3">
          <div>
            {updateItem ? (
              <>
                <h3 className="text-[15px] font-medium text-gcal-text flex items-center gap-1.5">
                  {updateItem.kind === 'delete' ? (
                    <Info className="w-4 h-4 text-gcal-blue" />
                  ) : (
                    <RefreshCw className="w-4 h-4 text-gcal-blue" />
                  )}
                  <span>
                    {updateItem.kind === 'delete'
                      ? 'Member removed their session'
                      : 'Schedule update suggested'}
                  </span>
                </h3>
                <p className="text-[11px] text-gcal-textMuted mt-0.5">
                  From {updateItem.sourceUser.displayName} in {updateItem.roomName}
                </p>
              </>
            ) : (
              <>
                <h3 className="text-[15px] font-medium text-gcal-text flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-gcal-blue" />
                  <span>
                    {orderedItems.length > 1
                      ? `Stacked suggestions (${orderedItems.length})`
                      : 'Suggested session'}
                  </span>
                </h3>
                <p className="text-[11px] text-gcal-textMuted mt-0.5">
                  {orderedItems.length > 1
                    ? 'Accepting one adds it (Pending/Off or mapped status) and discards the remaining options.'
                    : 'Accept to add to your timeline as Pending/Off (or your inherited status).'}
                </p>
              </>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <p className="mb-3 text-[12px] text-red-600 dark:text-red-400">{error}</p>
        )}

        {updateItem ? (
          <div className="p-3 rounded-2xl bg-gcal-surface border border-gcal-borderLight space-y-3">
            <div className="flex items-center gap-2.5">
              <UserAvatar user={updateItem.sourceUser} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-gcal-text truncate">
                  {subjectMap.get(updateItem.localSubjectId)?.name ??
                    updateItem.sourceSubjectName}
                </div>
                <div className="text-[12px] text-gcal-textMuted tabular-nums">
                  {updateItem.date} · {updateItem.start_time} – {updateItem.end_time}
                  {(() => {
                    const mappedSt = updateItem.localStatusId
                      ? statusMap?.get(updateItem.localStatusId)
                      : undefined;
                    if (mappedSt) return ` · → ${mappedSt.label}`;
                    return updateItem.isExcluded ? ` · ${updateItem.sourceStatusLabel}` : '';
                  })()}
                </div>
              </div>
            </div>

            {updateItem.kind === 'delete' ? (
              <p className="text-[12px] text-gcal-textMuted bg-gcal-shell px-2.5 py-2 rounded-lg">
                {updateItem.sourceUser.displayName} deleted this session from their side.
                Your accepted session remains on your timeline unless you remove it.
              </p>
            ) : (
              updateItem.note && (
                <p className="text-[12px] text-gcal-textMuted bg-gcal-shell px-2.5 py-1.5 rounded-lg">
                  {updateItem.note}
                </p>
              )
            )}

            <div className="flex items-center justify-end gap-2">
              {updateItem.kind === 'delete' ? (
                <button
                  type="button"
                  disabled={busyKey !== null}
                  onClick={async () => {
                    setBusyKey(updateItem.key);
                    setError(null);
                    try {
                      await onDismissUpdate(updateItem);
                      onClose();
                    } catch (err) {
                      setError(
                        err instanceof Error ? err.message : 'Failed to dismiss.'
                      );
                    } finally {
                      setBusyKey(null);
                    }
                  }}
                  className="h-8 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium disabled:opacity-50"
                >
                  Got it
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={async () => {
                      setBusyKey(updateItem.key);
                      setError(null);
                      try {
                        await onDismissUpdate(updateItem);
                        onClose();
                      } catch (err) {
                        setError(
                          err instanceof Error ? err.message : 'Failed to dismiss.'
                        );
                      } finally {
                        setBusyKey(null);
                      }
                    }}
                    className="h-8 px-3 rounded-full border border-gcal-border text-[12px] font-medium text-gcal-textMuted hover:bg-gcal-hover"
                  >
                    Keep mine
                  </button>
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={async () => {
                      setBusyKey(updateItem.key);
                      setError(null);
                      try {
                        await onApplyUpdate(updateItem);
                        onClose();
                      } catch (err) {
                        setError(
                          err instanceof Error ? err.message : 'Failed to apply update.'
                        );
                      } finally {
                        setBusyKey(null);
                      }
                    }}
                    className="h-8 px-3.5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium inline-flex items-center gap-1.5"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Apply update</span>
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {orderedItems.map((item) => {
              const localSubj = subjectMap.get(item.localSubjectId);
              const subjName = localSubj?.name ?? item.sourceSubjectName;
              const subjColor = localSubj?.color ?? DEFAULT_SUBJECT_COLOR;
              const mappedStatus = item.localStatusId
                ? statusMap?.get(item.localStatusId)
                : undefined;
              const sMin = parseTimeToMinutes(item.start_time);
              const eMin = parseTimeToMinutes(item.end_time);
              const isBusy = busyKey === item.key;

              return (
                <div
                  key={item.key}
                  className="p-3 rounded-2xl border border-gcal-borderLight bg-gcal-surface space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: subjColor }}
                      />
                      <div className="min-w-0">
                        <div className="text-[14px] font-medium text-gcal-text truncate">
                          {subjName}
                        </div>
                        <div className="text-[12px] text-gcal-textMuted tabular-nums">
                          {item.start_time} – {item.end_time} ·{' '}
                          {formatDurationCompact(sMin, eMin)}
                        </div>
                      </div>
                    </div>

                    {mappedStatus ? (
                      <span className="px-2 py-0.5 rounded-full bg-gcal-shell border border-gcal-borderLight text-[10px] font-medium text-gcal-text inline-flex items-center gap-1 shrink-0">
                        <span
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ backgroundColor: mappedStatus.color }}
                        />
                        {mappedStatus.label}
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-gcal-shell border border-gcal-borderLight text-[10px] font-medium text-gcal-textMuted shrink-0">
                        {item.isExcluded
                          ? item.sourceStatusLabel || 'Excluded'
                          : `Sharer: ${item.sourceStatusLabel}`}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 text-[11px] text-gcal-textSubtle">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <UserAvatar user={item.sourceUser} size="xs" />
                      <span className="truncate">
                        {item.sourceUser.displayName} (@{item.sourceUser.username}) ·{' '}
                        {item.roomName}
                      </span>
                    </div>
                  </div>

                  {item.note && (
                    <p className="text-[11px] text-gcal-textMuted bg-gcal-shell px-2.5 py-1.5 rounded-lg">
                      {item.note}
                    </p>
                  )}

                  <div className="flex items-center justify-end gap-2 pt-0.5">
                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={async () => {
                        setBusyKey(item.key);
                        setError(null);
                        try {
                          await onReject(item);
                          const remaining = orderedItems.filter(
                            (x) => x.key !== item.key
                          );
                          if (remaining.length === 0) {
                            onClose();
                          } else {
                            setOrderedItems(remaining);
                          }
                        } catch (err) {
                          setError(
                            err instanceof Error ? err.message : 'Failed to reject.'
                          );
                        } finally {
                          setBusyKey(null);
                        }
                      }}
                      className="h-8 px-3 rounded-full border border-gcal-border text-[12px] font-medium text-gcal-textMuted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400 inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyKey !== null}
                      onClick={async () => {
                        setBusyKey(item.key);
                        setError(null);
                        try {
                          await onAccept(item);
                          onClose();
                        } catch (err) {
                          setError(
                            err instanceof Error ? err.message : 'Failed to accept.'
                          );
                        } finally {
                          setBusyKey(null);
                        }
                      }}
                      className="h-8 px-3.5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {isBusy
                          ? 'Accepting…'
                          : orderedItems.length > 1
                            ? 'Accept & discard others'
                            : 'Accept'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}

