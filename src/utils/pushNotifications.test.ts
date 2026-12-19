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
});

