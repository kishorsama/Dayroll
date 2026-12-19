import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  initAnalytics,
  normalizeMeasurementId,
  resetAnalyticsForTests,
  trackAcquisition,
  trackPageView,
  trackShareApp,
  trackSignUp,
} from './analytics';

describe('Google Tag / GA4 analytics helper', () => {
  afterEach(() => {
    resetAnalyticsForTests();
    vi.unstubAllGlobals();
  });

  it('validates G- and GTM- tag IDs cleanly', () => {
    expect(normalizeMeasurementId(' G-ABC123XYZ ')).toBe('G-ABC123XYZ');
    expect(normalizeMeasurementId('gtm-kwrtpx4v')).toBe('GTM-KWRTPX4V');
    expect(normalizeMeasurementId('UA-12345-1')).toBeNull();
    expect(normalizeMeasurementId('G-bad id!')).toBeNull();
    expect(normalizeMeasurementId('')).toBeNull();
    expect(normalizeMeasurementId(undefined)).toBeNull();
  });

  it('is a safe no-op when tag ID is missing or invalid', () => {
    const fakeWindow: Record<string, unknown> = {};
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', {
      querySelector: vi.fn(() => null),
      createElement: vi.fn(),
      head: { appendChild: vi.fn() },
    });

    expect(initAnalytics('')).toBe(false);
    expect(initAnalytics('not-a-ga-id')).toBe(false);
    expect(fakeWindow.dataLayer).toBeUndefined();
    trackPageView('/privacy', 'Privacy');
  });

  it('loads gtm.js once for GTM- container IDs without inline scripts', () => {
    const appendedScripts: Array<{
      async?: boolean;
      src?: string;
      dataset: Record<string, string>;
    }> = [];
    const fakeWindow: {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
    } = {};

    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', {
      title: 'Dayroll',
      querySelector: (selector: string) =>
        appendedScripts.find((s) => selector.includes(s.dataset.gaId)) ?? null,
      createElement: () => ({ async: false, src: '', dataset: {} }),
      head: {
        appendChild: (el: {
          async?: boolean;
          src?: string;
          dataset: Record<string, string>;
        }) => {
          appendedScripts.push(el);
        },
      },
    });

    expect(initAnalytics('GTM-KWRTPX4V')).toBe(true);
    expect(initAnalytics('GTM-KWRTPX4V')).toBe(true); // idempotent
    expect(appendedScripts).toHaveLength(1);
    expect(appendedScripts[0]).toMatchObject({
      async: true,
      src: 'https://www.googletagmanager.com/gtm.js?id=GTM-KWRTPX4V',
      dataset: { gaId: 'GTM-KWRTPX4V' },
    });

    // Matches Google's GTM tag init: gtag('js', new Date()) without manual duplicate page_view
    trackPageView('/privacy', 'Privacy Policy — Dayroll');
    expect(fakeWindow.dataLayer).toHaveLength(1);
    expect(Array.from(fakeWindow.dataLayer![0] as ArrayLike<unknown>)[0]).toBe('js');
  });

  it('loads gtag.js once for G- IDs and records SPA page views', () => {
    const appendedScripts: Array<{
      async?: boolean;
      src?: string;
      dataset: Record<string, string>;
    }> = [];
    const fakeWindow: {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
    } = {};

    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', {
      title: 'Dayroll',
      querySelector: (selector: string) =>
        appendedScripts.find((s) => selector.includes(s.dataset.gaId)) ?? null,
      createElement: () => ({ async: false, src: '', dataset: {} }),
      head: {
        appendChild: (el: {
          async?: boolean;
          src?: string;
          dataset: Record<string, string>;
        }) => {
          appendedScripts.push(el);
        },
      },
    });

    expect(initAnalytics('G-TEST9988')).toBe(true);
    expect(appendedScripts).toHaveLength(1);
    expect(appendedScripts[0]).toMatchObject({
      async: true,
      src: 'https://www.googletagmanager.com/gtag/js?id=G-TEST9988',
      dataset: { gaId: 'G-TEST9988' },
    });

    trackPageView('/privacy', 'Privacy Policy — Dayroll');
    expect(fakeWindow.dataLayer).toHaveLength(3);
    expect(Array.from(fakeWindow.dataLayer![1] as ArrayLike<unknown>)).toEqual([
      'config',
      'G-TEST9988',
      { send_page_view: false },
    ]);
    expect(Array.from(fakeWindow.dataLayer![2] as ArrayLike<unknown>)).toEqual([
      'event',
      'page_view',
      { page_path: '/privacy', page_title: 'Privacy Policy — Dayroll' },
    ]);
  });

  it('tracks organic vs referral acquisition, signups, and shares for GA4', () => {
    const fakeWindow: {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
    } = {};

    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', {
      title: 'Dayroll',
      querySelector: () => null,
      createElement: () => ({ async: false, src: '', dataset: {} }),
      head: { appendChild: vi.fn() },
    });

    initAnalytics('G-TEST9988');
    trackAcquisition({
      acquisitionType: 'referral',
      referralCode: 'K7M9P2QX',
      utmSource: 'app_share',
      utmMedium: 'referral',
      pageLocation: 'https://dayroll.app/?ref=K7M9P2QX',
    });
    trackSignUp('password', 'K7M9P2QX');
    trackShareApp('copied', true);

    const calls = fakeWindow.dataLayer!.map((entry) =>
      Array.from(entry as ArrayLike<unknown>)
    );
    expect(calls).toContainEqual([
      'set',
      'user_properties',
      { acquisition_type: 'referral', referral_code: 'K7M9P2QX' },
    ]);
    expect(calls).toContainEqual([
      'event',
      'app_acquisition',
      {
        acquisition_type: 'referral',
        referral_code: 'K7M9P2QX',
        campaign_source: 'app_share',
        campaign_medium: 'referral',
        page_location: 'https://dayroll.app/?ref=K7M9P2QX',
      },
    ]);
    expect(calls).toContainEqual([
      'event',
      'sign_up',
      {
        method: 'password',
        acquisition_type: 'referral',
        referral_code: 'K7M9P2QX',
      },
    ]);
    expect(calls).toContainEqual([
      'event',
      'share',
      {
        method: 'copied',
        content_type: 'app_link',
        has_referral_code: 'true',
      },
    ]);
  });

  it('sanitizes page_location in config, page_view, and acquisition events and respects setUserProperties=false', () => {
    const fakeWindow: {
      location: { href: string; origin: string };
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
    } = {
      location: {
        href: 'https://dayroll.app/share/ABCD-1234?room=secret#hash',
        origin: 'https://dayroll.app',
      },
    };

    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', {
      title: 'Shared Setup',
      querySelector: () => null,
      createElement: () => ({ async: false, src: '', dataset: {} }),
      head: { appendChild: vi.fn() },
    });

    initAnalytics('G-TEST9988');
    trackPageView('/share', 'Shared Setup');
    trackAcquisition({
      acquisitionType: 'organic',
      referralCode: null,
      pageLocation: 'https://dayroll.app/invite/ZXCV-1234?token=abc#frag',
      setUserProperties: false,
    });

    const calls = fakeWindow.dataLayer!.map((entry) =>
      Array.from(entry as ArrayLike<unknown>)
    );
    expect(calls).toContainEqual([
      'config',
      'G-TEST9988',
      { send_page_view: false, page_location: 'https://dayroll.app/share' },
    ]);
    expect(calls).toContainEqual([
      'event',
      'page_view',
      {
        page_path: '/share',
        page_title: 'Shared Setup',
        page_location: 'https://dayroll.app/share',
      },
    ]);
    expect(calls.some((c) => c[0] === 'set' && c[1] === 'user_properties')).toBe(false);
    expect(calls).toContainEqual([
      'event',
      'app_acquisition',
      {
        acquisition_type: 'organic',
        referral_code: 'none',
        page_location: 'https://dayroll.app/invite',
      },
    ]);
  });

  it('pushes sanitized page_location and same-origin page_referrer for GTM and strips ref on organic acquisition', () => {
    const fakeWindow: {
      location: { href: string; origin: string };
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
    } = {
      location: {
        href: 'https://dayroll.app/invite/ABCD-1234?room=secret#hash',
        origin: 'https://dayroll.app',
      },
    };

    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', {
      title: 'Room Invite',
      referrer: 'https://dayroll.app/share/WXYZ-9876?token=secret#frag',
      querySelector: () => null,
      createElement: () => ({ async: false, src: '', dataset: {} }),
      head: { appendChild: vi.fn() },
    });

    expect(initAnalytics('GTM-KWRTPX4V')).toBe(true);
    expect(fakeWindow.dataLayer).toContainEqual({
      page_location: 'https://dayroll.app/invite',
      page_referrer: 'https://dayroll.app/share',
    });

    trackAcquisition({
      acquisitionType: 'organic',
      referralCode: null,
      pageLocation: 'https://dayroll.app/invite/ZXCV-1234?ref=FAKE1234&utm_source=x',
      setUserProperties: false,
    });
    expect(fakeWindow.dataLayer).toContainEqual({
      event: 'app_acquisition',
      acquisition_type: 'organic',
      referral_code: 'none',
      page_location: 'https://dayroll.app/invite?utm_source=x',
    });
  });

  it('sanitizes same-origin page_referrer in GA4 config and page_view while leaving cross-origin referrers alone', () => {
    const fakeWindow: {
      location: { href: string; origin: string };
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
    } = {
      location: {
        href: 'https://dayroll.app/',
        origin: 'https://dayroll.app',
      },
    };
    const doc = {
      title: 'Dayroll',
      referrer: 'https://dayroll.app/invite/ABCD-1234?room=secret',
      querySelector: () => null,
      createElement: () => ({ async: false, src: '', dataset: {} }),
      head: { appendChild: vi.fn() },
    };

    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', doc);

    initAnalytics('G-TEST9988');
    trackPageView('/privacy', 'Privacy Policy — Dayroll');
    doc.referrer = 'https://google.com/search?q=dayroll';
    trackPageView('/terms', 'Terms — Dayroll');

    const calls = fakeWindow.dataLayer!.map((entry) =>
      Array.from(entry as ArrayLike<unknown>)
    );
    expect(calls).toContainEqual([
      'config',
      'G-TEST9988',
      {
        send_page_view: false,
        page_location: 'https://dayroll.app/',
        page_referrer: 'https://dayroll.app/invite',
      },
    ]);
    expect(calls).toContainEqual([
      'event',
      'page_view',
      {
        page_path: '/privacy',
        page_title: 'Privacy Policy — Dayroll',
        page_location: 'https://dayroll.app/privacy',
        page_referrer: 'https://dayroll.app/invite',
      },
    ]);
    expect(calls).toContainEqual([
      'event',
      'page_view',
      {
        page_path: '/terms',
        page_title: 'Terms — Dayroll',
        page_location: 'https://dayroll.app/terms',
      },
    ]);
  });
});
