import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  disablePushNotifications,
  enablePushNotifications,
  isIosNonStandalone,
  unsubscribeCurrentDevicePushBestEffort,
} from './pushNotifications';

describe('pushNotifications client helper', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('detects iOS non-standalone Safari accurately', () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
      platform: 'iPhone',
      maxTouchPoints: 5,
      standalone: false,
    });
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
    });
    expect(isIosNonStandalone()).toBe(true);

    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: true }),
    });
    expect(isIosNonStandalone()).toBe(false);
  });

  it('enables, disables, and cleans up push subscriptions cleanly', async () => {
    let activeSub: {
      endpoint: string;
      toJSON: () => { endpoint: string; keys: { p256dh: string; auth: string } };
      unsubscribe: ReturnType<typeof vi.fn>;
    } | null = null;

    const reg = {
      active: {},
      pushManager: {
        getSubscription: vi.fn(async () => activeSub),
        subscribe: vi.fn(async () => {
          activeSub = {
            endpoint: 'https://fcm.googleapis.com/fcm/send/dev1',
            toJSON: () => ({
              endpoint: 'https://fcm.googleapis.com/fcm/send/dev1',
              keys: { p256dh: 'AAAA', auth: 'BBBB' },
            }),
            unsubscribe: vi.fn(async () => {
              activeSub = null;
              return true;
            }),
          };
          return activeSub;
        }),
      },
    };

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/notifications/status') {
        return new Response(
          JSON.stringify({
            enabled: true,
            publicKey: 'BA' + 'A'.repeat(85),
            subscriptionCount: activeSub ? 1 : 0,
            maxDevices: 2,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/notifications/subscribe' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ ok: true, subscriptionCount: 1, maxDevices: 2 }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/notifications/subscribe' && init?.method === 'DELETE') {
        return new Response(
          JSON.stringify({ ok: true, subscriptionCount: 0, maxDevices: 2 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    });

    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('Notification', {
      permission: 'default',
      requestPermission: vi.fn(async () => 'granted'),
    });
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 Chrome/120',
      serviceWorker: {
        getRegistration: vi.fn(async () => reg),
        ready: Promise.resolve(reg),
      },
    });
    vi.stubGlobal('window', {
      PushManager: function PushManager() {},
      Notification: globalThis.Notification,
    });

    const enabled = await enablePushNotifications();
    expect(enabled.ok).toBe(true);
    expect(enabled.state.subscribed).toBe(true);

    const disabled = await disablePushNotifications();
    expect(disabled.ok).toBe(true);
    expect(disabled.state.subscribed).toBe(false);

    // Re-subscribe then test best-effort logout cleanup without calling server
    await enablePushNotifications();
    fetchMock.mockClear();
    await unsubscribeCurrentDevicePushBestEffort({ notifyServer: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(activeSub).toBeNull();
  });

  it('reuses preloaded state without extra status fetches and reports Brave/timeout errors clearly', async () => {
    const preloaded = {
      supported: true,
      iosInstallRequired: false,
      permission: 'granted' as NotificationPermission,
      serverEnabled: true,
      subscribed: false,
      subscriptionCount: 0,
      maxDevices: 2,
      publicKey: 'BA' + 'A'.repeat(85),
    };

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/notifications/subscribe' && init?.method === 'POST') {
        return new Response(
          JSON.stringify({ ok: true, subscriptionCount: 1, maxDevices: 2 }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/notifications/subscribe' && init?.method === 'DELETE') {
        return new Response(
          JSON.stringify({ ok: true, subscriptionCount: 0, maxDevices: 2 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('Notification', {
      permission: 'granted',
      requestPermission: vi.fn(async () => 'granted'),
    });

    const regAbort = {
      active: {},
      pushManager: {
        getSubscription: vi.fn(async () => null),
        subscribe: vi.fn(async () => {
          const err = new Error('Registration failed - push service error');
          err.name = 'AbortError';
          throw err;
        }),
      },
    };
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 Chrome/120',
      brave: {},
      serviceWorker: {
        getRegistration: vi.fn(async () => regAbort),
        ready: Promise.resolve(regAbort),
      },
    });
    vi.stubGlobal('window', {
      PushManager: function PushManager() {},
      Notification: globalThis.Notification,
    });

    const braveErr = await enablePushNotifications(preloaded);
    expect(braveErr.ok).toBe(false);
    if (!braveErr.ok) {
      expect(braveErr.error).toContain('Use Google services for push messaging');
    }
    expect(fetchMock).not.toHaveBeenCalled();

    const regHang = {
      active: {},
      pushManager: {
        getSubscription: vi.fn(async () => null),
        subscribe: vi.fn(() => new Promise(() => {})),
      },
    };
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 Chrome/120',
      serviceWorker: {
        getRegistration: vi.fn(async () => regHang),
        ready: Promise.resolve(regHang),
      },
    });

    const timeoutErr = await enablePushNotifications(preloaded, {
      subscribeTimeoutMs: 25,
    });
    expect(timeoutErr.ok).toBe(false);
    if (!timeoutErr.ok) {
      expect(timeoutErr.error).toContain('timed out');
    }
    expect(fetchMock).not.toHaveBeenCalled();

    // Verify disablePushNotifications uses preloaded state + DELETE response count
    let activeSub: { endpoint: string; unsubscribe: () => Promise<boolean> } | null = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/dev1',
      unsubscribe: vi.fn(async () => {
        activeSub = null;
        return true;
      }),
    };
    const regOk = {
      active: {},
      pushManager: {
        getSubscription: vi.fn(async () => activeSub),
      },
    };
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 Chrome/120',
      serviceWorker: {
        getRegistration: vi.fn(async () => regOk),
        ready: Promise.resolve(regOk),
      },
    });
    const disabled = await disablePushNotifications({
      ...preloaded,
      subscribed: true,
      subscriptionCount: 1,
    });
    expect(disabled.ok).toBe(true);
    expect(disabled.state.subscriptionCount).toBe(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/notifications/subscribe',
      expect.objectContaining({ method: 'DELETE' })
    );
  });

  it('unsubscribes a newly created browser subscription when server registration fails', async () => {
    const preloaded = {
      supported: true,
      iosInstallRequired: false,
      permission: 'granted' as NotificationPermission,
      serverEnabled: true,
      subscribed: false,
      subscriptionCount: 0,
      maxDevices: 2,
      publicKey: 'BA' + 'A'.repeat(85),
    };

    const unsubscribe = vi.fn(async () => true);
    const createdSub = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/orphan',
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/orphan',
        keys: { p256dh: 'p', auth: 'a' },
      }),
      unsubscribe,
    };

    const reg = {
      active: {},
      pushManager: {
        getSubscription: vi.fn(async () => null),
        subscribe: vi.fn(async () => createdSub),
      },
    };
    vi.stubGlobal('Notification', {
      permission: 'granted',
      requestPermission: vi.fn(async () => 'granted'),
    });
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 Chrome/120',
      serviceWorker: {
        getRegistration: vi.fn(async () => reg),
        ready: Promise.resolve(reg),
      },
    });
    vi.stubGlobal('window', {
      PushManager: function PushManager() {},
      Notification: globalThis.Notification,
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ error: 'Conflict' }), { status: 409 }))
    );

    const failRes = await enablePushNotifications(preloaded);
    expect(failRes.ok).toBe(false);
    expect(unsubscribe).toHaveBeenCalledTimes(1);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      })
    );
    const netRes = await enablePushNotifications(preloaded);
    expect(netRes.ok).toBe(false);
    expect(unsubscribe).toHaveBeenCalledTimes(2);
  });
});

