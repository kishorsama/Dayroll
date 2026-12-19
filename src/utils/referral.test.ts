import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendReferralToGoogleAuthUrl,
  buildAppShareUrl,
  captureReferralArrival,
  clearStoredReferralCode,
  getStoredReferralCode,
  normalizeReferralCode,
  REFERRAL_STORAGE_KEY,
  REFERRAL_TRACKED_SESSION_KEY,
  sanitizeAnalyticsPageLocation,
  saveReferralCode,
  shareApp,
} from './referral';

function installStorageMocks() {
  const local = new Map<string, string>();
  const session = new Map<string, string>();

  const makeStore = (map: Map<string, string>) => ({
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
    clear: () => map.clear(),
  });

  Object.defineProperty(globalThis, 'localStorage', {
    value: makeStore(local),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(globalThis, 'sessionStorage', {
    value: makeStore(session),
    configurable: true,
    writable: true,
  });

  return { local, session };
}

describe('referral helpers', () => {
  beforeEach(() => {
    installStorageMocks();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('normalizes valid short referral codes and rejects invalid input', () => {
    expect(normalizeReferralCode(' ab12cd34 ')).toBe('AB12CD34');
    expect(normalizeReferralCode('SHORT')).toBeNull();
    expect(normalizeReferralCode('TOO_LONG_CODE_12345')).toBeNull();
    expect(normalizeReferralCode('BAD-CODE!')).toBeNull();
    expect(normalizeReferralCode(null)).toBeNull();
  });

  it('builds share URLs with UTM params and optional short ref code', () => {
    expect(buildAppShareUrl('k7m9p2qx', 'https://dayroll.app')).toBe(
      'https://dayroll.app/?ref=K7M9P2QX&utm_source=app_share&utm_medium=referral'
    );
    expect(buildAppShareUrl(null, 'https://dayroll.app')).toBe(
      'https://dayroll.app/?utm_source=app_share&utm_medium=referral'
    );
  });

  it('preserves first-touch referral code and appends it to Google OAuth URL', () => {
    expect(saveReferralCode('alice123')).toBe('ALICE123');
    expect(saveReferralCode('bob99999')).toBe('ALICE123');
    expect(getStoredReferralCode()).toBe('ALICE123');
    expect(appendReferralToGoogleAuthUrl()).toBe('/api/auth/google?ref=ALICE123');

    clearStoredReferralCode();
    expect(getStoredReferralCode()).toBeNull();
    expect(appendReferralToGoogleAuthUrl()).toBe('/api/auth/google');
  });

  it('captures referral arrival once per session and cleans URL params', () => {
    const replaceState = vi.fn();
    vi.stubGlobal('window', {
      location: {
        href: 'https://dayroll.app/?ref=k7m9p2qx&utm_source=app_share&utm_medium=referral',
      },
      history: { replaceState },
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    });

    const arrival = captureReferralArrival({ deferUrlCleanupMs: 0 });
    expect(arrival).toEqual({
      referralCode: 'K7M9P2QX',
      utmSource: 'app_share',
      utmMedium: 'referral',
      utmCampaign: null,
      acquisitionType: 'referral',
      pageLocation:
        'https://dayroll.app/?ref=K7M9P2QX&utm_source=app_share&utm_medium=referral',
      setUserProperties: true,
    });
    expect(localStorage.getItem(REFERRAL_STORAGE_KEY)).toBe('K7M9P2QX');
    expect(sessionStorage.getItem(REFERRAL_TRACKED_SESSION_KEY)).toBe('1');
    expect(replaceState).toHaveBeenCalledWith({}, '', '/');

    // Second call in same session is skipped
    expect(captureReferralArrival({ deferUrlCleanupMs: 0 })).toBeNull();
  });

  it('sanitizes invite/share capability codes, arbitrary query params, and hashes from pageLocation', () => {
    expect(
      sanitizeAnalyticsPageLocation(
        'https://dayroll.app/share/ABCD-1234?room=secret&token=xyz#frag'
      )
    ).toBe('https://dayroll.app/share');
    expect(
      sanitizeAnalyticsPageLocation(
        'https://dayroll.app/invite/WXYZ-9876?ref=k7m9p2qx&auth_error=bad#top'
      )
    ).toBe('https://dayroll.app/invite?ref=K7M9P2QX');
    expect(
      sanitizeAnalyticsPageLocation(
        'https://dayroll.app/arbitrary/secret/path?foo=bar'
      )
    ).toBe('https://dayroll.app/');

    vi.stubGlobal('window', {
      location: {
        href: 'https://dayroll.app/share/ABCD-1234?room=room123&auth_error=denied#frag',
      },
      history: { replaceState: vi.fn(), state: { kept: true } },
      setTimeout: vi.fn(),
    });
    const arrival = captureReferralArrival();
    expect(arrival?.pageLocation).toBe('https://dayroll.app/share');
  });

  it('keeps first-touch referral code consistent across storage and arrival payload', () => {
    saveReferralCode('ALICE123');
    const replaceState = vi.fn();
    vi.stubGlobal('window', {
      location: {
        href: 'https://dayroll.app/?ref=BOB99999&utm_source=app_share&utm_medium=referral',
      },
      history: { replaceState, state: { view: 'home' } },
      setTimeout: (fn: () => void) => {
        fn();
        return 1;
      },
    });

    const arrival = captureReferralArrival({ deferUrlCleanupMs: 0 });
    expect(arrival?.referralCode).toBe('ALICE123');
    expect(arrival?.acquisitionType).toBe('referral');
    expect(arrival?.setUserProperties).toBe(true);
    expect(arrival?.pageLocation).toBe(
      'https://dayroll.app/?ref=ALICE123&utm_source=app_share&utm_medium=referral'
    );
    expect(replaceState).toHaveBeenCalledWith({ view: 'home' }, '', '/');
  });

  it('classifies visits without ref/utm as organic without overwriting stored referrer user property', () => {
    saveReferralCode('ALICE123');
    vi.stubGlobal('window', {
      location: { href: 'https://dayroll.app/' },
      history: { replaceState: vi.fn() },
      setTimeout: vi.fn(),
    });

    const arrival = captureReferralArrival();
    expect(arrival?.acquisitionType).toBe('organic');
    expect(arrival?.referralCode).toBeNull();
    expect(arrival?.setUserProperties).toBe(false);
    expect(getStoredReferralCode()).toBe('ALICE123');
  });

  it('classifies visits without ref/utm as organic', () => {
    vi.stubGlobal('window', {
      location: { href: 'https://dayroll.app/' },
      history: { replaceState: vi.fn() },
      setTimeout: vi.fn(),
    });

    const arrival = captureReferralArrival();
    expect(arrival?.acquisitionType).toBe('organic');
    expect(arrival?.referralCode).toBeNull();
    expect(arrival?.setUserProperties).toBe(true);
  });

  it('shares via Web Share API when available and falls back to clipboard', async () => {
    const shareMock = vi.fn(async () => {});
    const writeTextMock = vi.fn(async () => {});

    vi.stubGlobal('window', {
      location: { origin: 'https://dayroll.app' },
    });
    vi.stubGlobal('navigator', {
      share: shareMock,
      clipboard: { writeText: writeTextMock },
    });

    expect(await shareApp('K7M9P2QX')).toBe('shared');
    expect(shareMock).toHaveBeenCalledWith({
      title: 'Dayroll',
      text: 'Track your attendance easily with Dayroll.',
      url: 'https://dayroll.app/?ref=K7M9P2QX&utm_source=app_share&utm_medium=referral',
    });

    // User cancellation returns 'cancelled' without triggering clipboard fallback
    shareMock.mockRejectedValueOnce(Object.assign(new Error('cancel'), { name: 'AbortError' }));
    expect(await shareApp('K7M9P2QX')).toBe('cancelled');
    expect(writeTextMock).not.toHaveBeenCalled();

    // Without Web Share API, copies to clipboard
    vi.stubGlobal('navigator', {
      clipboard: { writeText: writeTextMock },
    });
    expect(await shareApp('K7M9P2QX')).toBe('copied');
    expect(writeTextMock).toHaveBeenCalledWith(
      'https://dayroll.app/?ref=K7M9P2QX&utm_source=app_share&utm_medium=referral'
    );
  });
});

