import { sanitizeBackupPayload } from '../../shared/backupPayload.mjs';
import {
  authenticateSession,
  consumeAuthEventCookie,
  ensureAttendanceTable,
  getSigningSecret,
  isGoogleConfigured,
  isJsonContentType,
  jsonResponse,
  readTextWithLimit,
  type AuthUser,
  type CloudEnv,
  type D1DatabaseLike,
  type D1RunResultLike,
} from './auth';
import {
  enforceHttpsRequest,
  isHttpsUrl,
  isSameOriginStateChange,
  withSecurityHeaders,
} from './security';

export type { CloudEnv, D1DatabaseLike, D1PreparedStatementLike } from './auth';

export interface PagesFunctionContext {
  request: Request;
  env: CloudEnv;
}

interface AttendanceStoreRow {
  payload: string;
  updated_at: string;
}

const MAX_CLOUD_PAYLOAD_BYTES = 2 * 1024 * 1024; // 2 MB per user snapshot

async function handleGet(
  request: Request,
  env: CloudEnv,
  db: D1DatabaseLike,
  user: AuthUser,
  googleEnabled: boolean
): Promise<Response> {
  const { event: authEvent, clearCookies } = await consumeAuthEventCookie(
    request,
    env,
    user.id
  );
  const extraHeaders = new Headers();
  for (const cookie of clearCookies) {
    extraHeaders.append('Set-Cookie', cookie);
  }
  const authEventFields =
    authEvent?.kind === 'google_signup'
      ? { newSignup: { method: 'google' as const, referralCode: authEvent.referralCode } }
      : authEvent?.kind === 'google_login'
        ? { clearReferral: true }
        : {};

  try {
    const row = await db
      .prepare('SELECT payload, updated_at FROM user_attendance WHERE user_id = ?')
      .bind(user.id)
      .first<AttendanceStoreRow>();

    if (!row) {
      return jsonResponse(
        { exists: false, storage: 'cloud', user, googleEnabled, ...authEventFields },
        200,
        extraHeaders
      );
    }

    const sanitized = sanitizeBackupPayload(JSON.parse(row.payload));
    if (!sanitized) {
      return jsonResponse(
        { error: 'Stored cloud attendance data has invalid schema.' },
        500,
        extraHeaders
      );
    }

    extraHeaders.set('ETag', `"${row.updated_at}"`);
    return jsonResponse(
      {
        exists: true,
        storage: 'cloud',
        updated_at: row.updated_at,
        data: sanitized,
        user,
        googleEnabled,
        ...authEventFields,
      },
      200,
      extraHeaders
    );
  } catch {
    return jsonResponse(
      { error: 'Failed to read cloud attendance data.' },
      500,
      extraHeaders
    );
  }
}

type PutPrecondition =
  | { mode: 'unconditional' }
  | { mode: 'must_not_exist' }
  | { mode: 'match'; expected: string };

function parsePutPrecondition(request: Request): PutPrecondition {
  const ifNoneMatch = request.headers.get('If-None-Match')?.trim();
  if (ifNoneMatch === '*') {
    return { mode: 'must_not_exist' };
  }

  const rawIfMatch = request.headers.get('If-Match')?.trim();
  if (!rawIfMatch || rawIfMatch === '*') {
    return { mode: 'unconditional' };
  }
  const strippedWeak = rawIfMatch.startsWith('W/') ? rawIfMatch.slice(2).trim() : rawIfMatch;
  const unquoted =
    strippedWeak.startsWith('"') && strippedWeak.endsWith('"') && strippedWeak.length >= 2
      ? strippedWeak.slice(1, -1)
      : strippedWeak;

  return unquoted ? { mode: 'match', expected: unquoted } : { mode: 'unconditional' };
}

