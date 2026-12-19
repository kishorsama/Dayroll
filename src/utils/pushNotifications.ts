export interface PushStatusResponse {
  enabled: boolean;
  publicKey: string | null;
  subscriptionCount: number;
  maxDevices: number;
}

export interface DevicePushState {
  supported: boolean;
  iosInstallRequired: boolean;
  permission: NotificationPermission | 'unsupported';
  serverEnabled: boolean;
  subscribed: boolean;
  subscriptionCount: number;
  maxDevices: number;
  publicKey: string | null;
}

export type PushToggleResult =
  | { ok: true; state: DevicePushState }
  | { ok: false; error: string; state: DevicePushState };

export function isIosNonStandalone(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') {
    return false;
  }
  const ua = navigator.userAgent || '';
  const isIosDevice =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!isIosDevice) return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  const isStandalone =
    Boolean(nav.standalone) ||
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches);
  return !isStandalone;
}

export function isPushSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return false;
  }
  return (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export function base64UrlToUint8Array(base64Url: string): Uint8Array {
  const normalized = base64Url.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const binary = atob(normalized + '='.repeat(padLen));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function getReadyServiceWorkerRegistration(
  timeoutMs = 5000
): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const existing = await navigator.serviceWorker.getRegistration('/');
    if (existing?.active) return existing;
    return await Promise.race([
      navigator.serviceWorker.ready,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

export function getDefaultDevicePushState(): DevicePushState {
  return {
    supported: isPushSupported(),
    iosInstallRequired: isIosNonStandalone(),
    permission: getNotificationPermission(),
    serverEnabled: false,
    subscribed: false,
    subscriptionCount: 0,
    maxDevices: 2,
    publicKey: null,
  };
}

export async function getDevicePushState(): Promise<DevicePushState> {
  const base = getDefaultDevicePushState();
  if (typeof fetch !== 'function') return base;

  try {
    const statusRes = await fetch('/api/notifications/status', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (statusRes.ok) {
      const json = await parseJsonSafe<PushStatusResponse>(statusRes);
      if (json) {
        base.serverEnabled = Boolean(json.enabled && json.publicKey);
        base.publicKey = json.publicKey ?? null;
        base.subscriptionCount =
          typeof json.subscriptionCount === 'number' ? json.subscriptionCount : 0;
        base.maxDevices =
          typeof json.maxDevices === 'number' && json.maxDevices > 0
            ? json.maxDevices
            : 2;
      }
    }
  } catch {
    // Keep defaults if offline or endpoint unreachable
  }

  if (base.supported) {
    try {
      const reg = await navigator.serviceWorker.getRegistration('/');
      const sub = await reg?.pushManager?.getSubscription();
      base.subscribed = Boolean(sub) && base.subscriptionCount > 0;
    } catch {
      base.subscribed = false;
    }
  }

  return base;
}

export async function enablePushNotifications(): Promise<PushToggleResult> {
  const current = await getDevicePushState();

  if (current.iosInstallRequired) {
    return {
      ok: false,
      error: 'Install Dayroll to your iPhone/iPad Home Screen first to enable notifications.',
      state: current,
    };
  }
  if (!current.supported) {
    return {
      ok: false,
      error: 'This browser does not support device push notifications.',
      state: current,
    };
  }
  if (!current.serverEnabled || !current.publicKey) {
    return {
      ok: false,
      error: 'Device notifications are not configured on this server yet.',
      state: current,
    };
  }

  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();
  if (permission !== 'granted') {
    return {
      ok: false,
      error:
        permission === 'denied'
          ? 'Notifications are blocked in your browser settings.'
          : 'Notification permission was not granted.',
      state: { ...current, permission },
    };
  }

  const reg = await getReadyServiceWorkerRegistration();
  if (!reg?.pushManager) {
    return {
      ok: false,
      error: 'Service worker is not active yet. Reload or install the production app to enable notifications.',
      state: { ...current, permission },
    };
  }

  let subscription = await reg.pushManager.getSubscription();
  if (!subscription) {
    try {
      subscription = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToUint8Array(current.publicKey) as BufferSource,
      });
    } catch {
      return {
        ok: false,
        error: 'Could not register this device for push notifications.',
        state: { ...current, permission },
      };
    }
  }

  const subJson = subscription.toJSON();
  const res = await fetch('/api/notifications/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      endpoint: subJson.endpoint,
      keys: {
        p256dh: subJson.keys?.p256dh,
        auth: subJson.keys?.auth,
      },
    }),
    cache: 'no-store',
    credentials: 'same-origin',
  });

  const body = await parseJsonSafe<{
    ok?: boolean;
    error?: string;
    subscriptionCount?: number;
    maxDevices?: number;
  }>(res);

  if (!res.ok || !body?.ok) {
    return {
      ok: false,
      error: body?.error || `Failed to save notification settings (HTTP ${res.status}).`,
      state: { ...current, permission },
    };
  }

  return {
    ok: true,
    state: {
      ...current,
      permission,
      subscribed: true,
      subscriptionCount:
        typeof body.subscriptionCount === 'number'
          ? body.subscriptionCount
          : Math.max(1, current.subscriptionCount),
      maxDevices:
        typeof body.maxDevices === 'number' ? body.maxDevices : current.maxDevices,
    },
  };
}

export async function disablePushNotifications(): Promise<PushToggleResult> {
  const current = await getDevicePushState();
  if (!current.supported) {
    return { ok: true, state: { ...current, subscribed: false } };
  }

  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager?.getSubscription();
    if (sub) {
      try {
        const res = await fetch('/api/notifications/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: sub.endpoint }),
          cache: 'no-store',
          credentials: 'same-origin',
        });
        if (!res.ok) {
          const json = await parseJsonSafe<{ error?: string }>(res);
          return {
            ok: false,
            error: json?.error || `Could not disable notifications (HTTP ${res.status}).`,
            state: current,
          };
        }
      } catch {
        return {
          ok: false,
          error: 'Could not reach the server to disable notifications.',
          state: current,
        };
      }
      await sub.unsubscribe().catch(() => {});
    }
  } catch {
    return {
      ok: false,
      error: 'Could not update browser notification settings.',
      state: current,
    };
  }

  const next = await getDevicePushState();
  return { ok: true, state: { ...next, subscribed: false } };
}

/**
 * Best-effort cleanup during logout / sign-out-all / account deletion so shared devices
 * stop receiving the previous user's Rooms & Clubs alerts.
 */
export async function unsubscribeCurrentDevicePushBestEffort(options?: {
  notifyServer?: boolean;
}): Promise<void> {
  if (!isPushSupported()) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager?.getSubscription();
    if (!sub) return;
    if (options?.notifyServer !== false && typeof fetch === 'function') {
      await fetch('/api/notifications/subscribe', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub.endpoint }),
        cache: 'no-store',
        credentials: 'same-origin',
      }).catch(() => {});
    }
    await sub.unsubscribe().catch(() => {});
  } catch {
    // Best-effort only
  }
}

