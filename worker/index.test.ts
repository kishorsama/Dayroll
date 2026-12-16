import { describe, expect, it, vi } from 'vitest';
import worker from './index';

describe('Cloudflare Worker entrypoint', () => {
  it('routes /api/data to the D1 sync handler with API security headers', async () => {
    const res = await worker.fetch(new Request('https://example.workers.dev/api/data'), {
      AUTH_SECRET: 'secret',
    });
    expect(res.status).toBe(503);
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(await res.json()).toMatchObject({
      error: 'Cloudflare D1 binding "DB" is not configured.',
    });
  });

  it('blocks cross-origin state-changing API requests (CSRF defense)', async () => {
    const badOrigin = await worker.fetch(
      new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: { Origin: 'https://evil.example' },
        body: '{}',
      }),
      { AUTH_SECRET: 'secret' }
    );
    expect(badOrigin.status).toBe(403);

    const crossSite = await worker.fetch(
      new Request('https://example.workers.dev/api/auth/logout', {
        method: 'POST',
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      }),
      { AUTH_SECRET: 'secret' }
    );
    expect(crossSite.status).toBe(403);
  });

  it('routes /api/auth/me to the auth handler', async () => {
    const res = await worker.fetch(
      new Request('https://example.workers.dev/api/auth/me'),
      { AUTH_SECRET: 'secret' }
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      authenticated: false,
      user: null,
      googleEnabled: false,
    });
  });

  it('delegates non-API requests to ASSETS and attaches CSP + framing headers on HTML', async () => {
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
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(await res.text()).toBe('<html>SPA</html>');
    expect(assetsFetch).toHaveBeenCalledWith(req);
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
});