async function handlePut(
  request: Request,
  db: D1DatabaseLike,
  user: AuthUser
): Promise<Response> {
  if (!isJsonContentType(request)) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }

  const body = await readTextWithLimit(request, MAX_CLOUD_PAYLOAD_BYTES);
  if ('tooLarge' in body) {
    return jsonResponse({ error: 'Payload too large (2 MB limit per user).' }, 413);
  }
  if ('readError' in body) {
    return jsonResponse({ error: 'Failed to read request body.' }, 400);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body.text);
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400);
  }

  const sanitized = sanitizeBackupPayload(parsed);
  if (!sanitized) {
    return jsonResponse({ error: 'Invalid attendance backup payload.' }, 400);
  }

  const precondition = parsePutPrecondition(request);
  let savedAt = new Date().toISOString();
  if (precondition.mode === 'match' && savedAt === precondition.expected) {
    const prevMs = Date.parse(precondition.expected);
    savedAt = new Date(Number.isFinite(prevMs) ? prevMs + 1 : Date.now() + 1).toISOString();
  }
  const formatted = JSON.stringify(sanitized);
  if (new TextEncoder().encode(formatted).byteLength > MAX_CLOUD_PAYLOAD_BYTES) {
    return jsonResponse({ error: 'Payload too large (2 MB limit per user).' }, 413);
  }

  try {
    if (precondition.mode === 'must_not_exist') {
      const insertRes = (await db
        .prepare(
          `INSERT INTO user_attendance (user_id, payload, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO NOTHING`
        )
        .bind(user.id, formatted, savedAt)
        .run()) as D1RunResultLike | undefined;

      if (insertRes?.meta?.changes === 0) {
        const existing = await db
          .prepare('SELECT updated_at FROM user_attendance WHERE user_id = ?')
          .bind(user.id)
          .first<{ updated_at: string }>();
        return jsonResponse(
          {
            error: 'Cloud attendance data already exists from another device.',
            conflict: true,
            current_updated_at: existing?.updated_at ?? null,
          },
          409
        );
      }
    } else if (precondition.mode === 'match') {
      const updateRes = (await db
        .prepare(
          `UPDATE user_attendance
           SET payload = ?, updated_at = ?
           WHERE user_id = ? AND updated_at = ?`
        )
        .bind(formatted, savedAt, user.id, precondition.expected)
        .run()) as D1RunResultLike | undefined;

      if (updateRes?.meta?.changes === 0) {
        const existing = await db
          .prepare('SELECT updated_at FROM user_attendance WHERE user_id = ?')
          .bind(user.id)
          .first<{ updated_at: string }>();
        return jsonResponse(
          {
            error: 'Cloud attendance data changed on another device.',
            conflict: true,
            current_updated_at: existing?.updated_at ?? null,
          },
          409
        );
      }
    } else {
      await db
        .prepare(
          `INSERT INTO user_attendance (user_id, payload, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             payload = excluded.payload,
             updated_at = excluded.updated_at`
        )
        .bind(user.id, formatted, savedAt)
        .run();
    }

    return jsonResponse(
      { ok: true, storage: 'cloud', saved_at: savedAt, user },
      200,
      { ETag: `"${savedAt}"` }
    );
  } catch {
    return jsonResponse(
      { error: 'Failed to save cloud attendance data.' },
      500
    );
  }
}

/**
 * Multi-user D1 handler for authenticated /api/data cloud sync.
 */
export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  const { request, env } = context;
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

  const method = request.method.toUpperCase();
  const googleEnabled = isGoogleConfigured(env);
  const user = await authenticateSession(request, env, {
    ensureReferralCode: method === 'GET',
  });
  if (!user) {
    return finish(
      jsonResponse(
        {
          error: 'Sign in required to sync attendance across devices.',
          authRequired: true,
          googleEnabled,
        },
        401
      )
    );
  }

  try {
    await ensureAttendanceTable(env.DB);
  } catch (err) {
    console.error('[data] Database initialization failed:', err);
    return finish(
      jsonResponse({ error: 'Failed to initialize D1 storage table.' }, 500)
    );
  }

  if (method === 'GET') {
    return finish(await handleGet(request, env, env.DB, user, googleEnabled));
  }
  if (method === 'PUT') {
    return finish(await handlePut(request, env.DB, user));
  }

  return finish(jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'GET, PUT' }));
}
