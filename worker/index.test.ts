import { describe, expect, it, vi } from 'vitest';
import worker from './index';

describe('Cloudflare Worker entrypoint', () => {
  it('routes /api/data to the D1 sync handler', async () => {
    const res = await worker.fetch(new Request('https://example.workers.dev/api/data'), {
      AUTH_SECRET: 'secret',
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({
      error: 'Cloudflare D1 binding "DB" is not configured.',
    });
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

  it('delegates non-API requests to the ASSETS binding', async () => {
    const assetsFetch = vi.fn(
      async () => new Response('<html>SPA</html>', { status: 200 })
    );
    const req = new Request('https://example.workers.dev/');
    const res = await worker.fetch(req, {
      ASSETS: { fetch: assetsFetch },
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('<html>SPA</html>');
    expect(assetsFetch).toHaveBeenCalledWith(req);
  });
});
