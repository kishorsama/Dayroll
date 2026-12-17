const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self' https://www.googletagmanager.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://www.google-analytics.com https://*.google-analytics.com https://*.googletagmanager.com",
  "font-src 'self' data:",
  "connect-src 'self' https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com",
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

/**
 * Verifies same-origin provenance for state-changing HTTP requests using
 * Sec-Fetch-Site, Origin, and Referer headers (CSRF protection).
 */
export function isSameOriginStateChange(request: Request): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) {
    return true;
  }

  let requestOrigin: string;
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }

  const fetchSite = request.headers.get('Sec-Fetch-Site')?.trim().toLowerCase();
  if (fetchSite) {
    if (fetchSite === 'cross-site') {
      return false;
    }
    if (fetchSite !== 'same-origin' && fetchSite !== 'none') {
      // e.g. same-site (subdomain) requires explicit exact Origin match below
      if (!request.headers.get('Origin')) {
        return false;
      }
    }
  }

  const originHeader = request.headers.get('Origin')?.trim();
  if (originHeader) {
    try {
      return new URL(originHeader).origin === requestOrigin;
    } catch {
      return false;
    }
  }

  const refererHeader = request.headers.get('Referer')?.trim();
  if (refererHeader) {
    try {
      return new URL(refererHeader).origin === requestOrigin;
    } catch {
      return false;
    }
  }

  // Allow requests explicitly marked same-origin by Fetch Metadata even if Origin was stripped
  return fetchSite === 'same-origin';
}

export function isHttpsUrl(urlString: string): boolean {
  try {
    return new URL(urlString).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Redirects cleartext HTTP GET/HEAD requests on non-loopback hosts to HTTPS and
 * rejects cleartext non-safe methods so credentials/cookies are never processed over HTTP.
 */
export function enforceHttpsRequest(request: Request): Response | null {
  let parsed: URL;
  try {
    parsed = new URL(request.url);
  } catch {
    return null;
  }

  if (parsed.protocol === 'https:') {
    return null;
  }
  if (LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    return null;
  }

  const method = request.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    parsed.protocol = 'https:';
    return withSecurityHeaders(
      new Response(null, {
        status: 308,
        headers: {
          Location: parsed.toString(),
          'Cache-Control': 'no-store',
        },
      }),
      { isApi: false, isHttps: false }
    );
  }

  return withSecurityHeaders(
    new Response(JSON.stringify({ error: 'HTTPS is required.' }), {
      status: 403,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    }),
    { isApi: true, isHttps: false }
  );
}

export function withSecurityHeaders(
  response: Response,
  options: { isApi: boolean; noCache?: boolean; isHttps?: boolean }
): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  if (options.isHttps) {
    headers.set('Strict-Transport-Security', 'max-age=31536000');
  }

  if (options.noCache) {
    headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  }

  if (options.isApi) {
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
  } else if ((headers.get('Content-Type') || '').toLowerCase().includes('text/html')) {
    headers.set('Content-Security-Policy', CSP_HEADER);
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

