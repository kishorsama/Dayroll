export const SW_CHECK_THROTTLE_MS = 15_000;
export const SW_PERIODIC_CHECK_MS = 3 * 60_000;

export interface SwRegistrationLike {
  installing: SwWorkerLike | null;
  waiting: SwWorkerLike | null;
  update: () => Promise<void>;
  addEventListener: (type: 'updatefound', listener: () => void) => void;
  removeEventListener: (type: 'updatefound', listener: () => void) => void;
}

export interface SwWorkerLike {
  state: string;
  postMessage: (message: { type: string }) => void;
  addEventListener: (type: 'statechange', listener: () => void) => void;
  removeEventListener: (type: 'statechange', listener: () => void) => void;
}

/**
 * Determines whether the app should poll `registration.update()` right now,
 * skipping duplicate checks within the throttle window, offline states, or background tabs.
 */
export function shouldCheckForSwUpdate({
  nowMs,
  lastCheckedAtMs,
  minIntervalMs = SW_CHECK_THROTTLE_MS,
  isOnline,
  isVisible,
  isInstalling,
}: {
  nowMs: number;
  lastCheckedAtMs: number;
  minIntervalMs?: number;
  isOnline: boolean;
  isVisible: boolean;
  isInstalling: boolean;
}): boolean {
  if (!isOnline || !isVisible || isInstalling) return false;
  return nowMs - lastCheckedAtMs >= minIntervalMs;
}

/**
 * Observes a ServiceWorkerRegistration for a waiting update (ignoring first-time installs
 * when there is no active controller yet) and invokes `onUpdateAvailable` with the waiting worker.
 */
export function observeServiceWorkerUpdates({
  registration,
  hasController,
  onUpdateAvailable,
}: {
  registration: SwRegistrationLike;
  hasController: () => boolean;
  onUpdateAvailable: (waitingWorker: SwWorkerLike) => void;
}): () => void {
  let trackedInstaller: SwWorkerLike | null = null;
  let installerStateHandler: (() => void) | null = null;

  const detachInstaller = () => {
    if (trackedInstaller && installerStateHandler) {
      trackedInstaller.removeEventListener('statechange', installerStateHandler);
    }
    trackedInstaller = null;
    installerStateHandler = null;
  };

  if (registration.waiting && hasController()) {
    onUpdateAvailable(registration.waiting);
  }

  const onUpdateFound = () => {
    detachInstaller();
    const installing = registration.installing;
    if (!installing) return;
    trackedInstaller = installing;
    installerStateHandler = () => {
      if (installing.state === 'installed' && hasController()) {
        onUpdateAvailable(registration.waiting ?? installing);
      }
    };
    installing.addEventListener('statechange', installerStateHandler);
  };

  registration.addEventListener('updatefound', onUpdateFound);

  return () => {
    detachInstaller();
    registration.removeEventListener('updatefound', onUpdateFound);
  };
}
