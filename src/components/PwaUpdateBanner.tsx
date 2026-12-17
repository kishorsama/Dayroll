import { useEffect, useRef, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import {
  SW_CHECK_THROTTLE_MS,
  SW_PERIODIC_CHECK_MS,
  observeServiceWorkerUpdates,
  shouldCheckForSwUpdate,
  type SwRegistrationLike,
  type SwWorkerLike,
} from '../utils/pwaUpdate';

/**
 * Prompts the user when a new PWA build finishes installing in the background
 * and checks for updates whenever the app returns to the foreground.
 */
export function PwaUpdateBanner({
  onUpdateAvailableChange,
}: {
  onUpdateAvailableChange?: (available: boolean) => void;
} = {}) {
  const registrationRef = useRef<SwRegistrationLike | null>(null);
  const waitingWorkerRef = useRef<SwWorkerLike | null>(null);
  const lastCheckedAtRef = useRef(0);
  const userRequestedUpdateRef = useRef(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    onUpdateAvailableChange?.(updateAvailable);
  }, [onUpdateAvailableChange, updateAvailable]);

  useEffect(() => {
    if (!import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return;
    }

    let cancelled = false;
    let detachObserver: (() => void) | null = null;
    let reloaded = false;

    const triggerReload = () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    };

    const onControllerChange = () => {
      if (userRequestedUpdateRef.current) {
        triggerReload();
      }
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    const checkNow = () => {
      const reg = registrationRef.current;
      if (!reg) return;
      const nowMs = Date.now();
      const isOnline = navigator.onLine;
      const isVisible =
        typeof document === 'undefined' ? true : document.visibilityState === 'visible';
      if (
        !shouldCheckForSwUpdate({
          nowMs,
          lastCheckedAtMs: lastCheckedAtRef.current,
          minIntervalMs: SW_CHECK_THROTTLE_MS,
          isOnline,
          isVisible,
          isInstalling: Boolean(reg.installing),
        })
      ) {
        return;
      }
      lastCheckedAtRef.current = nowMs;
      void reg.update().catch(() => {});
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        checkNow();
      }
    };

    navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        if (cancelled) return;
        const regLike = reg as unknown as SwRegistrationLike;
        registrationRef.current = regLike;
        lastCheckedAtRef.current = Date.now();
        detachObserver = observeServiceWorkerUpdates({
          registration: regLike,
          hasController: () => Boolean(navigator.serviceWorker.controller),
          onUpdateAvailable: (worker) => {
            waitingWorkerRef.current = worker;
            setUpdateAvailable(true);
          },
        });
      })
      .catch(() => {
        // Ignore registration errors in unsupported contexts.
      });

    window.addEventListener('focus', checkNow);
    window.addEventListener('online', checkNow);
    document.addEventListener('visibilitychange', onVisibilityChange);
    const interval = window.setInterval(checkNow, SW_PERIODIC_CHECK_MS);

    return () => {
      cancelled = true;
      detachObserver?.();
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      window.removeEventListener('focus', checkNow);
      window.removeEventListener('online', checkNow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.clearInterval(interval);
    };
  }, []);

  if (!updateAvailable) return null;

  const handleUpdate = () => {
    if (updating) return;
    setUpdating(true);
    userRequestedUpdateRef.current = true;

    const waiting =
      waitingWorkerRef.current ?? registrationRef.current?.waiting ?? null;
    if (waiting) {
      waiting.postMessage({ type: 'SKIP_WAITING' });
      // Fallback reload if controllerchange does not fire promptly in mobile WebViews.
      window.setTimeout(() => {
        window.location.reload();
      }, 2500);
    } else {
      window.location.reload();
    }
  };

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[max(6rem,calc(env(safe-area-inset-bottom)+5.25rem))] sm:bottom-5 left-1/2 -translate-x-1/2 sm:left-auto sm:right-5 sm:translate-x-0 z-[60] w-[min(calc(100vw-24px),360px)] rounded-2xl bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.08] dark:ring-white/10 border border-gcal-borderLight px-3.5 py-2.5 flex items-center justify-between gap-2.5"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <span className="w-8 h-8 rounded-full bg-gcal-blueTint text-gcal-blue flex items-center justify-center shrink-0">
          <RefreshCw className={`w-4 h-4 ${updating ? 'animate-spin' : ''}`} />
        </span>
        <div className="min-w-0">
          <div className="text-[13px] font-medium text-gcal-text leading-tight truncate">
            Update available
          </div>
          <div className="text-[11px] text-gcal-textSubtle leading-tight truncate">
            Tap to load the latest version
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          disabled={updating}
          onClick={handleUpdate}
          className="h-8 px-3.5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium transition-colors disabled:opacity-65 whitespace-nowrap"
        >
          {updating ? 'Updating…' : 'Update now'}
        </button>
        <button
          type="button"
          onClick={() => setUpdateAvailable(false)}
          aria-label="Dismiss update notification"
          title="Later"
          className="w-7 h-7 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
