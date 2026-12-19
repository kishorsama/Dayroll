import { handleAuthRequest, jsonResponse, type CloudEnv } from '../functions/api/auth';
import { onRequest as onDataRequest } from '../functions/api/data';
import { handleFeedbackRequest } from '../functions/api/feedback';
import { handleNotificationsRequest } from '../functions/api/notifications';
import { handleRoomsRequest } from '../functions/api/rooms';
import { handleSharesRequest } from '../functions/api/shares';
import {
  enforceHttpsRequest,
  isHttpsUrl,
  isSameOriginStateChange,
  withSecurityHeaders,
} from '../functions/api/security';

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv extends CloudSyncEnvAssets, CloudEnv {}

interface CloudSyncEnvAssets {
  ASSETS?: AssetsFetcher;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export default {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx?: WorkerExecutionContext
  ): Promise<Response> {
    const httpsRedirectOrBlock = enforceHttpsRequest(request);
    if (httpsRedirectOrBlock) {
      return httpsRedirectOrBlock;
    }

    const isHttps = isHttpsUrl(request.url);
    const waitUntil =
      ctx && typeof ctx.waitUntil === 'function' ? (p: Promise<unknown>) => ctx.waitUntil(p) : undefined;
    let isApi = false;

    try {
      const url = new URL(request.url);
      isApi =
        url.pathname === '/api/data' ||
        url.pathname === '/api/feedback' ||
        url.pathname.startsWith('/api/auth/') ||
        url.pathname.startsWith('/api/notifications/') ||
        url.pathname === '/api/rooms' ||
        url.pathname.startsWith('/api/rooms/') ||
        url.pathname === '/api/shares' ||
        url.pathname.startsWith('/api/shares/');

      if (isApi && !isSameOriginStateChange(request)) {
        return withSecurityHeaders(
          jsonResponse({ error: 'Forbidden cross-origin request.' }, 403),
          { isApi: true, isHttps }
        );
      }

      if (url.pathname === '/api/data') {
        return withSecurityHeaders(await onDataRequest({ request, env }), {
          isApi: true,
          isHttps,
        });
      }
      if (url.pathname === '/api/feedback') {
        return withSecurityHeaders(await handleFeedbackRequest(request, env), {
          isApi: true,
          isHttps,
        });
      }
      if (url.pathname.startsWith('/api/auth/')) {
        return withSecurityHeaders(await handleAuthRequest(request, env), {
          isApi: true,
          isHttps,
        });
      }
      if (url.pathname.startsWith('/api/notifications/')) {
        return withSecurityHeaders(await handleNotificationsRequest(request, env), {
          isApi: true,
          isHttps,
        });
      }
      if (url.pathname === '/api/rooms' || url.pathname.startsWith('/api/rooms/')) {
        return withSecurityHeaders(await handleRoomsRequest(request, env, waitUntil), {
          isApi: true,
          isHttps,
        });
      }
      if (url.pathname === '/api/shares' || url.pathname.startsWith('/api/shares/')) {
        return withSecurityHeaders(await handleSharesRequest(request, env), {
          isApi: true,
          isHttps,
        });
      }
      if (env.ASSETS) {
        const isSwScript =
          url.pathname === '/sw.js' ||
          url.pathname === '/registerSW.js' ||
          url.pathname === '/push-sw.js';
        return withSecurityHeaders(await env.ASSETS.fetch(request), {
          isApi: false,
          noCache: isSwScript,
          isHttps,
        });
      }
      return withSecurityHeaders(new Response('Not Found', { status: 404 }), {
        isApi: false,
        isHttps,
      });
    } catch {
      const fallback = isApi
        ? jsonResponse({ error: 'Internal server error.' }, 500)
        : new Response('Internal Server Error', { status: 500 });
      return withSecurityHeaders(fallback, { isApi, isHttps });
    }
  },
};
