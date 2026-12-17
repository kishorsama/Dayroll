import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  initAnalytics,
  normalizeMeasurementId,
  resetAnalyticsForTests,
  trackPageView,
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
});
