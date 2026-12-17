import { sanitizeBackupPayload } from '../../shared/backupPayload.mjs';
import {
  authenticateSession,
  getSigningSecret,
  isGoogleConfigured,
  isJsonContentType,
  jsonResponse,
  readTextWithLimit,
  type AuthUser,
  type CloudEnv,
  type D1DatabaseLike,
} from './auth';
import {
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

const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS user_attendance (
    user_id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`;

const initializedDatabases = new WeakSet<object>();

async function ensureTable(db: D1DatabaseLike): Promise<void> {
  if (initializedDatabases.has(db)) return;
  await db.prepare(CREATE_TABLE_SQL).run();
  initializedDatabases.add(db);
}

async function handleGet(
  db: D1DatabaseLike,
  user: AuthUser,
  googleEnabled: boolean
): Promise<Response> {
  try {
    const row = await db
      .prepare('SELECT payload, updated_at FROM user_attendance WHERE user_id = ?')
      .bind(user.id)
      .first<AttendanceStoreRow>();

    if (!row) {
      return jsonResponse({ exists: false, storage: 'cloud', user, googleEnabled }, 200);
    }

    const sanitized = sanitizeBackupPayload(JSON.parse(row.payload));
    if (!sanitized) {
      return jsonResponse(
        { error: 'Stored cloud attendance data has invalid schema.' },
        500
      );
    }

    return jsonResponse(
      {
        exists: true,
        storage: 'cloud',
        updated_at: row.updated_at,
        data: sanitized,
        user,
        googleEnabled,
      },
      200
    );
  } catch {
    return jsonResponse(
      { error: 'Failed to read cloud attendance data.' },
      500
    );
  }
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

  const savedAt = new Date().toISOString();
  const formatted = JSON.stringify(sanitized);
  if (new TextEncoder().encode(formatted).byteLength > MAX_CLOUD_PAYLOAD_BYTES) {
    return jsonResponse({ error: 'Payload too large (2 MB limit per user).' }, 413);
  }

  try {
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

    return jsonResponse({ ok: true, storage: 'cloud', saved_at: savedAt, user }, 200);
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
          error: 'Sign in required to sync attendance across devices.',
          authRequired: true,
          googleEnabled,
        },
        401
      )
    );
  }

  try {
    await ensureTable(env.DB);
  } catch {
    return finish(
      jsonResponse({ error: 'Failed to initialize D1 storage table.' }, 500)
    );
  }

  const method = request.method.toUpperCase();
  if (method === 'GET') {
    return finish(await handleGet(env.DB, user, googleEnabled));
  }
  if (method === 'PUT') {
    return finish(await handlePut(request, env.DB, user));
  }

  return finish(jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'GET, PUT' }));
}
