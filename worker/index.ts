import { handleAuthRequest, jsonResponse, type CloudEnv } from '../functions/api/auth';
import { onRequest as onDataRequest } from '../functions/api/data';

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv extends CloudSyncEnvAssets, CloudEnv {}

interface CloudSyncEnvAssets {
  ASSETS?: AssetsFetcher;
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

const CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

function isSameOriginStateChange(request: Request): boolean {
  if (SAFE_METHODS.has(request.method.toUpperCase())) {
    return true;
  }

  const fetchSite = request.headers.get('Sec-Fetch-Site');
  if (fetchSite && fetchSite.toLowerCase() === 'cross-site') {
    return false;
  }

  const originHeader = request.headers.get('Origin');
  if (originHeader) {
    try {
      const requestOrigin = new URL(request.url).origin;
      const headerOrigin = new URL(originHeader).origin;
      if (headerOrigin !== requestOrigin) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

function withSecurityHeaders(
  response: Response,
  isApi: boolean,
  noCache = false
): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  if (noCache) {
    headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
  }

  if (isApi) {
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

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const isApi = url.pathname === '/api/data' || url.pathname.startsWith('/api/auth/');

    if (isApi && !isSameOriginStateChange(request)) {
      return withSecurityHeaders(
        jsonResponse({ error: 'Forbidden cross-origin request.' }, 403),
        true
      );
    }

    if (url.pathname === '/api/data') {
      return withSecurityHeaders(await onDataRequest({ request, env }), true);
    }
    if (url.pathname.startsWith('/api/auth/')) {
      return withSecurityHeaders(await handleAuthRequest(request, env), true);
    }
    if (env.ASSETS) {
      const isSwScript =
        url.pathname === '/sw.js' || url.pathname === '/registerSW.js';
      return withSecurityHeaders(await env.ASSETS.fetch(request), false, isSwScript);
    }
    return withSecurityHeaders(new Response('Not Found', { status: 404 }), false);
  },
};
