import { useEffect, useState } from 'react';
import { Download, Loader2, Smartphone, X } from 'lucide-react';
import {
  PWA_INSTALL_INITIAL_DELAY_MS,
  PWA_INSTALL_UNBLOCK_DELAY_MS,
  shouldAutoShowInstallBanner,
  usePwaInstall,
} from '../utils/pwaInstall';

interface PwaInstallBannerProps {
  suppressed: boolean;
  onOpenInstallGuide: () => void;
  onInstalled: () => void;
}

/**
 * Non-blocking floating notification prompting users to install Dayroll as a PWA
 * once onboarding and active overlays are clear.
 */
export function PwaInstallBanner({
  suppressed,
  onOpenInstallGuide,
  onInstalled,
}: PwaInstallBannerProps) {
  const {
    isStandalone,
    installedInSession,
    hasNativePrompt,
    prompting,
    platform,
    dismissedAtMs,
    triggerNativeInstallPrompt,
    dismissInstallPrompt,
  } = usePwaInstall();

  const [initialDelayDone, setInitialDelayDone] = useState(false);
  const [unblockedSettled, setUnblockedSettled] = useState(!suppressed);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setInitialDelayDone(true);
    }, PWA_INSTALL_INITIAL_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (suppressed) {
      setUnblockedSettled(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setUnblockedSettled(true);
    }, PWA_INSTALL_UNBLOCK_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [suppressed]);

  const visible = shouldAutoShowInstallBanner({
    isStandalone,
    installedInSession,
    hasNativePrompt,
    platform,
    dismissedAtMs,
    nowMs: Date.now(),
    isBlockedByUi: suppressed,
    delayElapsed: initialDelayDone && unblockedSettled,
  });

  if (!visible) return null;

  const handlePrimaryClick = async () => {
    if (hasNativePrompt) {
      const outcome = await triggerNativeInstallPrompt();
      if (outcome === 'accepted') {
        onInstalled();
      } else if (outcome === 'unavailable') {
        onOpenInstallGuide();
      }
      return;
    }
    onOpenInstallGuide();
  };

  return (
    <div
      role="region"
      aria-label="Install Dayroll app"
      className="fixed bottom-[max(6rem,calc(env(safe-area-inset-bottom)+5.25rem))] sm:bottom-5 left-1/2 -translate-x-1/2 sm:left-auto sm:right-5 sm:translate-x-0 z-[55] w-[min(calc(100vw-24px),368px)]"
    >
      <div className="animate-gcal-toast-in rounded-2xl bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.08] dark:ring-white/10 border border-gcal-borderLight p-3.5">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-gcal-surface border border-gcal-borderLight p-1.5 flex items-center justify-center shrink-0">
            <img src="/icon.svg" alt="" className="w-full h-full" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="text-[13px] font-medium text-gcal-text leading-snug">
                Install Dayroll app
              </div>
              <button
                type="button"
                onClick={() => dismissInstallPrompt()}
                aria-label="Dismiss install notification"
                title="Not now"
                className="w-6 h-6 -mt-0.5 -mr-1 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <p className="text-[12px] text-gcal-textSubtle leading-snug mt-0.5">
              {hasNativePrompt
                ? 'Offline access, faster launch & full-screen view.'
                : 'Add to your home screen for offline & full-screen use.'}
            </p>

            <div className="mt-2.5 flex items-center gap-2">
              <button
                type="button"
                disabled={prompting}
                onClick={() => void handlePrimaryClick()}
                className="h-8 px-3.5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-65 whitespace-nowrap"
              >
                {prompting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : hasNativePrompt ? (
                  <Download className="w-3.5 h-3.5" />
                ) : (
                  <Smartphone className="w-3.5 h-3.5" />
                )}
                <span>
                  {prompting
                    ? 'Installing…'
                    : hasNativePrompt
                      ? 'Install'
                      : 'How to install'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => dismissInstallPrompt()}
                className="h-8 px-3 rounded-full text-[12px] font-medium text-gcal-textMuted hover:bg-gcal-hover transition-colors whitespace-nowrap"
              >
                Not now
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

