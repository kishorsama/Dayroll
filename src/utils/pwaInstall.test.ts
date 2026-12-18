import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  canOfferManualInstall,
  detectInstallPlatform,
  dismissInstallPrompt,
  initPwaInstallMonitor,
  isMobilePlatform,
  isStandalonePwa,
  PWA_INSTALL_DISMISSED_AT_KEY,
  PWA_INSTALL_SNOOZE_MS,
  readInstallPromptDismissedAt,
  resetPwaInstallForTests,
  shouldAutoShowInstallBanner,
  triggerNativeInstallPrompt,
  writeInstallPromptDismissedAt,
  type BeforeInstallPromptEvent,
} from './pwaInstall';

function makeMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return [...store.keys()][index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

describe('pwaInstall utilities', () => {
  afterEach(() => {
    resetPwaInstallForTests();
    vi.unstubAllGlobals();
  });

  it('detects browser and OS platforms accurately', () => {
    expect(
      detectInstallPlatform(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
        5
      )
    ).toBe('ios-safari');

    expect(
      detectInstallPlatform(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
        5
      )
    ).toBe('ios-safari');

    expect(
      detectInstallPlatform(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1',
        5
      )
    ).toBe('ios-browser');

    expect(
      detectInstallPlatform(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
        0
      )
    ).toBe('macos-safari');

    expect(
      detectInstallPlatform(
        'Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0',
        5
      )
    ).toBe('android-firefox');

    expect(
      detectInstallPlatform(
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.6367.82 Mobile Safari/537.36',
        5
      )
    ).toBe('android-chromium');

    expect(
      detectInstallPlatform(
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        0
      )
    ).toBe('desktop-chromium');

    expect(
      detectInstallPlatform(
        'Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0',
        0
      )
    ).toBe('desktop-other');

    expect(isMobilePlatform('ios-safari')).toBe(true);
    expect(isMobilePlatform('android-chromium')).toBe(true);
    expect(isMobilePlatform('macos-safari')).toBe(false);
    expect(isMobilePlatform('desktop-chromium')).toBe(false);
    expect(isMobilePlatform('desktop-other')).toBe(false);
  });

  it('detects standalone display modes, iOS standalone, and TWA referrer', () => {
    vi.stubGlobal('window', {
      matchMedia: (q: string) => ({
        matches: q === '(display-mode: standalone)',
      }),
      navigator: {},
    });
    expect(isStandalonePwa()).toBe(true);

    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      navigator: { standalone: true },
    });
    expect(isStandalonePwa()).toBe(true);

    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      navigator: {},
    });
    vi.stubGlobal('document', { referrer: 'android-app://com.example.dayroll' });
    expect(isStandalonePwa()).toBe(true);

    vi.stubGlobal('document', { referrer: 'https://dayroll.example.com/' });
    expect(isStandalonePwa()).toBe(false);
  });

  it('persists and reads snooze timestamps safely', () => {
    const storage = makeMemoryStorage();
    expect(readInstallPromptDismissedAt(storage)).toBeNull();
    writeInstallPromptDismissedAt(1_700_000_000_000, storage);
    expect(storage.getItem(PWA_INSTALL_DISMISSED_AT_KEY)).toBe('1700000000000');
    expect(readInstallPromptDismissedAt(storage)).toBe(1_700_000_000_000);
    writeInstallPromptDismissedAt(null, storage);
    expect(readInstallPromptDismissedAt(storage)).toBeNull();
  });

  it('evaluates auto-banner eligibility across platforms, delays, snooze, and blockers', () => {
    const nowMs = 1_700_000_000_000;
    const base = {
      isStandalone: false,
      installedInSession: false,
      hasNativePrompt: true,
      platform: 'desktop-chromium' as const,
      dismissedAtMs: null,
      nowMs,
      isBlockedByUi: false,
      delayElapsed: true,
    };

    expect(shouldAutoShowInstallBanner(base)).toBe(true);
    expect(shouldAutoShowInstallBanner({ ...base, isStandalone: true })).toBe(false);
    expect(shouldAutoShowInstallBanner({ ...base, installedInSession: true })).toBe(
      false
    );
    expect(shouldAutoShowInstallBanner({ ...base, isBlockedByUi: true })).toBe(false);
    expect(shouldAutoShowInstallBanner({ ...base, delayElapsed: false })).toBe(false);

    // Snoozed within 7 days -> hidden; after 7 days -> shown again
    expect(
      shouldAutoShowInstallBanner({
        ...base,
        dismissedAtMs: nowMs - PWA_INSTALL_SNOOZE_MS + 1000,
      })
    ).toBe(false);
    expect(
      shouldAutoShowInstallBanner({
        ...base,
        dismissedAtMs: nowMs - PWA_INSTALL_SNOOZE_MS,
      })
    ).toBe(true);

    // Without native prompt: iOS & Android Firefox auto-show, desktop Chromium/other wait
    expect(
      shouldAutoShowInstallBanner({
        ...base,
        hasNativePrompt: false,
        platform: 'ios-safari',
      })
    ).toBe(true);
    expect(
      shouldAutoShowInstallBanner({
        ...base,
        hasNativePrompt: false,
        platform: 'ios-browser',
      })
    ).toBe(true);
    expect(
      shouldAutoShowInstallBanner({
        ...base,
        hasNativePrompt: false,
        platform: 'android-firefox',
      })
    ).toBe(true);
    expect(
      shouldAutoShowInstallBanner({
        ...base,
        hasNativePrompt: false,
        platform: 'desktop-chromium',
      })
    ).toBe(false);
    expect(
      shouldAutoShowInstallBanner({
        ...base,
        hasNativePrompt: false,
        platform: 'desktop-other',
      })
    ).toBe(false);

    expect(canOfferManualInstall('desktop-other', false, false, false)).toBe(false);
    expect(canOfferManualInstall('desktop-other', true, false, false)).toBe(true);
    expect(canOfferManualInstall('ios-safari', false, false, false)).toBe(true);
    expect(canOfferManualInstall('ios-safari', false, true, false)).toBe(false);
  });

  it('captures beforeinstallprompt, prompts once, and clears state on appinstalled', async () => {
    const listeners = new Map<string, Set<(ev: Event) => void>>();
    const storage = makeMemoryStorage();

    const fakeWindow = {
      navigator: {
        userAgent:
          'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0 Mobile Safari/537.36',
        maxTouchPoints: 5,
      },
      matchMedia: () => ({
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
      addEventListener(type: string, fn: (ev: Event) => void) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: (ev: Event) => void) {
        listeners.get(type)?.delete(fn);
      },
    };

    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('navigator', fakeWindow.navigator);
    vi.stubGlobal('localStorage', storage);
    vi.stubGlobal('document', { referrer: '' });

    initPwaInstallMonitor();

    const preventDefault = vi.fn();
    const prompt = vi.fn(async () => {});
    const fakeEvent = {
      type: 'beforeinstallprompt',
      platforms: ['web'],
      preventDefault,
      prompt,
      userChoice: Promise.resolve({ outcome: 'dismissed' as const, platform: 'web' }),
    } as unknown as BeforeInstallPromptEvent;

    for (const fn of listeners.get('beforeinstallprompt') ?? []) {
      fn(fakeEvent);
    }

    expect(preventDefault).toHaveBeenCalledTimes(1);

    const outcome = await triggerNativeInstallPrompt();
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(outcome).toBe('dismissed');
    expect(readInstallPromptDismissedAt(storage)).not.toBeNull();

    // Second prompt call without a new event returns unavailable
    expect(await triggerNativeInstallPrompt()).toBe('unavailable');

    // appinstalled clears dismiss timestamp and suppresses further prompts
    for (const fn of listeners.get('appinstalled') ?? []) {
      fn({ type: 'appinstalled' } as Event);
    }
    expect(readInstallPromptDismissedAt(storage)).toBeNull();

    dismissInstallPrompt(123_456);
    expect(readInstallPromptDismissedAt(storage)).toBe(123_456);
  });
});

