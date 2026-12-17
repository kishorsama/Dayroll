import { useEffect, useState } from 'react';
import { X } from 'lucide-react';

export interface UndoToastItem {
  id: number;
  message: string;
  onUndo?: () => Promise<void>;
  durationMs?: number;
}

interface UndoSnackbarProps {
  item: UndoToastItem | null;
  onDismiss: () => void;
}

export function UndoSnackbar({ item, onDismiss }: UndoSnackbarProps) {
  const [hovered, setHovered] = useState(false);
  const [undoing, setUndoing] = useState(false);

  useEffect(() => {
    setHovered(false);
    setUndoing(false);
  }, [item?.id]);

  useEffect(() => {
    if (!item || hovered || undoing) return;
    const timer = window.setTimeout(onDismiss, item.durationMs ?? 6000);
    return () => window.clearTimeout(timer);
  }, [item, hovered, undoing, onDismiss]);

  if (!item) return null;

  const handleUndo = async () => {
    if (undoing || !item.onUndo) return;
    setUndoing(true);
    try {
      await item.onUndo();
    } finally {
      onDismiss();
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="fixed bottom-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.75rem))] left-1/2 -translate-x-1/2 z-50 max-w-[calc(100vw-24px)] bg-[#303134] text-[#f1f3f4] border border-transparent dark:border-white/15 rounded-[6px] shadow-gcal-event-active pl-4 pr-2.5 py-2 flex items-center gap-3 text-[13px]"
    >
      <span className="truncate">{item.message}</span>
      {item.onUndo && (
        <button
          type="button"
          disabled={undoing}
          onClick={() => void handleUndo()}
          className="text-[#8ab4f8] hover:text-[#aecbfa] hover:bg-white/10 px-2 py-1 rounded font-medium shrink-0 transition-colors disabled:opacity-60"
        >
          Undo
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss notification"
        className="w-7 h-7 rounded-full flex items-center justify-center text-[#c4c7c5] hover:text-white hover:bg-white/10 shrink-0 transition-colors"
      >
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

