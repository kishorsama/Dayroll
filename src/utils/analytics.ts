import { sanitizeAnalyticsPageLocation } from './referral';

const GA_ID_PATTERN = /^(G|GTM)-[A-Z0-9]+$/i;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

let initializedTagId: string | null = null;
let initializedTagKind: 'ga4' | 'gtm' | null = null;

function getSanitizedSameOriginReferrer(): string | null {
  if (
    typeof document === 'undefined' ||
    typeof document.referrer !== 'string' ||
    !document.referrer
  ) {
    return null;
  }
  const currentOrigin =
    typeof window !== 'undefined' ? window.location?.origin : '';
  if (!currentOrigin) return null;
  try {
    const parsed = new URL(document.referrer);
    if (parsed.origin !== currentOrigin) {
      return null;
    }
    return sanitizeAnalyticsPageLocation(parsed, {});
  } catch {
    return null;
  }
}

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
  const safeLocation =
    typeof window.location?.href === 'string'
      ? sanitizeAnalyticsPageLocation(window.location.href)
      : null;
  const safeReferrer = getSanitizedSameOriginReferrer();

  if (kind === 'ga4') {
    const configParams: Record<string, unknown> = { send_page_view: false };
    if (safeLocation) {
      configParams.page_location = safeLocation;
    }
    if (safeReferrer) {
      configParams.page_referrer = safeReferrer;
    }
    window.gtag('config', tagId, configParams);
  } else {
    const gtmContext: Record<string, string> = {};
    if (safeLocation) {
      gtmContext.page_location = safeLocation;
    }
    if (safeReferrer) {
      gtmContext.page_referrer = safeReferrer;
    }
    if (Object.keys(gtmContext).length > 0) {
      window.dataLayer.push(gtmContext);
    }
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
  const eventParams: Record<string, string> = {
    page_path: pagePath,
    page_title: pageTitle ?? (typeof document !== 'undefined' ? document.title : ''),
  };
  if (typeof window.location?.origin === 'string' && window.location.origin) {
    const safeLocation = sanitizeAnalyticsPageLocation(
      `${window.location.origin}${pagePath}`,
      {}
    );
    if (safeLocation) {
      eventParams.page_location = safeLocation;
    }
  }
  const safeReferrer = getSanitizedSameOriginReferrer();
  if (safeReferrer) {
    eventParams.page_referrer = safeReferrer;
  }
  window.gtag('event', 'page_view', eventParams);
}

export interface AcquisitionEventPayload {
  acquisitionType: 'referral' | 'organic';
  referralCode?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  pageLocation?: string;
  setUserProperties?: boolean;
}

/**
 * Reports organic vs referral acquisition and short referral code to GA4 or GTM.
 */
export function trackAcquisition(payload: AcquisitionEventPayload): void {
  if (!initializedTagId || typeof window === 'undefined') {
    return;
  }

  const refCode = payload.referralCode || 'none';
  const params: Record<string, string> = {
    acquisition_type: payload.acquisitionType,
    referral_code: refCode,
  };
  if (payload.utmSource) params.campaign_source = payload.utmSource;
  if (payload.utmMedium) params.campaign_medium = payload.utmMedium;
  if (payload.utmCampaign) params.campaign_name = payload.utmCampaign;
  if (payload.pageLocation) {
    let safeLocation = sanitizeAnalyticsPageLocation(payload.pageLocation);
    if (safeLocation && payload.acquisitionType !== 'referral') {
      const sanitizedUrl = new URL(safeLocation);
      if (sanitizedUrl.searchParams.has('ref')) {
        sanitizedUrl.searchParams.delete('ref');
        safeLocation = sanitizedUrl.toString();
      }
    }
    if (safeLocation) {
      params.page_location = safeLocation;
    }
  }

  if (initializedTagKind === 'ga4' && typeof window.gtag === 'function') {
    if (payload.setUserProperties !== false) {
      window.gtag('set', 'user_properties', {
        acquisition_type: payload.acquisitionType,
        referral_code: refCode,
      });
    }
    window.gtag('event', 'app_acquisition', params);
  } else if (initializedTagKind === 'gtm' && Array.isArray(window.dataLayer)) {
    window.dataLayer.push({
      event: 'app_acquisition',
      ...params,
    });
  }
}

export function trackSignUp(
  method: 'password' | 'google',
  referralCode?: string | null
): void {
  if (!initializedTagId || typeof window === 'undefined') {
    return;
  }

  const refCode = referralCode || 'none';
  const acquisitionType = referralCode ? 'referral' : 'organic';
  const params = {
    method,
    acquisition_type: acquisitionType,
    referral_code: refCode,
  };

  if (initializedTagKind === 'ga4' && typeof window.gtag === 'function') {
    window.gtag('event', 'sign_up', params);
  } else if (initializedTagKind === 'gtm' && Array.isArray(window.dataLayer)) {
    window.dataLayer.push({
      event: 'sign_up',
      ...params,
    });
  }
}

export function trackShareApp(
  method: 'shared' | 'copied',
  hasReferralCode: boolean
): void {
  if (!initializedTagId || typeof window === 'undefined') {
    return;
  }

  const params = {
    method,
    content_type: 'app_link',
    has_referral_code: hasReferralCode ? 'true' : 'false',
  };

  if (initializedTagKind === 'ga4' && typeof window.gtag === 'function') {
    window.gtag('event', 'share', params);
  } else if (initializedTagKind === 'gtm' && Array.isArray(window.dataLayer)) {
    window.dataLayer.push({
      event: 'share',
      ...params,
    });
  }
}

export function resetAnalyticsForTests(): void {
  initializedTagId = null;
  initializedTagKind = null;
}
