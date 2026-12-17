const GA_ID_PATTERN = /^(G|GTM)-[A-Z0-9]+$/i;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

let initializedTagId: string | null = null;
let initializedTagKind: 'ga4' | 'gtm' | null = null;

export function normalizeMeasurementId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !GA_ID_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed.toUpperCase();
}

export function getTagKind(tagId: string): 'ga4' | 'gtm' {
  return tagId.startsWith('GTM-') ? 'gtm' : 'ga4';
}

/**
 * Initializes Google Tag (GTM-...) or GA4 (G-...) without inline scripts so strict CSP holds.
 */
export function initAnalytics(overrideId?: string | null): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  const tagId = normalizeMeasurementId(
    overrideId !== undefined ? overrideId : import.meta.env.VITE_GA_MEASUREMENT_ID
  );
  if (!tagId) {
    return false;
  }

  if (initializedTagId === tagId) {
    return true;
  }

  const kind = getTagKind(tagId);

  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') {
    // gtag.js / gtm.js inspect Arguments objects in dataLayer rather than plain arrays
    window.gtag = function gtag() {
      // eslint-disable-next-line prefer-rest-params
      window.dataLayer!.push(arguments);
    };
  }

  window.gtag('js', new Date());
  if (kind === 'ga4') {
    window.gtag('config', tagId, { send_page_view: false });
  }

  const scriptPath = kind === 'gtm' ? 'gtm.js' : 'gtag/js';
  if (!document.querySelector(`script[data-ga-id="${tagId}"]`)) {
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/${scriptPath}?id=${encodeURIComponent(tagId)}`;
    script.dataset.gaId = tagId;
    document.head.appendChild(script);
  }

  initializedTagId = tagId;
  initializedTagKind = kind;
  return true;
}

export function trackPageView(pagePath: string, pageTitle?: string): void {
  if (!initializedTagId || initializedTagKind !== 'ga4' || typeof window === 'undefined') {
    return;
  }
  if (typeof window.gtag !== 'function') return;
  window.gtag('event', 'page_view', {
    page_path: pagePath,
    page_title: pageTitle ?? (typeof document !== 'undefined' ? document.title : ''),
  });
}

export function resetAnalyticsForTests(): void {
  initializedTagId = null;
  initializedTagKind = null;
}
