import {
  authenticateSession,
  checkRateLimits,
  ensureUsersTable,
  getSigningSecret,
  isGoogleConfigured,
  isJsonContentType,
  jsonResponse,
  readTextWithLimit,
  recordRateLimitFailure,
  rateLimitResponse,
  type CloudEnv,
  type D1DatabaseLike,
} from './auth';
import {
  ensurePushSubscriptionsTable,
  MAX_PUSH_SUBSCRIPTIONS_PER_USER,
} from './notificationsSchema';
import {
  enforceHttpsRequest,
  isHttpsUrl,
  isSameOriginStateChange,
  withSecurityHeaders,
} from './security';
import {
  getVapidPublicKey,
  isPushConfigured,
  validatePushEndpoint,
  validatePushSubscriptionInput,
} from './webPush';

const MAX_NOTIFICATION_BODY_BYTES = 4 * 1024; // 4 KB

async function readNotificationJsonBody(request: Request): Promise<{
  data: Record<string, unknown> | null;
  unsupportedMedia?: boolean;
  tooLarge?: boolean;
}> {
  if (!isJsonContentType(request)) {
    return { data: null, unsupportedMedia: true };
  }
  const body = await readTextWithLimit(request, MAX_NOTIFICATION_BODY_BYTES);
  if ('tooLarge' in body) {
    return { data: null, tooLarge: true };
  }
  if ('readError' in body) {
    return { data: null };
  }
  try {
    const parsed = JSON.parse(body.text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? { data: parsed as Record<string, unknown> }
      : { data: null };
  } catch {
    return { data: null };
  }
}

async function listUserPushSubIdsNewestFirst(
  db: D1DatabaseLike,
  userId: string
): Promise<Array<{ id: string }>> {
  const stmt = db
    .prepare(
      `SELECT id FROM push_subscriptions
       WHERE user_id = ?
       ORDER BY updated_at DESC, created_at DESC, id DESC`
    )
    .bind(userId);
  if (typeof stmt.all === 'function') {
    const res = await stmt.all<{ id: string }>();
    return Array.isArray(res?.results) ? res.results : [];
  }
  const one = await stmt.first<{ id: string }>();
  return one ? [one] : [];
}

async function enforceMaxSubscriptionsPerUser(
  db: D1DatabaseLike,
  userId: string,
  keepEndpoint: string
): Promise<number> {
  const stmt = db
    .prepare(
      `SELECT id, endpoint FROM push_subscriptions
       WHERE user_id = ?
       ORDER BY updated_at DESC, created_at DESC, id DESC`
    )
    .bind(userId);
  let rows: Array<{ id: string; endpoint: string }> = [];
  if (typeof stmt.all === 'function') {
    const res = await stmt.all<{ id: string; endpoint: string }>();
    rows = Array.isArray(res?.results) ? res.results : [];
  } else {
    const one = await stmt.first<{ id: string; endpoint: string }>();
    if (one) rows = [one];
  }

  // Always retain the just-subscribed endpoint first, plus the newest remaining slots
  const keepRow = rows.find((r) => r.endpoint === keepEndpoint);
  const kept: Array<{ id: string; endpoint: string }> = keepRow ? [keepRow] : [];
  for (const row of rows) {
    if (kept.length >= MAX_PUSH_SUBSCRIPTIONS_PER_USER) break;
    if (keepRow && row.id === keepRow.id) continue;
    kept.push(row);
  }

  const keptIds = new Set(kept.map((r) => r.id));
  for (const row of rows) {
    if (!keptIds.has(row.id)) {
      await db.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(row.id).run();
    }
  }
  return kept.length;
}

export async function handleNotificationsRequest(
  request: Request,
  env: CloudEnv
): Promise<Response> {
  const httpsRedirectOrBlock = enforceHttpsRequest(request);
  if (httpsRedirectOrBlock) {
    return httpsRedirectOrBlock;
  }

  const isHttps = isHttpsUrl(request.url);
  const finish = (res: Response) => withSecurityHeaders(res, { isApi: true, isHttps });

  if (!isSameOriginStateChange(request)) {
    return finish(jsonResponse({ error: 'Forbidden cross-origin request.' }, 403));
  }

  if (!env?.DB) {
    return finish(
      jsonResponse({ error: 'Cloudflare D1 binding "DB" is not configured.' }, 503)
    );
  }

  if (!getSigningSecret(env)) {
    return finish(
      jsonResponse(
        { error: 'AUTH_SECRET environment variable must be at least 32 characters.' },
        503
      )
    );
  }

  const googleEnabled = isGoogleConfigured(env);
  const user = await authenticateSession(request, env);
  if (!user) {
    return finish(
      jsonResponse(
        {
          error: 'Sign in required to manage device notifications.',
          authRequired: true,
          googleEnabled,
        },
        401
      )
    );
  }

  try {
    await ensureUsersTable(env.DB);
    await ensurePushSubscriptionsTable(env.DB);
  } catch (err) {
    console.error('[notifications] Database initialization failed:', err);
    return finish(
      jsonResponse({ error: 'Failed to initialize notifications database table.' }, 500)
    );
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === '/api/notifications/status' && method === 'GET') {
    const enabled = isPushConfigured(env);
    const rows = await listUserPushSubIdsNewestFirst(env.DB, user.id);
    return finish(
      jsonResponse({
        enabled,
        publicKey: enabled ? getVapidPublicKey(env) : null,
        subscriptionCount: rows.length,
        maxDevices: MAX_PUSH_SUBSCRIPTIONS_PER_USER,
      })
    );
  }

  if (path === '/api/notifications/subscribe' && method === 'POST') {
    if (!isPushConfigured(env)) {
      return finish(
        jsonResponse({ error: 'Device notifications are not configured on this server.' }, 503)
      );
    }

    const rateKey = `push_sub:u:${user.id}`;
    const retryAfter = await checkRateLimits(env.DB, [rateKey]);
    if (retryAfter !== null) {
      return finish(rateLimitResponse(retryAfter));
    }

    const bodyRes = await readNotificationJsonBody(request);
    if (bodyRes.unsupportedMedia) {
      return finish(jsonResponse({ error: 'Content-Type must be application/json.' }, 415));
    }
    if (bodyRes.tooLarge) {
      return finish(jsonResponse({ error: 'Request body too large.' }, 413));
    }

    const validated = validatePushSubscriptionInput(bodyRes.data);
    if (!validated) {
      return finish(jsonResponse({ error: 'Invalid push subscription.' }, 400));
    }

    await recordRateLimitFailure(env.DB, rateKey, 30, 3600, 3600);

    const nowIso = new Date().toISOString();
    const id = globalThis.crypto.randomUUID();
    await env.DB
      .prepare(
        `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET
           user_id = excluded.user_id,
           p256dh = excluded.p256dh,
           auth = excluded.auth,
           updated_at = excluded.updated_at`
      )
      .bind(
        id,
        user.id,
        validated.endpoint,
        validated.p256dh,
        validated.auth,
        nowIso,
        nowIso
      )
      .run();

    const subscriptionCount = await enforceMaxSubscriptionsPerUser(
      env.DB,
      user.id,
      validated.endpoint
    );

    return finish(
      jsonResponse(
        {
          ok: true,
          subscriptionCount,
          maxDevices: MAX_PUSH_SUBSCRIPTIONS_PER_USER,
        },
        201
      )
    );
  }

  if (path === '/api/notifications/subscribe' && method === 'DELETE') {
    const bodyRes = await readNotificationJsonBody(request);
    if (bodyRes.unsupportedMedia) {
      return finish(jsonResponse({ error: 'Content-Type must be application/json.' }, 415));
    }
    if (bodyRes.tooLarge) {
      return finish(jsonResponse({ error: 'Request body too large.' }, 413));
    }

    const endpoint = validatePushEndpoint(bodyRes.data?.endpoint);
    if (!endpoint) {
      return finish(jsonResponse({ error: 'Invalid push endpoint.' }, 400));
    }

    await env.DB
      .prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?')
      .bind(user.id, endpoint)
      .run();

    const rows = await listUserPushSubIdsNewestFirst(env.DB, user.id);
    return finish(
      jsonResponse({
        ok: true,
        subscriptionCount: rows.length,
        maxDevices: MAX_PUSH_SUBSCRIPTIONS_PER_USER,
      })
    );
  }

  return finish(jsonResponse({ error: 'Not found' }, 404));
}

