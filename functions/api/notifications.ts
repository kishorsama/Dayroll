import {
  authenticateSessionWithMeta,
  checkRateLimits,
  constantTimeBytesEqual,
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
  type D1RunResultLike,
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
const TEXT_ENCODER = new TextEncoder();

interface ExistingPushSubscriptionRow {
  id: string;
  user_id: string;
  p256dh: string;
  auth: string;
}

function constantTimeStringEqual(a: string, b: string): boolean {
  return constantTimeBytesEqual(TEXT_ENCODER.encode(a), TEXT_ENCODER.encode(b));
}

async function upsertOwnedPushSubscription(
  db: D1DatabaseLike,
  params: {
    id: string;
    userId: string;
    sessionId: string;
    endpoint: string;
    p256dh: string;
    auth: string;
    nowIso: string;
  }
): Promise<boolean> {
  const selectExisting = () =>
    db
      .prepare(
        'SELECT id, user_id, p256dh, auth FROM push_subscriptions WHERE endpoint = ?'
      )
      .bind(params.endpoint)
      .first<ExistingPushSubscriptionRow>();

  const updateExisting = async (
    existing: ExistingPushSubscriptionRow
  ): Promise<boolean> => {
    if (existing.user_id === params.userId) {
      const updateRes = (await db
        .prepare(
          `UPDATE push_subscriptions
           SET p256dh = ?, auth = ?, session_id = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .bind(
          params.p256dh,
          params.auth,
          params.sessionId,
          params.nowIso,
          existing.id,
          params.userId
        )
        .run()) as D1RunResultLike | undefined;
      return updateRes?.meta?.changes !== 0;
    }

    // Only allow cross-user handover on a shared browser when both subscription keys match
    const p256dhMatches = constantTimeStringEqual(existing.p256dh, params.p256dh);
    const authMatches = constantTimeStringEqual(existing.auth, params.auth);
    if (!p256dhMatches || !authMatches) {
      return false;
    }

    // Rotate id atomically on ownership transfer so in-flight deletes for the old owner cannot match
    const transferRes = (await db
      .prepare(
        `UPDATE push_subscriptions
         SET id = ?, user_id = ?, session_id = ?, updated_at = ?
         WHERE id = ? AND user_id = ? AND p256dh = ? AND auth = ?`
      )
      .bind(
        params.id,
        params.userId,
        params.sessionId,
        params.nowIso,
        existing.id,
        existing.user_id,
        existing.p256dh,
        existing.auth
      )
      .run()) as D1RunResultLike | undefined;
    return transferRes?.meta?.changes !== 0;
  };

  const existing = await selectExisting();
  if (existing) {
    return updateExisting(existing);
  }

  const insertRes = (await db
    .prepare(
      `INSERT INTO push_subscriptions (id, user_id, session_id, endpoint, p256dh, auth, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO NOTHING`
    )
    .bind(
      params.id,
      params.userId,
      params.sessionId,
      params.endpoint,
      params.p256dh,
      params.auth,
      params.nowIso,
      params.nowIso
    )
    .run()) as D1RunResultLike | undefined;

  if (insertRes?.meta?.changes === 0) {
    const raced = await selectExisting();
    if (!raced) return false;
    return updateExisting(raced);
  }

  return true;
}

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
      await db
        .prepare('DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?')
        .bind(row.id, userId)
        .run();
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
  const session = await authenticateSessionWithMeta(request, env);
  if (!session) {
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
  const { user, sessionId } = session;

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
    const saved = await upsertOwnedPushSubscription(env.DB, {
      id,
      userId: user.id,
      sessionId,
      endpoint: validated.endpoint,
      p256dh: validated.p256dh,
      auth: validated.auth,
      nowIso,
    });
    if (!saved) {
      return finish(jsonResponse({ error: 'Could not save push subscription.' }, 409));
    }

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

