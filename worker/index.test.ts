import { describe, expect, it, vi } from 'vitest';
import worker from './index';

const TEST_SECRET = 'test-signing-secret-with-at-least-32-bytes';

describe('Cloudflare Worker entrypoint', () => {
  it('routes /api/data to the D1 sync handler with API security headers', async () => {
    const res = await worker.fetch(new Request('https://example.workers.dev/api/data'), {
      AUTH_SECRET: TEST_SECRET,
    });
    expect(res.status).toBe(503);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000');
    expect(await res.json()).toMatchObject({
      error: 'Cloudflare D1 binding "DB" is not configured.',
    });
  });

  it('blocks cross-origin and provenance-missing state-changing API requests (CSRF defense)', async () => {
    const badOrigin = await worker.fetch(
      new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: { Origin: 'https://evil.example' },
        body: '{}',
      }),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(badOrigin.status).toBe(403);

    const crossSite = await worker.fetch(
      new Request('https://example.workers.dev/api/auth/logout', {
        method: 'POST',
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      }),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(crossSite.status).toBe(403);

    const sameSiteWithoutOrigin = await worker.fetch(
      new Request('https://example.workers.dev/api/auth/logout', {
        method: 'POST',
        headers: { 'Sec-Fetch-Site': 'same-site' },
      }),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(sameSiteWithoutOrigin.status).toBe(403);

    const noProvenance = await worker.fetch(
      new Request('https://example.workers.dev/api/auth/logout', {
        method: 'POST',
      }),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(noProvenance.status).toBe(403);

    const sameOrigin = await worker.fetch(
      new Request('https://example.workers.dev/api/auth/logout', {
        method: 'POST',
        headers: { Origin: 'https://example.workers.dev', 'Sec-Fetch-Site': 'same-origin' },
      }),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(sameOrigin.status).toBe(200);
  });

  it('routes /api/auth/me to the auth handler', async () => {
    const res = await worker.fetch(
      new Request('https://example.workers.dev/api/auth/me'),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      authenticated: false,
      user: null,
      googleEnabled: false,
    });
  });

  it('routes /api/rooms and /api/rooms/feed through the Worker with security headers', async () => {
    const res = await worker.fetch(
      new Request('https://example.workers.dev/api/rooms/feed'),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(res.status).toBe(503);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin');

    const crossOriginRoom = await worker.fetch(
      new Request('https://example.workers.dev/api/rooms', {
        method: 'POST',
        headers: { Origin: 'https://evil.example' },
        body: '{}',
      }),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(crossOriginRoom.status).toBe(403);
  });

  it('routes /api/shares through the Worker with security headers and CSRF defense', async () => {
    const res = await worker.fetch(
      new Request('https://example.workers.dev/api/shares/ABCD-EFGH'),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(res.status).toBe(503);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin');

    const crossOriginShare = await worker.fetch(
      new Request('https://example.workers.dev/api/shares/mine', {
        method: 'PUT',
        headers: { Origin: 'https://evil.example' },
        body: '{}',
      }),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(crossOriginShare.status).toBe(403);
  });

  it('routes /api/feedback through the Worker with security headers and CSRF defense', async () => {
    const res = await worker.fetch(
      new Request('https://example.workers.dev/api/feedback', {
        method: 'POST',
        headers: {
          Origin: 'https://example.workers.dev',
          'Sec-Fetch-Site': 'same-origin',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ category: 'bug', message: 'Test feedback' }),
      }),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(res.status).toBe(503);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin');

    const crossOriginFeedback = await worker.fetch(
      new Request('https://example.workers.dev/api/feedback', {
        method: 'POST',
        headers: { Origin: 'https://evil.example' },
        body: '{}',
      }),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(crossOriginFeedback.status).toBe(403);
  });

  it('delegates non-API requests to ASSETS and attaches CSP, HSTS, and framing headers on HTML', async () => {
    const assetsFetch = vi.fn(
      async () =>
        new Response('<html>SPA</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })
    );
    const req = new Request('https://example.workers.dev/');
    const res = await worker.fetch(req, {
      ASSETS: { fetch: assetsFetch },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    expect(res.headers.get('content-security-policy')).toContain(
      "script-src 'self' https://www.googletagmanager.com"
    );
    expect(res.headers.get('content-security-policy')).toContain(
      'https://www.google-analytics.com'
    );
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000');
    expect(await res.text()).toBe('<html>SPA</html>');
    expect(assetsFetch).toHaveBeenCalledWith(req);
  });

  it('delegates /privacy and /terms to ASSETS with security headers', async () => {
    const assetsFetch = vi.fn(
      async () =>
        new Response('<html>SPA</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        })
    );

    for (const path of ['/privacy', '/terms', '/anything-else']) {
      const req = new Request(`https://example.workers.dev${path}`);
      const res = await worker.fetch(req, {
        ASSETS: { fetch: assetsFetch },
      });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
      expect(res.headers.get('x-frame-options')).toBe('DENY');
      expect(res.headers.get('strict-transport-security')).toBe('max-age=31536000');
      expect(assetsFetch).toHaveBeenCalledWith(req);
    }
  });

  it('redirects cleartext HTTP GET to HTTPS and blocks cleartext HTTP mutations on non-loopback hosts', async () => {
    const httpGet = await worker.fetch(
      new Request('http://example.workers.dev/login?x=1'),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(httpGet.status).toBe(308);
    expect(httpGet.headers.get('location')).toBe('https://example.workers.dev/login?x=1');
    expect(httpGet.headers.get('x-frame-options')).toBe('DENY');

    const httpPost = await worker.fetch(
      new Request('http://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { Origin: 'http://example.workers.dev' },
        body: '{}',
      }),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(httpPost.status).toBe(403);

    // Loopback HTTP still allowed for local wrangler dev
    const localMe = await worker.fetch(
      new Request('http://127.0.0.1:8787/api/auth/me'),
      { AUTH_SECRET: TEST_SECRET }
    );
    expect(localMe.status).toBe(200);
  });

  it('serves /sw.js and /registerSW.js with no-cache headers so PWA updates propagate fast', async () => {
    const assetsFetch = vi.fn(
      async () =>
        new Response('self.__WB_MANIFEST = [];', {
          status: 200,
          headers: { 'Content-Type': 'application/javascript; charset=utf-8' },
        })
    );

    const swRes = await worker.fetch(new Request('https://example.workers.dev/sw.js'), {
      ASSETS: { fetch: assetsFetch },
    });
    expect(swRes.headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate');

    const regRes = await worker.fetch(
      new Request('https://example.workers.dev/registerSW.js'),
      { ASSETS: { fetch: assetsFetch } }
    );
    expect(regRes.headers.get('cache-control')).toBe('no-cache, no-store, must-revalidate');
  });

  it('catches unhandled ASSETS errors and returns 500 with security headers', async () => {
    const assetsFetch = vi.fn(async () => {
      throw new Error('Asset fetch failed');
    });
    const res = await worker.fetch(new Request('https://example.workers.dev/'), {
      ASSETS: { fetch: assetsFetch },
    });
    expect(res.status).toBe(500);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
  });
});
