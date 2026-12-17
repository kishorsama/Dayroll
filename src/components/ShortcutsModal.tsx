import { Compass, Hand, Keyboard, Smartphone, X } from 'lucide-react';
import {
  CALENDAR_SHORTCUT_GROUPS,
  TOUCH_GESTURE_ITEMS,
} from '../utils/shortcuts';

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
  onOpenTour?: () => void;
}

export function ShortcutsModal({ open, onClose, onOpenTour }: ShortcutsModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 dark:bg-black/60"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 overflow-hidden"
      >
        <div className="px-5 sm:px-6 pt-5 pb-3 border-b border-gcal-border flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-gcal-blueTint/55 text-gcal-blue flex items-center justify-center shrink-0">
              <Keyboard className="w-4 h-4 hidden md:block" />
              <Smartphone className="w-4 h-4 md:hidden" />
            </div>
            <div>
              <h2
                id="shortcuts-modal-title"
                className="text-[18px] font-medium text-gcal-text leading-tight"
              >
                Shortcuts &amp; gestures
              </h2>
              <p className="text-[12px] text-gcal-textSubtle">
                Quick keyboard navigation and mobile touch gestures
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts and gestures"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto gcal-scroll p-5 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Touch & Mobile Gestures: shown first on mobile, bottom on desktop */}
          <div className="order-first md:order-last md:col-span-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gcal-textSubtle mb-2.5 inline-flex items-center gap-1.5">
              <Hand className="w-3.5 h-3.5 text-gcal-blue" />
              <span>Touch &amp; Mobile Gestures</span>
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 rounded-2xl border border-gcal-borderLight bg-gcal-shell/40 divide-y divide-gcal-borderLight/70 md:divide-y-0">
              {TOUCH_GESTURE_ITEMS.map((item) => (
                <div
                  key={item.gesture + item.description}
                  className="px-3.5 py-2.5 flex items-start justify-between gap-3 md:border-b md:border-gcal-borderLight/70 md:[&:nth-last-child(-n+2)]:border-b-0"
                >
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-gcal-text leading-snug">
                      {item.description}
                    </div>
                    {item.context && (
                      <div className="text-[11px] text-gcal-textSubtle mt-0.5 leading-snug">
                        {item.context}
                      </div>
                    )}
                  </div>
                  <span className="min-w-[68px] h-6 px-2 inline-flex items-center justify-center rounded-md bg-gcal-surface border border-gcal-border text-[11px] font-medium text-gcal-blue shrink-0 shadow-[0_1px_0_rgb(var(--gcal-border))] whitespace-nowrap">
                    {item.gesture}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {CALENDAR_SHORTCUT_GROUPS.map((group, idx) => (
            <div
              key={group.title}
              className={idx === CALENDAR_SHORTCUT_GROUPS.length - 1 ? 'md:col-span-2' : ''}
            >
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gcal-textSubtle mb-2.5">
                {group.title}
              </h3>
              <div
                className={`divide-y divide-gcal-borderLight rounded-2xl border border-gcal-borderLight bg-gcal-shell/40 ${
                  idx === CALENDAR_SHORTCUT_GROUPS.length - 1
                    ? 'grid grid-cols-1 md:grid-cols-2 md:divide-y-0'
                    : ''
                }`}
              >
                {group.items.map((item) => (
                  <div
                    key={item.description}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3 border-b last:border-b-0 md:border-b border-gcal-borderLight/70"
                  >
                    <span className="text-[13px] text-gcal-text">{item.description}</span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((keyLabel, keyIdx) => (
                        <span key={keyLabel} className="inline-flex items-center gap-1">
                          {keyIdx > 0 && (
                            <span className="text-[11px] text-gcal-textSubtle">or</span>
                          )}
                          <kbd className="min-w-[24px] h-6 px-1.5 inline-flex items-center justify-center rounded-md bg-gcal-surface border border-gcal-border text-[11px] font-mono font-medium text-gcal-text shadow-[0_1px_0_rgb(var(--gcal-border))]">
                            {keyLabel}
                          </kbd>
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div className="px-5 sm:px-6 py-3 border-t border-gcal-borderLight bg-gcal-shell/40 flex flex-wrap items-center justify-between gap-2 text-[12px] text-gcal-textSubtle">
          <span>Keyboard shortcuts pause while typing in form fields.</span>
          <div className="flex items-center gap-2 ml-auto">
            {onOpenTour && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenTour();
                }}
                className="h-8 px-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[12px] font-medium inline-flex items-center gap-1.5"
              >
                <Compass className="w-3.5 h-3.5 text-gcal-blue" />
                <span>Quick tour</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
