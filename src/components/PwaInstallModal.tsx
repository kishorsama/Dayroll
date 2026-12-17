import { useEffect, type ReactNode } from 'react';
import {
  Download,
  Loader2,
  Maximize2,
  Monitor,
  MoreVertical,
  PlusSquare,
  Share,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { type PwaInstallPlatform, usePwaInstall } from '../utils/pwaInstall';

interface PwaInstallModalProps {
  open: boolean;
  onClose: () => void;
  onInstalled: () => void;
}

interface GuideStep {
  text: ReactNode;
}

function getPlatformGuide(platform: PwaInstallPlatform): {
  heading: string;
  steps: GuideStep[];
} {
  switch (platform) {
    case 'ios-safari':
      return {
        heading: 'Install on iPhone or iPad (Safari)',
        steps: [
          {
            text: (
              <>
                Tap the{' '}
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-gcal-surface border border-gcal-border text-gcal-text font-medium text-[12px]">
                  <Share className="w-3 h-3 text-gcal-blue" />
                  Share
                </span>{' '}
                button in Safari’s toolbar.
              </>
            ),
          },
          {
            text: (
              <>
                Scroll down and tap{' '}
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-gcal-surface border border-gcal-border text-gcal-text font-medium text-[12px]">
                  <PlusSquare className="w-3 h-3 text-gcal-blue" />
                  Add to Home Screen
                </span>
                .
              </>
            ),
          },
          {
            text: (
              <>
                Tap <strong className="font-medium text-gcal-text">Add</strong> in the
                top-right corner to launch Dayroll from your Home Screen.
              </>
            ),
          },
        ],
      };

    case 'ios-browser':
      return {
        heading: 'Install on iPhone or iPad',
        steps: [
          {
            text: (
              <>
                Tap the{' '}
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-gcal-surface border border-gcal-border text-gcal-text font-medium text-[12px]">
                  <Share className="w-3 h-3 text-gcal-blue" />
                  Share
                </span>{' '}
                icon in your browser’s address bar or toolbar.
              </>
            ),
          },
          {
            text: (
              <>
                Select{' '}
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-gcal-surface border border-gcal-border text-gcal-text font-medium text-[12px]">
                  <PlusSquare className="w-3 h-3 text-gcal-blue" />
                  Add to Home Screen
                </span>{' '}
                and tap <strong className="font-medium text-gcal-text">Add</strong>.
              </>
            ),
          },
          {
            text: (
              <>
                Don’t see that option? Open this page in{' '}
                <strong className="font-medium text-gcal-text">Safari</strong> and use
                Share → Add to Home Screen.
              </>
            ),
          },
        ],
      };

    case 'macos-safari':
      return {
        heading: 'Install on Mac (Safari)',
        steps: [
          {
            text: (
              <>
                Click <strong className="font-medium text-gcal-text">File</strong> in the
                macOS menu bar (or click{' '}
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-gcal-surface border border-gcal-border text-gcal-text font-medium text-[12px]">
                  <Share className="w-3 h-3 text-gcal-blue" />
                  Share
                </span>{' '}
                in Safari’s toolbar).
              </>
            ),
          },
          {
            text: (
              <>
                Choose <strong className="font-medium text-gcal-text">Add to Dock…</strong>
              </>
            ),
          },
          {
            text: (
              <>
                Click <strong className="font-medium text-gcal-text">Add</strong> to open
                Dayroll from your Dock as a dedicated app.
              </>
            ),
          },
        ],
      };

    case 'android-firefox':
    case 'android-chromium':
      return {
        heading: 'Install on Android',
        steps: [
          {
            text: (
              <>
                Tap your browser menu{' '}
                <span className="inline-flex items-center justify-center w-5 h-5 rounded bg-gcal-surface border border-gcal-border text-gcal-text align-middle">
                  <MoreVertical className="w-3.5 h-3.5" />
                </span>{' '}
                in the top-right corner.
              </>
            ),
          },
          {
            text: (
              <>
                Tap <strong className="font-medium text-gcal-text">Install app</strong> or{' '}
                <strong className="font-medium text-gcal-text">Add to Home screen</strong>.
              </>
            ),
          },
          {
            text: (
              <>
                Confirm <strong className="font-medium text-gcal-text">Install</strong> to
                add Dayroll to your home screen and app drawer.
              </>
            ),
          },
        ],
      };

    case 'desktop-chromium':
    case 'desktop-other':
    default:
      return {
        heading: 'Install on Desktop',
        steps: [
          {
            text: (
              <>
                Look for the{' '}
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-gcal-surface border border-gcal-border text-gcal-text font-medium text-[12px]">
                  <Monitor className="w-3 h-3 text-gcal-blue" />
                  Install
                </span>{' '}
                icon on the right side of the address bar.
              </>
            ),
          },
          {
            text: (
              <>
                Or open your browser menu (⋮) →{' '}
                <strong className="font-medium text-gcal-text">
                  Cast, save, and share
                </strong>{' '}
                (or <strong className="font-medium text-gcal-text">Apps</strong>) →{' '}
                <strong className="font-medium text-gcal-text">Install Dayroll</strong>.
              </>
            ),
          },
          {
            text: (
              <>
                Confirm <strong className="font-medium text-gcal-text">Install</strong> to
                launch Dayroll in its own distraction-free window.
              </>
            ),
          },
        ],
      };
  }
}

export function PwaInstallModal({
  open,
  onClose,
  onInstalled,
}: PwaInstallModalProps) {
  const {
    isStandalone,
    installedInSession,
    hasNativePrompt,
    prompting,
    platform,
    triggerNativeInstallPrompt,
    dismissInstallPrompt,
  } = usePwaInstall();

  useEffect(() => {
    if (open && (isStandalone || installedInSession)) {
      onClose();
    }
  }, [installedInSession, isStandalone, onClose, open]);

  if (!open) return null;

  const guide = getPlatformGuide(platform);

  const handleInstallClick = async () => {
    const outcome = await triggerNativeInstallPrompt();
    if (outcome === 'accepted') {
      onInstalled();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/30 dark:bg-black/60"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pwa-install-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[90vh] overflow-y-auto gcal-scroll rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.06] dark:ring-white/10 p-5 sm:p-6 space-y-5"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-2xl bg-gcal-surface border border-gcal-borderLight p-2 flex items-center justify-center shrink-0">
              <img src="/icon.svg" alt="" className="w-full h-full" />
            </div>
            <div>
              <h2
                id="pwa-install-title"
                className="text-[18px] font-medium text-gcal-text leading-snug"
              >
                Install Dayroll
              </h2>
              <p className="text-[13px] text-gcal-textMuted mt-0.5 leading-relaxed">
                Install as an app for a faster, distraction-free experience.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close install guide"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Benefits */}
        <div className="grid grid-cols-3 gap-2 text-center">
          {[
            { Icon: WifiOff, label: 'Works offline' },
            { Icon: Maximize2, label: 'Full-screen' },
            { Icon: Zap, label: 'Quick launch' },
          ].map(({ Icon, label }) => (
            <div
              key={label}
              className="px-2 py-2.5 rounded-xl bg-gcal-shell/80 border border-gcal-borderLight flex flex-col items-center gap-1.5"
            >
              <Icon className="w-4 h-4 text-gcal-blue" />
              <span className="text-[11px] font-medium text-gcal-textMuted leading-tight">
                {label}
              </span>
            </div>
          ))}
        </div>

        {/* Direct 1-click install if available */}
        {(hasNativePrompt || prompting) && (
          <button
            type="button"
            disabled={prompting}
            onClick={() => void handleInstallClick()}
            className="w-full h-10 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright disabled:opacity-60 text-gcal-onBlue text-[13px] font-medium inline-flex items-center justify-center gap-2 transition-colors"
          >
            {prompting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>{prompting ? 'Opening prompt…' : 'Install Dayroll now'}</span>
          </button>
        )}

        {/* Step-by-step instructions */}
        <div className="rounded-2xl bg-gcal-surfaceAlt/70 border border-gcal-borderLight p-4 space-y-3">
          <div className="text-[12px] font-semibold uppercase tracking-wider text-gcal-textSubtle">
            {guide.heading}
          </div>
          <ol className="space-y-2.5">
            {guide.steps.map((step, idx) => (
              <li key={idx} className="flex items-start gap-2.5 text-[13px] text-gcal-textMuted">
                <span className="w-5 h-5 rounded-full bg-gcal-blueTint text-gcal-blue text-[11px] font-semibold flex items-center justify-center shrink-0 mt-0.5">
                  {idx + 1}
                </span>
                <span className="leading-relaxed">{step.text}</span>
              </li>
            ))}
          </ol>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => {
              dismissInstallPrompt();
              onClose();
            }}
            className="h-9 px-3 rounded-full text-[13px] font-medium text-gcal-textMuted hover:bg-gcal-hover transition-colors"
          >
            Not now
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[13px] font-medium text-gcal-text transition-colors"
          >
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
