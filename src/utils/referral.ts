import { resolveAppRoute, type AppRoute } from './appRoute';

export const REFERRAL_STORAGE_KEY = 'dayroll_ref_code';
export const REFERRAL_TRACKED_SESSION_KEY = 'dayroll_ref_tracked';

const REFERRAL_CODE_PATTERN = /^[A-Z0-9]{6,16}$/;
const REFERRAL_URL_PARAMS = [
  'ref',
  'utm_source',
  'utm_medium',
  'utm_campaign',
] as const;

const CANONICAL_ROUTE_PATHS: Record<AppRoute, string> = {
  app: '/',
  privacy: '/privacy',
  terms: '/terms',
  credits: '/credits',
  invite: '/invite',
  share: '/share',
};

export type ShareAppResult = 'shared' | 'copied' | 'cancelled' | 'error';

export interface ReferralArrivalInfo {
  referralCode: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  acquisitionType: 'referral' | 'organic';
  pageLocation: string;
  setUserProperties: boolean;
}

function readLocalStorage(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLocalStorage(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

function removeLocalStorage(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

function readSessionStorage(key: string): string | null {
  try {
    if (typeof sessionStorage === 'undefined') return null;
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeSessionStorage(key: string, value: string): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    sessionStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

export function normalizeReferralCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned || !REFERRAL_CODE_PATTERN.test(cleaned)) {
    return null;
  }
  return cleaned;
}

function sanitizeParamValue(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().slice(0, 64).replace(/[^a-zA-Z0-9_.-]/g, '');
  return cleaned || null;
}

function getCanonicalAnalyticsPath(pathname: string): string {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/invite' || normalized === '/share') {
    return normalized;
  }
  return CANONICAL_ROUTE_PATHS[resolveAppRoute(normalized)];
}

/**
 * Strips invite/share capability codes, arbitrary query parameters, and hash fragments
 * before any URL is forwarded to third-party analytics.
 */
export function sanitizeAnalyticsPageLocation(
  rawUrl: string | URL,
  allowedParams?: {
    ref?: string | null;
    utmSource?: string | null;
    utmMedium?: string | null;
    utmCampaign?: string | null;
  }
): string | null {
  try {
    const parsed = rawUrl instanceof URL ? rawUrl : new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    const safePath = getCanonicalAnalyticsPath(parsed.pathname);
    const safe = new URL(safePath, parsed.origin);

    const ref =
      allowedParams !== undefined
        ? normalizeReferralCode(allowedParams.ref)
        : normalizeReferralCode(parsed.searchParams.get('ref'));
    const utmSource =
      allowedParams !== undefined
        ? sanitizeParamValue(allowedParams.utmSource ?? null)
        : sanitizeParamValue(parsed.searchParams.get('utm_source'));
    const utmMedium =
      allowedParams !== undefined
        ? sanitizeParamValue(allowedParams.utmMedium ?? null)
        : sanitizeParamValue(parsed.searchParams.get('utm_medium'));
    const utmCampaign =
      allowedParams !== undefined
        ? sanitizeParamValue(allowedParams.utmCampaign ?? null)
        : sanitizeParamValue(parsed.searchParams.get('utm_campaign'));

    if (ref) safe.searchParams.set('ref', ref);
    if (utmSource) safe.searchParams.set('utm_source', utmSource);
    if (utmMedium) safe.searchParams.set('utm_medium', utmMedium);
    if (utmCampaign) safe.searchParams.set('utm_campaign', utmCampaign);
    return safe.toString();
  } catch {
    return null;
  }
}

export function getStoredReferralCode(): string | null {
  return normalizeReferralCode(readLocalStorage(REFERRAL_STORAGE_KEY));
}

/**
 * First-touch referral storage: saves a valid code only if none is already stored
 * so an initial referrer isn't accidentally overwritten by a later generic link.
 */
export function saveReferralCode(raw: unknown): string | null {
  const existing = getStoredReferralCode();
  if (existing) return existing;
  const normalized = normalizeReferralCode(raw);
  if (!normalized) return null;
  writeLocalStorage(REFERRAL_STORAGE_KEY, normalized);
  return normalized;
}

export function clearStoredReferralCode(): void {
  removeLocalStorage(REFERRAL_STORAGE_KEY);
}

export function buildAppShareUrl(
  referralCode?: string | null,
  origin?: string
): string {
  const resolvedOrigin =
    origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  const url = new URL('/', resolvedOrigin || 'https://dayroll.local');
  const normalized = normalizeReferralCode(referralCode);
  if (normalized) {
    url.searchParams.set('ref', normalized);
  }
  url.searchParams.set('utm_source', 'app_share');
  url.searchParams.set('utm_medium', 'referral');
  return resolvedOrigin ? url.toString() : `${url.pathname}${url.search}`;
}

export function appendReferralToGoogleAuthUrl(
  baseUrl = '/api/auth/google',
  referralCode?: string | null
): string {
  const code =
    referralCode !== undefined
      ? normalizeReferralCode(referralCode)
      : getStoredReferralCode();
  if (!code) return baseUrl;
  const separator = baseUrl.includes('?') ? '&' : '?';
  return `${baseUrl}${separator}ref=${encodeURIComponent(code)}`;
}

/**
 * Reads URL referral/UTM params once per session, persists first-touch `ref` in localStorage,
 * and cleans referral/UTM params from the visible URL bar (deferred slightly so GTM can read them).
 */
export function captureReferralArrival(options?: {
  deferUrlCleanupMs?: number;
}): ReferralArrivalInfo | null {
  if (typeof window === 'undefined') return null;

  const url = new URL(window.location.href);
  const rawRef = url.searchParams.get('ref');
  const urlRef = normalizeReferralCode(rawRef);
  const utmSource = sanitizeParamValue(url.searchParams.get('utm_source'));
  const utmMedium = sanitizeParamValue(url.searchParams.get('utm_medium'));
  const utmCampaign = sanitizeParamValue(url.searchParams.get('utm_campaign'));

  const savedRef = urlRef ? saveReferralCode(urlRef) : null;

  const hasTrackingParams = REFERRAL_URL_PARAMS.some((key) =>
    url.searchParams.has(key)
  );
  if (hasTrackingParams) {
    const cleanUrl = () => {
      try {
        const current = new URL(window.location.href);
        let changed = false;
        for (const key of REFERRAL_URL_PARAMS) {
          if (current.searchParams.has(key)) {
            current.searchParams.delete(key);
            changed = true;
          }
        }
        if (changed) {
          window.history.replaceState(
            window.history.state ?? {},
            '',
            current.pathname + current.search + current.hash
          );
        }
      } catch {
        // ignore history errors
      }
    };

    const delayMs = options?.deferUrlCleanupMs ?? 1500;
    if (delayMs > 0) {
      window.setTimeout(cleanUrl, delayMs);
    } else {
      cleanUrl();
    }
  }

  if (readSessionStorage(REFERRAL_TRACKED_SESSION_KEY) === '1') {
    return null;
  }
  writeSessionStorage(REFERRAL_TRACKED_SESSION_KEY, '1');

  const storedRef = getStoredReferralCode();
  const effectiveRef = savedRef ?? storedRef;
  const isReferral = Boolean(
    urlRef || utmMedium === 'referral' || utmSource === 'app_share'
  );
  const reportedRef = isReferral ? effectiveRef : null;
  const fallbackPath = getCanonicalAnalyticsPath(url.pathname);
  const pageLocation =
    sanitizeAnalyticsPageLocation(url, {
      ref: reportedRef,
      utmSource,
      utmMedium,
      utmCampaign,
    }) ?? `${url.origin}${fallbackPath}`;

  return {
    referralCode: reportedRef,
    utmSource,
    utmMedium,
    utmCampaign,
    acquisitionType: isReferral ? 'referral' : 'organic',
    pageLocation,
    setUserProperties: isReferral || !storedRef,
  };
}

export async function shareApp(
  referralCode?: string | null
): Promise<ShareAppResult> {
  if (typeof window === 'undefined') return 'error';

  const url = buildAppShareUrl(referralCode);
  const shareText = 'Track your attendance easily with Dayroll.';

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    try {
      await navigator.share({
        title: 'Dayroll',
        text: shareText,
        url,
      });
      return 'shared';
    } catch (err) {
      if (err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError') {
        return 'cancelled';
      }
      // Fall through to clipboard copy if Web Share fails for non-abort reasons
    }
  }

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.writeText === 'function'
  ) {
    try {
      await navigator.clipboard.writeText(url);
      return 'copied';
    } catch {
      return 'error';
    }
  }

  return 'error';
}

