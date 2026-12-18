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

export interface SwContainerLike {
  controller?: unknown;
  getRegistration?: (scope?: string) => Promise<SwRegistrationLike | undefined>;
  addEventListener: (type: 'controllerchange', listener: () => void) => void;
  removeEventListener: (type: 'controllerchange', listener: () => void) => void;
}

export type SwUpdateCheckResult =
  | { status: 'update_ready'; worker: SwWorkerLike }
  | { status: 'up_to_date' }
  | { status: 'offline' }
  | { status: 'unsupported' }
  | { status: 'error' };

const SW_INSTALL_WAIT_TIMEOUT_MS = 10_000;
const SW_RELOAD_FALLBACK_MS = 2_500;

/**
 * Waits for an installing service worker to reach `installed` (or fail/timeout).
 */
function waitForInstallingWorker(
  registration: SwRegistrationLike,
  installing: SwWorkerLike,
  timeoutMs = SW_INSTALL_WAIT_TIMEOUT_MS
): Promise<SwWorkerLike | null> {
  if (installing.state === 'installed') {
    return Promise.resolve(registration.waiting ?? installing);
  }
  if (installing.state === 'redundant' || installing.state === 'activated') {
    return Promise.resolve(registration.waiting ?? null);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (worker: SwWorkerLike | null) => {
      if (settled) return;
      settled = true;
      installing.removeEventListener('statechange', onStateChange);
      if (timer !== null) clearTimeout(timer);
      resolve(worker);
    };

    const onStateChange = () => {
      if (installing.state === 'installed') {
        finish(registration.waiting ?? installing);
      } else if (installing.state === 'redundant' || installing.state === 'activated') {
        finish(registration.waiting ?? null);
      }
    };

    const timer =
      typeof setTimeout === 'function'
        ? setTimeout(() => finish(registration.waiting ?? null), timeoutMs)
        : null;

    installing.addEventListener('statechange', onStateChange);
  });
}

/**
 * Triggers a manual service worker update check and reports whether an update is waiting.
 */
export async function checkForSwUpdateNow(options?: {
  registration?: SwRegistrationLike | null;
  isOnline?: boolean;
  isProd?: boolean;
  container?: SwContainerLike | null;
  installTimeoutMs?: number;
}): Promise<SwUpdateCheckResult> {
  const isProd = options?.isProd ?? import.meta.env.PROD;
  const isOnline =
    options?.isOnline ??
    (typeof navigator !== 'undefined' ? navigator.onLine : true);
  const container =
    options?.container !== undefined
      ? options.container
      : typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? (navigator.serviceWorker as unknown as SwContainerLike)
        : null;

  if (!isProd || (!options?.registration && !container?.getRegistration)) {
    return { status: 'unsupported' };
  }
  if (!isOnline) {
    return { status: 'offline' };
  }

  try {
    const registration =
      options?.registration ?? (await container?.getRegistration?.('/')) ?? null;
    if (!registration) {
      return { status: 'unsupported' };
    }
    if (registration.waiting) {
      return { status: 'update_ready', worker: registration.waiting };
    }

    await registration.update();

    if (registration.waiting) {
      return { status: 'update_ready', worker: registration.waiting };
    }
    if (registration.installing) {
      const readyWorker = await waitForInstallingWorker(
        registration,
        registration.installing,
        options?.installTimeoutMs
      );
      if (readyWorker) {
        return { status: 'update_ready', worker: readyWorker };
      }
    }
    return { status: 'up_to_date' };
  } catch {
    return { status: 'error' };
  }
}

/**
 * Activates a waiting service worker (via SKIP_WAITING) and reloads once it takes control,
 * with a fallback timer in case `controllerchange` is delayed in mobile WebViews.
 */
export function activateWaitingSwUpdate(
  waitingWorker: SwWorkerLike | null | undefined,
  options?: {
    container?: SwContainerLike | null;
    reload?: () => void;
    fallbackMs?: number;
  }
): () => void {
  const reload =
    options?.reload ??
    (() => {
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
    });
  const container =
    options?.container !== undefined
      ? options.container
      : typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? (navigator.serviceWorker as unknown as SwContainerLike)
        : null;
  const fallbackMs = options?.fallbackMs ?? SW_RELOAD_FALLBACK_MS;

  if (!waitingWorker) {
    reload();
    return () => {};
  }

  let settled = false;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

  const cleanup = () => {
    container?.removeEventListener('controllerchange', onControllerChange);
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  const triggerReload = () => {
    if (settled) return;
    settled = true;
    cleanup();
    reload();
  };

  const onControllerChange = () => {
    triggerReload();
  };

  container?.addEventListener('controllerchange', onControllerChange);
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
  fallbackTimer = setTimeout(triggerReload, fallbackMs);

  return cleanup;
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
