import {
  countSharePayloadItems,
  DEFAULT_SHARE_TTL_HOURS,
  isValidShareTtlHours,
  MAX_SHARE_BODY_BYTES,
  sanitizeSharePayload,
} from '../../shared/sharePayload.mjs';
import type {
  ActiveShareSummary,
  PublicSharePreview,
  SharePayloadV1,
} from '../../src/types';
import { formatRoomCode, normalizeRoomCode } from '../../src/utils/rooms';
import {
  authenticateSession,
  buildAvatarUrl,
  buildRateLimitKeys,
  checkRateLimits,
  ensureUsersTable,
  getClientIp,
  getSigningSecret,
  isGoogleConfigured,
  isJsonContentType,
  isUniqueConstraintError,
  jsonResponse,
  rateLimitResponse,
  readTextWithLimit,
  recordRateLimitFailure,
  type AuthUser,
  type CloudEnv,
  type D1DatabaseLike,
} from './auth';
import {
  enforceHttpsRequest,
  isHttpsUrl,
  isSameOriginStateChange,
  withSecurityHeaders,
} from './security';
import { ensureSharesTable } from './sharesSchema';

const SHARE_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const SHARE_CODE_LENGTH = 8;
const MAX_SHARE_REQUEST_BYTES = MAX_SHARE_BODY_BYTES + 4 * 1024;
const SHARE_CREATE_LIMIT_USER = 30;
const SHARE_CREATE_LIMIT_IP = 60;
const SHARE_CREATE_WINDOW_SECONDS = 60 * 60;
const SHARE_LOOKUP_LIMIT_IP = 40;
const SHARE_LOOKUP_WINDOW_SECONDS = 15 * 60;

interface SetupShareRow {
  user_id: string;
  code: string;
  title: string | null;
  description: string | null;
  payload: string;
  created_at: string;
  expires_at: number;
}

interface SetupShareJoinedRow extends SetupShareRow {
  username: string;
  display_name: string;
  avatar_updated_at?: string | null;
}

function generateShareCode(): string {
  const bytes = new Uint8Array(SHARE_CODE_LENGTH);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += SHARE_CODE_ALPHABET[bytes[i] & 31];
  }
  return out;
}

function toActiveSummary(
  row: SetupShareRow,
  payload: SharePayloadV1
): ActiveShareSummary {
  return {
    code: formatRoomCode(row.code),
    title: row.title ?? payload.title ?? null,
    description: row.description ?? payload.description ?? null,
    createdAt: row.created_at,
    expiresAt: new Date(Number(row.expires_at) * 1000).toISOString(),
    counts: countSharePayloadItems(payload),
    payload,
  };
}

function parseStoredPayload(rawPayload: string): SharePayloadV1 | null {
  try {
    const parsed = JSON.parse(rawPayload);
    return sanitizeSharePayload(parsed);
  } catch {
    return null;
  }
}

