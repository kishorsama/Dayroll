import { handleAuthRequest, type CloudEnv } from '../functions/api/auth';
import { onRequest as onDataRequest } from '../functions/api/data';

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv extends CloudSyncEnvAssets, CloudEnv {}

interface CloudSyncEnvAssets {
  ASSETS?: AssetsFetcher;
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/data') {
      return onDataRequest({ request, env });
    }
    if (url.pathname.startsWith('/api/auth/')) {
      return handleAuthRequest(request, env);
    }
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response('Not Found', { status: 404 });
  },
};