async function handleGetMyShare(
  db: D1DatabaseLike,
  user: AuthUser
): Promise<Response> {
  const row = await db
    .prepare(
      `SELECT user_id, code, title, description, payload, created_at, expires_at
       FROM setup_shares
       WHERE user_id = ?`
    )
    .bind(user.id)
    .first<SetupShareRow>();

  if (!row) {
    return jsonResponse({ active: null });
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (Number(row.expires_at) <= nowSec) {
    await db
      .prepare('DELETE FROM setup_shares WHERE user_id = ? AND expires_at <= ?')
      .bind(user.id, nowSec)
      .run();
    return jsonResponse({ active: null });
  }

  const payload = parseStoredPayload(row.payload);
  if (!payload) {
    await db.prepare('DELETE FROM setup_shares WHERE user_id = ?').bind(user.id).run();
    return jsonResponse({ active: null });
  }

  return jsonResponse({ active: toActiveSummary(row, payload) });
}

async function handleUpsertMyShare(
  request: Request,
  db: D1DatabaseLike,
  user: AuthUser
): Promise<Response> {
  const clientIp = getClientIp(request);
  const rateKeys = buildRateLimitKeys('share_create', clientIp, user.id);
  const blocked = await checkRateLimits(db, rateKeys);
  if (blocked !== null) {
    return rateLimitResponse(blocked);
  }

  if (!isJsonContentType(request)) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }

  const body = await readTextWithLimit(request, MAX_SHARE_REQUEST_BYTES);
  if ('tooLarge' in body) {
    return jsonResponse(
      { error: 'Shared setup is too large (256 KB maximum).' },
      413
    );
  }
  if ('readError' in body) {
    return jsonResponse({ error: 'Failed to read request body.' }, 400);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body.text);
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return jsonResponse({ error: 'Invalid share request body.' }, 400);
  }

  const rawBody = parsed as Record<string, unknown>;
  const rawTtl =
    rawBody.ttlHours === undefined ? DEFAULT_SHARE_TTL_HOURS : Number(rawBody.ttlHours);
  if (!isValidShareTtlHours(rawTtl)) {
    return jsonResponse(
      { error: 'Expiration must be 24 hours, 7 days, or 30 days.' },
      400
    );
  }

  const sanitized = sanitizeSharePayload(rawBody.payload);
  if (!sanitized) {
    return jsonResponse(
      { error: 'Select at least one valid item or setting to share.' },
      400
    );
  }

  const serialized = JSON.stringify(sanitized);
  if (new TextEncoder().encode(serialized).byteLength > MAX_SHARE_BODY_BYTES) {
    return jsonResponse(
      { error: 'Shared setup exceeds the 256 KB storage limit.' },
      413
    );
  }

  const nowMs = Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const createdAtIso = new Date(nowMs).toISOString();
  const expiresAtSec = nowSec + rawTtl * 60 * 60;
  const title = sanitized.title ?? null;
  const description = sanitized.description ?? null;

  await db
    .prepare('DELETE FROM setup_shares WHERE expires_at <= ?')
    .bind(nowSec)
    .run();

  await recordRateLimitFailure(
    db,
    `share_create:u:${user.id}`,
    SHARE_CREATE_LIMIT_USER,
    SHARE_CREATE_WINDOW_SECONDS,
    SHARE_CREATE_WINDOW_SECONDS
  );
  if (clientIp) {
    await recordRateLimitFailure(
      db,
      `share_create:ip:${clientIp}`,
      SHARE_CREATE_LIMIT_IP,
      SHARE_CREATE_WINDOW_SECONDS,
      SHARE_CREATE_WINDOW_SECONDS
    );
  }

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateShareCode();
    try {
      await db
        .prepare(
          `INSERT INTO setup_shares (user_id, code, title, description, payload, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             code = excluded.code,
             title = excluded.title,
             description = excluded.description,
             payload = excluded.payload,
             created_at = excluded.created_at,
             expires_at = excluded.expires_at`
        )
        .bind(user.id, code, title, description, serialized, createdAtIso, expiresAtSec)
        .run();

      const active = toActiveSummary(
        {
          user_id: user.id,
          code,
          title,
          description,
          payload: serialized,
          created_at: createdAtIso,
          expires_at: expiresAtSec,
        },
        sanitized
      );
      return jsonResponse({ ok: true, active }, 200);
    } catch (err) {
      if (isUniqueConstraintError(err) && attempt < 4) continue;
      throw err;
    }
  }

  return jsonResponse({ error: 'Failed to generate a unique share code.' }, 500);
}

async function handleDeleteMyShare(
  db: D1DatabaseLike,
  user: AuthUser
): Promise<Response> {
  await db.prepare('DELETE FROM setup_shares WHERE user_id = ?').bind(user.id).run();
  return jsonResponse({ ok: true });
}

async function handleGetPublicShare(
  request: Request,
  db: D1DatabaseLike,
  env: CloudEnv,
  rawCode: string
): Promise<Response> {
  const clientIp = getClientIp(request);
  const rateKeys = clientIp ? [`share_lookup:ip:${clientIp}`] : [];
  if (rateKeys.length > 0) {
    const blocked = await checkRateLimits(db, rateKeys);
    if (blocked !== null) {
      return rateLimitResponse(blocked);
    }
  }

  const normalizedCode = normalizeRoomCode(rawCode);
  if (normalizedCode.length < 6 || normalizedCode.length > 16) {
    if (clientIp) {
      await recordRateLimitFailure(
        db,
        `share_lookup:ip:${clientIp}`,
        SHARE_LOOKUP_LIMIT_IP,
        SHARE_LOOKUP_WINDOW_SECONDS,
        SHARE_LOOKUP_WINDOW_SECONDS
      );
    }
    return jsonResponse(
      { error: 'This share link is invalid or has expired.' },
      404
    );
  }

  const row = await db
    .prepare(
      `SELECT s.user_id, s.code, s.title, s.description, s.payload, s.created_at, s.expires_at,
              u.username, u.display_name, a.updated_at AS avatar_updated_at
       FROM setup_shares s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN user_avatars a ON a.user_id = u.id
       WHERE s.code = ?`
    )
    .bind(normalizedCode)
    .first<SetupShareJoinedRow>();

  if (!row) {
    if (clientIp) {
      await recordRateLimitFailure(
        db,
        `share_lookup:ip:${clientIp}`,
        SHARE_LOOKUP_LIMIT_IP,
        SHARE_LOOKUP_WINDOW_SECONDS,
        SHARE_LOOKUP_WINDOW_SECONDS
      );
    }
    return jsonResponse(
      { error: 'This share link is invalid or has expired.' },
      404
    );
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (Number(row.expires_at) <= nowSec) {
    await db
      .prepare('DELETE FROM setup_shares WHERE code = ? AND expires_at <= ?')
      .bind(normalizedCode, nowSec)
      .run();
    return jsonResponse(
      { error: 'This share link has expired.', expired: true },
      404
    );
  }

  const payload = parseStoredPayload(row.payload);
  if (!payload) {
    return jsonResponse(
      { error: 'This share link contains invalid data.' },
      500
    );
  }

  const viewer = await authenticateSession(request, env);
  const isSelf = Boolean(viewer && viewer.id === row.user_id);

  const preview: PublicSharePreview = {
    share: {
      code: formatRoomCode(row.code),
      title: row.title ?? payload.title ?? null,
      description: row.description ?? payload.description ?? null,
      createdAt: row.created_at,
      expiresAt: new Date(Number(row.expires_at) * 1000).toISOString(),
      counts: countSharePayloadItems(payload),
      payload,
    },
    sender: {
      displayName: row.display_name || row.username || 'Dayroll user',
      username: row.username || 'user',
      avatarUrl: isSelf ? buildAvatarUrl(row.avatar_updated_at, row.user_id) : null,
    },
    viewer: {
      authenticated: Boolean(viewer),
      googleEnabled: isGoogleConfigured(env),
      isSelf,
    },
  };

  return jsonResponse(preview);
}

export async function handleSharesRequest(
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

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const segments = path.replace(/^\/api\/shares\/?/, '').split('/').filter(Boolean);

  try {
    await ensureUsersTable(env.DB);
    await ensureSharesTable(env.DB);
  } catch (err) {
    console.error('[shares] Database initialization failed:', err);
    return finish(
      jsonResponse({ error: 'Failed to initialize share database table.' }, 500)
    );
  }

  if (segments.length === 1 && segments[0] === 'mine') {
    const googleEnabled = isGoogleConfigured(env);
    const user = await authenticateSession(request, env);
    if (!user) {
      return finish(
        jsonResponse(
          {
            error: 'Sign in required to manage share links.',
            authRequired: true,
            googleEnabled,
          },
          401
        )
      );
    }

    if (method === 'GET') {
      return finish(await handleGetMyShare(env.DB, user));
    }
    if (method === 'PUT') {
      return finish(await handleUpsertMyShare(request, env.DB, user));
    }
    if (method === 'DELETE') {
      return finish(await handleDeleteMyShare(env.DB, user));
    }
    return finish(jsonResponse({ error: 'Method not allowed.' }, 405));
  }

  if (segments.length === 1 && method === 'GET') {
    let rawCode = '';
    try {
      rawCode = decodeURIComponent(segments[0]).trim();
    } catch {
      rawCode = '';
    }
    if (!rawCode || rawCode.length > 64) {
      return finish(
        jsonResponse({ error: 'This share link is invalid or has expired.' }, 404)
      );
    }
    return finish(await handleGetPublicShare(request, env.DB, env, rawCode));
  }

  return finish(jsonResponse({ error: 'Not found' }, 404));
}

