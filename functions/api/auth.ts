import { ensurePushSubscriptionsTable } from './notificationsSchema';
import { cleanupUserRoomsOnAccountDelete, ensureRoomsTables } from './roomsSchema';
import { cleanupUserSharesOnAccountDelete } from './sharesSchema';
import {
  enforceHttpsRequest,
  isHttpsUrl,
  isSameOriginStateChange,
  withSecurityHeaders,
} from './security';

export interface D1RunResultLike {
  success?: boolean;
  meta?: {
    changes?: number;
  };
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all?<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<D1RunResultLike | unknown>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch?(statements: D1PreparedStatementLike[]): Promise<unknown[]>;
}

export interface CloudEnv {
  DB?: D1DatabaseLike;
  AUTH_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  DISCORD_FEEDBACK_WEBHOOK?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

export interface AuthUser {
  id: string;
  username: string;
  email: string | null;
  displayName: string;
  hasPassword?: boolean;
  avatarUrl?: string | null;
  referralCode?: string | null;
}

type TokenPurpose = 'session' | 'oauth_state' | 'auth_event';

interface SessionPayload {
  typ?: TokenPurpose;
  sid?: string;
  sub: string;
  u?: string;
  exp: number;
}

interface OAuthStatePayload {
  typ?: TokenPurpose;
  state: string;
  exp: number;
  ref?: string;
}

interface AuthEventPayload {
  typ?: TokenPurpose;
  jti?: string;
  sub: string;
  kind: 'google_signup' | 'google_login';
  ref?: string;
  exp: number;
}

interface UserRow {
  id: string;
  username: string;
  email: string | null;
  google_sub: string | null;
  display_name: string;
  password_hash: string | null;
  created_at: string;
  referral_code?: string | null;
}

interface SessionJoinRow {
  id: string;
  username: string;
  email: string | null;
  display_name: string;
  password_hash: string | null;
  avatar_updated_at?: string | null;
  referral_code?: string | null;
  expires_at: number;
}

interface AvatarRow {
  mime_type: string;
  data_base64: string;
  updated_at: string;
}

interface RecoveryRow {
  user_id: string;
  salt: string;
  hashes_json: string;
  updated_at: string;
}

interface RateLimitRow {
  key: string;
  attempts: number;
  window_start: number;
  blocked_until: number;
}

const SESSION_COOKIE_NAME = 'att_session';
const SECURE_SESSION_COOKIE_NAME = '__Host-att_session';
const OAUTH_STATE_COOKIE_NAME = 'att_oauth_state';
const SECURE_OAUTH_STATE_COOKIE_NAME = '__Host-att_oauth_state';
const AUTH_EVENT_COOKIE_NAME = 'att_auth_event';
const SECURE_AUTH_EVENT_COOKIE_NAME = '__Host-att_auth_event';
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const OAUTH_STATE_TTL_SECONDS = 10 * 60; // 10 minutes
const AUTH_EVENT_TTL_SECONDS = 5 * 60; // 5 minutes
const PBKDF2_ITERATIONS = 100_000;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const MIN_AUTH_SECRET_LENGTH = 32;
const MAX_AUTH_BODY_BYTES = 16 * 1024;
const MAX_AVATAR_BYTES = 512 * 1024;
const ALLOWED_AVATAR_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
]);
const RECOVERY_CODE_COUNT = 10;
const RECOVERY_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 chars (no 0/O/1/I)
const REFERRAL_CODE_LENGTH = 8;
const REFERRAL_CODE_PATTERN = /^[A-Z0-9]{6,16}$/;
const DUMMY_PASSWORD_HASH =
  'pbkdf2_sha256$100000$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

const CREATE_USERS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    email TEXT UNIQUE,
    google_sub TEXT UNIQUE,
    display_name TEXT NOT NULL,
    password_hash TEXT,
    created_at TEXT NOT NULL,
    referral_code TEXT UNIQUE,
    referred_by_user_id TEXT,
    referred_by_code TEXT,
    referred_at TEXT
  )
`;

const USER_REFERRAL_COLUMNS: ReadonlyArray<{ name: string; sql: string }> = [
  { name: 'referral_code', sql: 'ALTER TABLE users ADD COLUMN referral_code TEXT' },
  {
    name: 'referred_by_user_id',
    sql: 'ALTER TABLE users ADD COLUMN referred_by_user_id TEXT',
  },
  { name: 'referred_by_code', sql: 'ALTER TABLE users ADD COLUMN referred_by_code TEXT' },
  { name: 'referred_at', sql: 'ALTER TABLE users ADD COLUMN referred_at TEXT' },
];

const USER_REFERRAL_INDEXES_SQL = [
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code ON users(referral_code)',
  'CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by_user_id)',
];

const CREATE_RECOVERY_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS recovery_codes (
    user_id TEXT PRIMARY KEY,
    salt TEXT NOT NULL,
    hashes_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`;

const CREATE_SESSIONS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS auth_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    created_at TEXT NOT NULL
  )
`;

const CREATE_RATE_LIMITS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS auth_rate_limits (
    key TEXT PRIMARY KEY,
    attempts INTEGER NOT NULL,
    window_start INTEGER NOT NULL,
    blocked_until INTEGER NOT NULL
  )
`;

const CREATE_AVATARS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS user_avatars (
    user_id TEXT PRIMARY KEY,
    mime_type TEXT NOT NULL,
    data_base64 TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`;

const CREATE_ATTENDANCE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS user_attendance (
    user_id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`;

const CREATE_FEEDBACK_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS user_feedback (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    username TEXT NOT NULL,
    category TEXT NOT NULL,
    message TEXT NOT NULL,
    app_context TEXT,
    status TEXT NOT NULL DEFAULT 'new',
    created_at TEXT NOT NULL
  )
`;

const CREATE_FEEDBACK_INDEX_SQL =
  'CREATE INDEX IF NOT EXISTS idx_user_feedback_user_created ON user_feedback(user_id, created_at)';

const initializedAuthDbs = new WeakSet<object>();
const initializedAttendanceDbs = new WeakSet<object>();
const initializedFeedbackDbs = new WeakSet<object>();

export async function runBatch(
  db: D1DatabaseLike,
  statements: D1PreparedStatementLike[]
): Promise<void> {
  if (statements.length === 0) return;
  if (typeof db.batch === 'function') {
    await db.batch(statements);
    return;
  }
  for (const stmt of statements) {
    await stmt.run();
  }
}

function isTransientD1InitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /overloaded|sqlite_busy|database is locked|queued for too long|internal error/i.test(
    msg
  );
}

/**
 * Retries transient D1 lock/overload errors during cold-start schema initialization
 * without sharing request-bound promises across Worker invocations.
 */
export async function runSchemaInitStep(fn: () => Promise<void>): Promise<void> {
  const maxAttempts = 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await fn();
      return;
    } catch (err) {
      if (attempt >= maxAttempts || !isTransientD1InitError(err)) {
        throw err;
      }
      const delayMs = 35 * attempt + Math.floor(Math.random() * 25);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

export function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: HeadersInit
): Response {
  const headers = new Headers(extraHeaders);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers });
}

export function getSigningSecret(env?: CloudEnv): string | null {
  const secret = env?.AUTH_SECRET?.trim();
  if (!secret || secret.length < MIN_AUTH_SECRET_LENGTH) {
    return null;
  }
  return secret;
}

export function isGoogleConfigured(env?: CloudEnv): boolean {
  return Boolean(
    env?.GOOGLE_CLIENT_ID?.trim() && env?.GOOGLE_CLIENT_SECRET?.trim()
  );
}

export async function ensureUsersTable(db: D1DatabaseLike): Promise<void> {
  if (initializedAuthDbs.has(db)) return;
  await runSchemaInitStep(async () => {
    await runBatch(db, [
      db.prepare(CREATE_USERS_TABLE_SQL),
      db.prepare(CREATE_RECOVERY_TABLE_SQL),
      db.prepare(CREATE_SESSIONS_TABLE_SQL),
      db.prepare(CREATE_RATE_LIMITS_TABLE_SQL),
      db.prepare(CREATE_AVATARS_TABLE_SQL),
    ]);

    const colsStmt = db.prepare('PRAGMA table_info(users)');
    if (typeof colsStmt.all === 'function') {
      const colsRes = await colsStmt.all<{ name?: string }>();
      const cols = Array.isArray(colsRes?.results) ? colsRes.results : [];
      if (cols.length > 0) {
        for (const col of USER_REFERRAL_COLUMNS) {
          if (cols.some((c) => c.name === col.name)) continue;
          try {
            await db.prepare(col.sql).run();
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err ?? '');
            if (!/duplicate column name/i.test(msg)) {
              throw err;
            }
          }
        }
      }
    }

    await runBatch(
      db,
      USER_REFERRAL_INDEXES_SQL.map((idxSql) => db.prepare(idxSql))
    );
  });
  initializedAuthDbs.add(db);
}

export async function ensureAttendanceTable(db: D1DatabaseLike): Promise<void> {
  if (initializedAttendanceDbs.has(db)) return;
  await runSchemaInitStep(async () => {
    await db.prepare(CREATE_ATTENDANCE_TABLE_SQL).run();
  });
  initializedAttendanceDbs.add(db);
}

export async function ensureFeedbackTable(db: D1DatabaseLike): Promise<void> {
  if (initializedFeedbackDbs.has(db)) return;
  await runSchemaInitStep(() =>
    runBatch(db, [
      db.prepare(CREATE_FEEDBACK_TABLE_SQL),
      db.prepare(CREATE_FEEDBACK_INDEX_SQL),
    ])
  );
  initializedFeedbackDbs.add(db);
}

function getCrypto(): Crypto {
  if (!globalThis.crypto?.subtle) {
    throw new Error('Web Crypto API is unavailable in this runtime.');
  }
  return globalThis.crypto;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  try {
    const padded =
      input.replace(/-/g, '+').replace(/_/g, '/') +
      '='.repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } catch {
    return null;
  }
}

export function constantTimeBytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}

function randomBase64Url(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  getCrypto().getRandomValues(bytes);
  return toBase64Url(bytes);
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return getCrypto().subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function signPayload(
  payload: object,
  purpose: TokenPurpose,
  secret: string
): Promise<string> {
  const encoded = toBase64Url(
    new TextEncoder().encode(JSON.stringify({ ...payload, typ: purpose }))
  );
  const key = await importHmacKey(secret);
  const sig = await getCrypto().subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${purpose}:${encoded}`)
  );
  return `${encoded}.${toBase64Url(new Uint8Array(sig))}`;
}

async function verifySignedPayload<T>(
  token: string,
  expectedPurpose: TokenPurpose,
  secret: string
): Promise<T | null> {
  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = token.slice(0, dotIdx);
  const sigPart = token.slice(dotIdx + 1);
  const sigBytes = fromBase64Url(sigPart);
  if (!sigBytes) return null;

  try {
    const key = await importHmacKey(secret);
    const ok = await getCrypto().subtle.verify(
      'HMAC',
      key,
      sigBytes as BufferSource,
      new TextEncoder().encode(`${expectedPurpose}:${encoded}`)
    );
    if (!ok) return null;

    const payloadBytes = fromBase64Url(encoded);
    if (!payloadBytes) return null;
    const parsed = JSON.parse(new TextDecoder().decode(payloadBytes)) as T & {
      typ?: unknown;
    };
    if (!parsed || typeof parsed !== 'object' || parsed.typ !== expectedPurpose) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(headerValue: string | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!headerValue) return map;
  for (const part of headerValue.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (name) {
      map.set(name, val);
    }
  }
  return map;
}

function getSessionCookieName(isHttps: boolean): string {
  return isHttps ? SECURE_SESSION_COOKIE_NAME : SESSION_COOKIE_NAME;
}

function getOAuthStateCookieName(isHttps: boolean): string {
  return isHttps ? SECURE_OAUTH_STATE_COOKIE_NAME : OAUTH_STATE_COOKIE_NAME;
}

function getAuthEventCookieName(isHttps: boolean): string {
  return isHttps ? SECURE_AUTH_EVENT_COOKIE_NAME : AUTH_EVENT_COOKIE_NAME;
}

function formatCookieHeader(
  name: string,
  value: string,
  maxAgeSeconds: number,
  isHttps: boolean
): string {
  const attrs = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) {
    attrs.push('Secure');
  }
  return attrs.join('; ');
}

function appendClearSessionCookies(headers: Headers, isHttps: boolean): void {
  headers.append('Set-Cookie', formatCookieHeader(SESSION_COOKIE_NAME, '', 0, isHttps));
  if (isHttps) {
    headers.append(
      'Set-Cookie',
      formatCookieHeader(SECURE_SESSION_COOKIE_NAME, '', 0, true)
    );
  }
}

function appendClearOAuthStateCookies(headers: Headers, isHttps: boolean): void {
  headers.append('Set-Cookie', formatCookieHeader(OAUTH_STATE_COOKIE_NAME, '', 0, isHttps));
  if (isHttps) {
    headers.append(
      'Set-Cookie',
      formatCookieHeader(SECURE_OAUTH_STATE_COOKIE_NAME, '', 0, true)
    );
  }
}

export function appendClearAuthEventCookies(headers: Headers, isHttps: boolean): void {
  headers.append('Set-Cookie', formatCookieHeader(AUTH_EVENT_COOKIE_NAME, '', 0, isHttps));
  if (isHttps) {
    headers.append(
      'Set-Cookie',
      formatCookieHeader(SECURE_AUTH_EVENT_COOKIE_NAME, '', 0, true)
    );
  }
}

async function createAuthEventCookieHeader(
  userId: string,
  kind: 'google_signup' | 'google_login',
  secret: string,
  isHttps: boolean,
  referralCode?: string | null
): Promise<string> {
  const normalizedRef = normalizeReferralCode(referralCode);
  const token = await signPayload(
    {
      typ: 'auth_event',
      jti: randomBase64Url(16),
      sub: userId,
      kind,
      ...(normalizedRef ? { ref: normalizedRef } : {}),
      exp: Math.floor(Date.now() / 1000) + AUTH_EVENT_TTL_SECONDS,
    } satisfies AuthEventPayload,
    'auth_event',
    secret
  );
  return formatCookieHeader(
    getAuthEventCookieName(isHttps),
    token,
    AUTH_EVENT_TTL_SECONDS,
    isHttps
  );
}

/**
 * Consumes a one-time, HMAC-signed post-OAuth auth event cookie bound to the active user.
 * Always clears the cookie once observed so it cannot be replayed or linger for another user.
 */
export async function consumeAuthEventCookie(
  request: Request,
  env: CloudEnv,
  expectedUserId: string
): Promise<{
  event: { kind: 'google_signup' | 'google_login'; referralCode: string | null } | null;
  clearCookies: string[];
}> {
  const secret = getSigningSecret(env);
  if (!secret) return { event: null, clearCookies: [] };
  const isHttps = isHttpsRequest(request);
  const cookies = parseCookies(request.headers.get('Cookie'));
  const rawToken = cookies.get(getAuthEventCookieName(isHttps));
  if (!rawToken) return { event: null, clearCookies: [] };

  const clearHeaders = new Headers();
  appendClearAuthEventCookies(clearHeaders, isHttps);
  const clearCookies: string[] = [];
  clearHeaders.forEach((value, key) => {
    if (key.toLowerCase() === 'set-cookie') clearCookies.push(value);
  });

  const payload = await verifySignedPayload<AuthEventPayload>(
    rawToken,
    'auth_event',
    secret
  );
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    !payload ||
    payload.sub !== expectedUserId ||
    typeof payload.jti !== 'string' ||
    !payload.jti ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    (payload.kind !== 'google_signup' && payload.kind !== 'google_login')
  ) {
    return { event: null, clearCookies };
  }

  if (env.DB) {
    await ensureUsersTable(env.DB);
    const consumeRes = (await env.DB
      .prepare(
        `INSERT INTO auth_rate_limits (key, attempts, window_start, blocked_until)
         VALUES (?, 1, ?, ?)
         ON CONFLICT(key) DO NOTHING`
      )
      .bind(`auth_event:${payload.jti}`, nowSec, payload.exp)
      .run()) as D1RunResultLike | undefined;
    if (consumeRes?.meta?.changes === 0) {
      return { event: null, clearCookies };
    }
  }

  return {
    event: {
      kind: payload.kind,
      referralCode: normalizeReferralCode(payload.ref),
    },
    clearCookies,
  };
}

function isHttpsRequest(request: Request): boolean {
  try {
    return new URL(request.url).protocol === 'https:';
  } catch {
    return true;
  }
}

export function isJsonContentType(request: Request): boolean {
  const ct = request.headers.get('Content-Type');
  if (!ct) return false;
  const mediaType = ct.split(';')[0].trim().toLowerCase();
  return mediaType === 'application/json';
}

async function readBytesWithLimit(
  source: { headers: Headers; body: ReadableStream<Uint8Array> | null; arrayBuffer(): Promise<ArrayBuffer> },
  maxBytes: number
): Promise<{ bytes: Uint8Array } | { tooLarge: true } | { readError: true }> {
  const lenHeader = source.headers.get('Content-Length');
  if (lenHeader) {
    const declaredLength = Number(lenHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return { tooLarge: true };
    }
  }

  if (!source.body || typeof source.body.getReader !== 'function') {
    try {
      const buffer = await source.arrayBuffer();
      if (buffer.byteLength > maxBytes) {
        return { tooLarge: true };
      }
      return { bytes: new Uint8Array(buffer) };
    } catch {
      return { readError: true };
    }
  }

  const reader = source.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          void reader.cancel().catch(() => {});
          return { tooLarge: true };
        }
        chunks.push(value);
      }
    }
    const merged = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes: merged };
  } catch {
    return { readError: true };
  }
}

export async function readTextWithLimit(
  request: Request,
  maxBytes: number
): Promise<{ text: string } | { tooLarge: true } | { readError: true }> {
  const result = await readBytesWithLimit(request, maxBytes);
  if ('bytes' in result) {
    return { text: new TextDecoder().decode(result.bytes) };
  }
  return result;
}

export async function createSessionCookieHeader(
  user: AuthUser,
  secret: string,
  isHttps: boolean,
  db?: D1DatabaseLike
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + SESSION_TTL_SECONDS;
  const sessionId = getCrypto().randomUUID();

  if (db) {
    await ensureUsersTable(db);
    await db
      .prepare('DELETE FROM auth_sessions WHERE user_id = ? AND expires_at <= ?')
      .bind(user.id, nowSec)
      .run();
    if (Math.random() < 0.05) {
      await db
        .prepare('DELETE FROM auth_sessions WHERE expires_at <= ?')
        .bind(nowSec)
        .run()
        .catch(() => {});
    }
    await db
      .prepare(
        `INSERT INTO auth_sessions (id, user_id, expires_at, created_at)
         VALUES (?, ?, ?, ?)`
      )
      .bind(sessionId, user.id, exp, new Date().toISOString())
      .run();
  }

  const payload: SessionPayload = {
    typ: 'session',
    sid: sessionId,
    sub: user.id,
    exp,
  };
  const token = await signPayload(payload, 'session', secret);
  return formatCookieHeader(
    getSessionCookieName(isHttps),
    token,
    SESSION_TTL_SECONDS,
    isHttps
  );
}

export async function authenticateSessionWithMeta(
  request: Request,
  env?: CloudEnv,
  options?: { ensureReferralCode?: boolean }
): Promise<{ user: AuthUser; sessionId: string } | null> {
  const secret = getSigningSecret(env);
  if (!secret || !env?.DB) return null;

  const isHttps = isHttpsRequest(request);
  const cookies = parseCookies(request.headers.get('Cookie'));
  const rawToken = cookies.get(getSessionCookieName(isHttps));
  if (!rawToken) return null;

  const payload = await verifySignedPayload<SessionPayload>(rawToken, 'session', secret);
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    !payload ||
    typeof payload.sid !== 'string' ||
    !payload.sid ||
    typeof payload.sub !== 'string' ||
    !payload.sub
  ) {
    return null;
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    return null;
  }

  await ensureUsersTable(env.DB);
  const row = await env.DB
    .prepare(
      `SELECT u.id, u.username, u.email, u.display_name, u.password_hash, u.referral_code, a.updated_at AS avatar_updated_at, s.expires_at
       FROM auth_sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN user_avatars a ON a.user_id = u.id
       WHERE s.id = ? AND s.user_id = ?`
    )
    .bind(payload.sid, payload.sub)
    .first<SessionJoinRow>();

  if (!row || row.expires_at <= nowSec) {
    return null;
  }

  const referralCode =
    row.referral_code === null && options?.ensureReferralCode
      ? await ensureUserReferralCode(env.DB, row.id)
      : row.referral_code ?? null;

  return {
    user: {
      id: row.id,
      username: row.username,
      email: row.email,
      displayName: row.display_name || row.username,
      hasPassword: Boolean(row.password_hash),
      avatarUrl: buildAvatarUrl(row.avatar_updated_at, row.id),
      ...(referralCode ? { referralCode } : {}),
    },
    sessionId: payload.sid,
  };
}

export async function authenticateSession(
  request: Request,
  env?: CloudEnv,
  options?: { ensureReferralCode?: boolean }
): Promise<AuthUser | null> {
  const session = await authenticateSessionWithMeta(request, env, options);
  return session?.user ?? null;
}

async function derivePbkdf2(
  password: string,
  salt: Uint8Array,
  iterations: number
): Promise<Uint8Array> {
  const cryptoApi = getCrypto();
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await cryptoApi.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: salt as BufferSource,
      iterations,
    },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  getCrypto().getRandomValues(salt);
  const derived = await derivePbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${toBase64Url(salt)}$${toBase64Url(derived)}`;
}

function getPasswordHashIterations(storedHash: string): number | null {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return null;
  const iterations = Number(parts[1]);
  return Number.isInteger(iterations) ? iterations : null;
}

export async function verifyPassword(
  password: string,
  storedHash: string
): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2_sha256') return false;
  const iterations = Number(parts[1]);
  if (!Number.isInteger(iterations) || iterations < 1000 || iterations > 100_000) {
    return false;
  }
  const salt = fromBase64Url(parts[2]);
  const expected = fromBase64Url(parts[3]);
  if (!salt || !expected) return false;

  const actual = await derivePbkdf2(password, salt, iterations);
  return constantTimeBytesEqual(actual, expected);
}

function normalizeIdentifier(raw: unknown): {
  identifier: string;
  isEmail: boolean;
} | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;

  if (cleaned.includes('@')) {
    if (cleaned.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      return { identifier: cleaned, isEmail: true };
    }
    return null;
  }

  if (/^[a-z0-9_.-]{3,32}$/.test(cleaned)) {
    return { identifier: cleaned, isEmail: false };
  }
  return null;
}

function isValidPassword(raw: unknown): raw is string {
  return (
    typeof raw === 'string' &&
    raw.length >= MIN_PASSWORD_LENGTH &&
    raw.length <= MAX_PASSWORD_LENGTH &&
    raw.trim().length > 0
  );
}

async function readJsonBody(request: Request): Promise<{
  data: Record<string, unknown> | null;
  unsupportedMedia?: boolean;
  tooLarge?: boolean;
}> {
  if (!isJsonContentType(request)) {
    return { data: null, unsupportedMedia: true };
  }
  const body = await readTextWithLimit(request, MAX_AUTH_BODY_BYTES);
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

export function buildAvatarUrl(
  updatedAt: string | null | undefined,
  userId?: string
): string | null {
  if (!updatedAt) return null;
  const params = new URLSearchParams({ v: updatedAt });
  if (userId) {
    params.set('userId', userId);
  }
  return `/api/auth/avatar?${params.toString()}`;
}

export function normalizeReferralCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase();
  if (!cleaned || !REFERRAL_CODE_PATTERN.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function generateReferralCode(): string {
  const bytes = new Uint8Array(REFERRAL_CODE_LENGTH);
  getCrypto().getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < bytes.length; i += 1) {
    code += RECOVERY_ALPHABET[bytes[i] & 31];
  }
  return code;
}

function isSameOriginReferralNavigation(request: Request): boolean {
  let requestOrigin: string;
  try {
    requestOrigin = new URL(request.url).origin;
  } catch {
    return false;
  }

  const fetchSite = request.headers.get('Sec-Fetch-Site')?.trim().toLowerCase();
  if (fetchSite) {
    return fetchSite === 'same-origin';
  }

  const originHeader = request.headers.get('Origin')?.trim();
  if (originHeader) {
    try {
      return new URL(originHeader).origin === requestOrigin;
    } catch {
      return false;
    }
  }

  const refererHeader = request.headers.get('Referer')?.trim();
  if (refererHeader) {
    try {
      return new URL(refererHeader).origin === requestOrigin;
    } catch {
      return false;
    }
  }

  return false;
}

function isReferralCodeUniqueError(err: unknown): boolean {
  return (
    isUniqueConstraintError(err) &&
    /referral_code/i.test(err instanceof Error ? err.message : '')
  );
}

async function resolveReferrer(
  db: D1DatabaseLike,
  rawCode: unknown
): Promise<{ userId: string; code: string } | null> {
  const normalized = normalizeReferralCode(rawCode);
  if (!normalized) return null;
  const row = await db
    .prepare('SELECT id, referral_code FROM users WHERE referral_code = ?')
    .bind(normalized)
    .first<{ id: string; referral_code: string | null }>();
  if (!row || !row.id || !row.referral_code) return null;
  return { userId: row.id, code: row.referral_code };
}

async function generateAvailableReferralCode(db: D1DatabaseLike): Promise<string> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = generateReferralCode();
    const existing = await db
      .prepare('SELECT id FROM users WHERE referral_code = ?')
      .bind(candidate)
      .first<{ id: string }>();
    if (!existing) return candidate;
  }
  return generateReferralCode();
}

async function ensureUserReferralCode(
  db: D1DatabaseLike,
  userId: string
): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const candidate = generateReferralCode();
    try {
      const res = (await db
        .prepare(
          'UPDATE users SET referral_code = ? WHERE id = ? AND referral_code IS NULL'
        )
        .bind(candidate, userId)
        .run()) as D1RunResultLike | undefined;
      if (res?.meta?.changes === 0) {
        const current = await db
          .prepare('SELECT referral_code FROM users WHERE id = ?')
          .bind(userId)
          .first<{ referral_code: string | null }>();
        return current?.referral_code ?? null;
      }
      return candidate;
    } catch (err) {
      if (!isUniqueConstraintError(err)) {
        console.error('[auth] Failed to backfill referral code:', err);
        return null;
      }
    }
  }
  return null;
}

function toAuthUser(
  row: UserRow,
  avatarUpdatedAt?: string | null,
  referralCodeOverride?: string | null
): AuthUser {
  const referralCode =
    referralCodeOverride !== undefined
      ? referralCodeOverride
      : row.referral_code ?? null;
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    displayName: row.display_name,
    hasPassword: Boolean(row.password_hash),
    avatarUrl: buildAvatarUrl(avatarUpdatedAt, row.id),
    ...(referralCode ? { referralCode } : {}),
  };
}

function isAllowedGoogleAvatarUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.port || parsed.username || parsed.password || parsed.hash) return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'lh3.googleusercontent.com' ||
      host.endsWith('.googleusercontent.com') ||
      host.endsWith('.ggpht.com') ||
      /^lh\d+\.google\.com$/.test(host)
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function detectRasterImageMime(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

async function getUserAvatarUpdatedAt(
  db: D1DatabaseLike,
  userId: string
): Promise<string | null> {
  const row = await db
    .prepare('SELECT updated_at FROM user_avatars WHERE user_id = ?')
    .bind(userId)
    .first<{ updated_at: string }>();
  return row?.updated_at ?? null;
}

async function syncGoogleUserAvatar(
  db: D1DatabaseLike,
  userId: string,
  rawPictureUrl: unknown
): Promise<string | null> {
  let currentUrl = isAllowedGoogleAvatarUrl(rawPictureUrl);
  if (!currentUrl) {
    return getUserAvatarUpdatedAt(db, userId);
  }

  try {
    let res: Response | null = null;
    for (let hop = 0; hop <= 3; hop += 1) {
      const candidate = await fetchWithTimeout(
        currentUrl,
        {
          redirect: 'manual',
          headers: {
            Accept: 'image/webp,image/png,image/jpeg,image/gif,*/*;q=0.8',
          },
        },
        5000
      );

      if (candidate.status >= 300 && candidate.status < 400) {
        const location = candidate.headers.get('location');
        if (!location || hop === 3) {
          return getUserAvatarUpdatedAt(db, userId);
        }
        const resolved = new URL(location, currentUrl).toString();
        const nextAllowed = isAllowedGoogleAvatarUrl(resolved);
        if (!nextAllowed) {
          return getUserAvatarUpdatedAt(db, userId);
        }
        currentUrl = nextAllowed;
        continue;
      }

      res = candidate;
      break;
    }

    if (!res || !res.ok) {
      return getUserAvatarUpdatedAt(db, userId);
    }

    const declaredMime = (res.headers.get('content-type') || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (declaredMime && !ALLOWED_AVATAR_MIMES.has(declaredMime)) {
      return getUserAvatarUpdatedAt(db, userId);
    }

    const lenHeader = Number(res.headers.get('content-length') || 0);
    if (Number.isFinite(lenHeader) && lenHeader > MAX_AVATAR_BYTES) {
      return getUserAvatarUpdatedAt(db, userId);
    }

    const bodyResult = await readBytesWithLimit(res, MAX_AVATAR_BYTES);
    if (!('bytes' in bodyResult) || bodyResult.bytes.byteLength === 0) {
      return getUserAvatarUpdatedAt(db, userId);
    }

    const bytes = bodyResult.bytes;
    const detectedMime = detectRasterImageMime(bytes);
    if (!detectedMime || !ALLOWED_AVATAR_MIMES.has(detectedMime)) {
      return getUserAvatarUpdatedAt(db, userId);
    }

    const updatedAt = new Date().toISOString();
    await db
      .prepare(
        `INSERT INTO user_avatars (user_id, mime_type, data_base64, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           mime_type = excluded.mime_type,
           data_base64 = excluded.data_base64,
           updated_at = excluded.updated_at`
      )
      .bind(userId, detectedMime, toBase64Url(bytes), updatedAt)
      .run();
    return updatedAt;
  } catch {
    return getUserAvatarUpdatedAt(db, userId);
  }
}

function normalizeRecoveryCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return cleaned.length === 10 ? cleaned : null;
}

function generateSingleRecoveryCode(): string {
  const bytes = new Uint8Array(10);
  getCrypto().getRandomValues(bytes);
  let chars = '';
  for (let i = 0; i < bytes.length; i += 1) {
    chars += RECOVERY_ALPHABET[bytes[i] & 31];
  }
  return `${chars.slice(0, 5)}-${chars.slice(5)}`;
}

async function hashRecoveryCode(salt: string, cleanCode: string): Promise<Uint8Array> {
  const digest = await getCrypto().subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`${salt}:${cleanCode}`)
  );
  return new Uint8Array(digest);
}

async function generateRecoveryCodesBundle(): Promise<{
  plainCodes: string[];
  salt: string;
  hashes: string[];
}> {
  const salt = randomBase64Url(16);
  const plainCodes: string[] = [];
  const hashes: string[] = [];

  for (let i = 0; i < RECOVERY_CODE_COUNT; i += 1) {
    const formatted = generateSingleRecoveryCode();
    const clean = formatted.replace('-', '');
    plainCodes.push(formatted);
    hashes.push(toBase64Url(await hashRecoveryCode(salt, clean)));
  }

  return { plainCodes, salt, hashes };
}

async function saveRecoveryCodes(
  db: D1DatabaseLike,
  userId: string,
  salt: string,
  hashes: string[],
  updatedAt: string
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO recovery_codes (user_id, salt, hashes_json, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         salt = excluded.salt,
         hashes_json = excluded.hashes_json,
         updated_at = excluded.updated_at`
    )
    .bind(userId, salt, JSON.stringify(hashes), updatedAt)
    .run();
}

export function getClientIp(request: Request): string | null {
  const cfIp = request.headers.get('CF-Connecting-IP')?.trim();
  if (cfIp) return cfIp.slice(0, 64);
  return null;
}

export function buildRateLimitKeys(
  prefix: string,
  clientIp: string | null,
  identifier?: string
): string[] {
  const keys: string[] = [];
  if (clientIp) {
    keys.push(`${prefix}:ip:${clientIp}`);
  }
  if (identifier) {
    keys.push(`${prefix}:u:${identifier}`);
  }
  return keys;
}

/**
 * Keys auth throttling on (IP, identifier) rather than identifier alone so one
 * attacker IP cannot lock a victim's legitimate IP out of signing in or resetting.
 */
export function buildScopedAuthRateLimitKeys(
  prefix: string,
  clientIp: string | null,
  identifier: string
): { ipKey: string; scopedUserKey: string; keys: string[] } {
  const ipScope = clientIp ?? 'noip';
  const ipKey = `${prefix}:ip:${ipScope}`;
  const scopedUserKey = `${prefix}:ip:${ipScope}:u:${identifier}`;
  return {
    ipKey,
    scopedUserKey,
    keys: [ipKey, scopedUserKey],
  };
}

async function recordAuthFailureLimits(
  db: D1DatabaseLike,
  ipKey: string,
  scopedUserKey: string,
  ipMaxAttempts: number,
  userMaxAttempts: number,
  windowSeconds = 900
): Promise<void> {
  await recordRateLimitFailure(db, ipKey, ipMaxAttempts, windowSeconds, windowSeconds);
  await recordRateLimitFailure(
    db,
    scopedUserKey,
    userMaxAttempts,
    windowSeconds,
    windowSeconds
  );
}

export async function checkRateLimits(
  db: D1DatabaseLike,
  keys: readonly string[]
): Promise<number | null> {
  if (keys.length === 0) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  let maxRetryAfter: number | null = null;
  for (const key of keys) {
    const row = await db
      .prepare(
        'SELECT key, attempts, window_start, blocked_until FROM auth_rate_limits WHERE key = ?'
      )
      .bind(key)
      .first<RateLimitRow>();
    if (row && row.blocked_until > nowSec) {
      const waitSec = row.blocked_until - nowSec;
      maxRetryAfter = maxRetryAfter === null ? waitSec : Math.max(maxRetryAfter, waitSec);
    }
  }
  return maxRetryAfter;
}

export async function recordRateLimitFailure(
  db: D1DatabaseLike,
  key: string,
  maxAttempts: number,
  windowSeconds: number,
  blockSeconds: number
): Promise<void> {
  const nowSec = Math.floor(Date.now() / 1000);
  const blockUntilOnTrigger = nowSec + blockSeconds;
  const immediateBlock = maxAttempts <= 1 ? blockUntilOnTrigger : 0;

  await db
    .prepare(
      `INSERT INTO auth_rate_limits (key, attempts, window_start, blocked_until)
       VALUES (?, 1, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         attempts = CASE
           WHEN ? - auth_rate_limits.window_start >= ? THEN 1
           ELSE auth_rate_limits.attempts + 1
         END,
         window_start = CASE
           WHEN ? - auth_rate_limits.window_start >= ? THEN ?
           ELSE auth_rate_limits.window_start
         END,
         blocked_until = CASE
           WHEN ? - auth_rate_limits.window_start >= ? THEN ?
           WHEN auth_rate_limits.attempts + 1 >= ? THEN MAX(auth_rate_limits.blocked_until, ?)
           ELSE auth_rate_limits.blocked_until
         END`
    )
    .bind(
      key,
      nowSec,
      immediateBlock,
      nowSec,
      windowSeconds,
      nowSec,
      windowSeconds,
      nowSec,
      nowSec,
      windowSeconds,
      immediateBlock,
      maxAttempts,
      blockUntilOnTrigger
    )
    .run();

  if (Math.random() < 0.05) {
    await db
      .prepare('DELETE FROM auth_rate_limits WHERE blocked_until <= ? AND window_start <= ?')
      .bind(nowSec, nowSec - 3600)
      .run()
      .catch(() => {});
  }
}

export async function clearRateLimit(db: D1DatabaseLike, key: string): Promise<void> {
  await db.prepare('DELETE FROM auth_rate_limits WHERE key = ?').bind(key).run();
}

export function rateLimitResponse(retryAfterSec: number): Response {
  return jsonResponse(
    { error: 'Too many attempts. Please wait a few minutes and try again.' },
    429,
    { 'Retry-After': String(Math.max(1, retryAfterSec)) }
  );
}

export function isUniqueConstraintError(err: unknown): boolean {
  return (
    err instanceof Error &&
    /unique|constraint/i.test(err.message)
  );
}

async function handleSignup(
  request: Request,
  db: D1DatabaseLike,
  secret: string
): Promise<Response> {
  const clientIp = getClientIp(request);
  const ipKey = `signup:ip:${clientIp ?? 'noip'}`;
  const retryAfter = await checkRateLimits(db, [ipKey]);
  if (retryAfter !== null) {
    return rateLimitResponse(retryAfter);
  }

  const bodyRes = await readJsonBody(request);
  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const body = bodyRes.data;
  if (!body) {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const normalized = normalizeIdentifier(body.username);
  if (!normalized) {
    return jsonResponse(
      {
        error:
          'Enter a valid email or username (3-32 characters: letters, numbers, ., _, -).',
      },
      400
    );
  }

  if (!isValidPassword(body.password)) {
    return jsonResponse(
      {
        error: `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters and not blank.`,
      },
      400
    );
  }
  const password = body.password;

  await recordRateLimitFailure(db, ipKey, 10, 3600, 3600);

  const rawDisplay =
    typeof body.displayName === 'string' ? body.displayName.trim() : '';
  const displayName = rawDisplay
    ? rawDisplay.slice(0, 60)
    : normalized.isEmail
      ? normalized.identifier.split('@')[0]
      : normalized.identifier;

  const existing = await db
    .prepare('SELECT id FROM users WHERE username = ? OR email = ?')
    .bind(normalized.identifier, normalized.identifier)
    .first<{ id: string }>();

  if (existing) {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    return jsonResponse({ error: 'That username or email is already registered.' }, 409);
  }

  const userId = getCrypto().randomUUID();
  const referrer = await resolveReferrer(db, body.referralCode);
  const passwordHash = await hashPassword(password);
  const createdAt = new Date().toISOString();
  const recovery = await generateRecoveryCodesBundle();

  let referralCode = '';
  let inserted = false;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    referralCode = await generateAvailableReferralCode(db);

    const insertUserStmt = db
      .prepare(
        `INSERT INTO users (id, username, email, google_sub, display_name, password_hash, created_at, referral_code, referred_by_user_id, referred_by_code, referred_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        userId,
        normalized.identifier,
        null, // Unverified password signups never claim a verified email
        displayName,
        passwordHash,
        createdAt,
        referralCode,
        referrer?.userId ?? null,
        referrer?.code ?? null,
        referrer ? createdAt : null
      );

    const insertRecoveryStmt = db
      .prepare(
        `INSERT INTO recovery_codes (user_id, salt, hashes_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           salt = excluded.salt,
           hashes_json = excluded.hashes_json,
           updated_at = excluded.updated_at`
      )
      .bind(userId, recovery.salt, JSON.stringify(recovery.hashes), createdAt);

    try {
      if (typeof db.batch === 'function') {
        await db.batch([insertUserStmt, insertRecoveryStmt]);
      } else {
        await insertUserStmt.run();
        try {
          await insertRecoveryStmt.run();
        } catch (err) {
          await db.prepare('DELETE FROM users WHERE id = ?').bind(userId).run();
          throw err;
        }
      }
      inserted = true;
      break;
    } catch (err) {
      if (isReferralCodeUniqueError(err) && attempt < 4) {
        continue;
      }
      if (isUniqueConstraintError(err)) {
        return jsonResponse({ error: 'That username or email is already registered.' }, 409);
      }
      throw err;
    }
  }

  if (!inserted) {
    return jsonResponse({ error: 'Failed to allocate a unique referral code. Please try again.' }, 503);
  }

  const user: AuthUser = {
    id: userId,
    username: normalized.identifier,
    email: null, // Unverified password signups never claim a verified email
    displayName,
    hasPassword: true,
    referralCode,
  };

  const cookie = await createSessionCookieHeader(
    user,
    secret,
    isHttpsRequest(request),
    db
  );
  return jsonResponse(
    {
      user,
      recoveryCodes: recovery.plainCodes,
      attributedReferralCode: referrer?.code ?? null,
    },
    201,
    {
      'Set-Cookie': cookie,
    }
  );
}

async function handleResetPassword(
  request: Request,
  db: D1DatabaseLike,
  secret: string
): Promise<Response> {
  const clientIp = getClientIp(request);
  const preCheckIpKey = `reset:ip:${clientIp ?? 'noip'}`;
  const ipBlocked = await checkRateLimits(db, [preCheckIpKey]);
  if (ipBlocked !== null) {
    return rateLimitResponse(ipBlocked);
  }

  const bodyRes = await readJsonBody(request);
  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const body = bodyRes.data;
  if (!body) {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const normalized = normalizeIdentifier(body.username);
  const cleanCode = normalizeRecoveryCode(body.recoveryCode);

  if (!normalized || !cleanCode) {
    return jsonResponse(
      { error: 'Username/email and a valid 10-character recovery code are required.' },
      400
    );
  }

  if (!isValidPassword(body.newPassword)) {
    return jsonResponse(
      {
        error: `New password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters and not blank.`,
      },
      400
    );
  }
  const newPassword = body.newPassword;

  const {
    ipKey: resetIpKey,
    scopedUserKey: resetUserKey,
    keys: resetKeys,
  } = buildScopedAuthRateLimitKeys('reset', clientIp, normalized.identifier);
  const blocked = await checkRateLimits(db, resetKeys);
  if (blocked !== null) {
    return rateLimitResponse(blocked);
  }

  const row = await db
    .prepare(
      `SELECT id, username, email, google_sub, display_name, password_hash, created_at, referral_code
       FROM users
       WHERE username = ? OR email = ?
       ORDER BY CASE WHEN username = ? THEN 0 ELSE 1 END,
                CASE WHEN password_hash IS NOT NULL THEN 0 ELSE 1 END
       LIMIT 1`
    )
    .bind(normalized.identifier, normalized.identifier, normalized.identifier)
    .first<UserRow>();

  if (!row || !row.password_hash) {
    await verifyPassword(newPassword, DUMMY_PASSWORD_HASH);
    await recordAuthFailureLimits(db, resetIpKey, resetUserKey, 15, 5);
    return jsonResponse({ error: 'Invalid username/email or recovery code.' }, 401);
  }

  const recoveryRow = await db
    .prepare(
      `SELECT user_id, salt, hashes_json, updated_at
       FROM recovery_codes
       WHERE user_id = ?`
    )
    .bind(row.id)
    .first<RecoveryRow>();

  if (!recoveryRow) {
    await verifyPassword(newPassword, DUMMY_PASSWORD_HASH);
    await recordAuthFailureLimits(db, resetIpKey, resetUserKey, 15, 5);
    return jsonResponse({ error: 'Invalid username/email or recovery code.' }, 401);
  }

  let storedHashes: string[] = [];
  try {
    const parsed = JSON.parse(recoveryRow.hashes_json);
    if (Array.isArray(parsed)) {
      storedHashes = parsed.filter((x): x is string => typeof x === 'string');
    }
  } catch {
    storedHashes = [];
  }

  const candidateBytes = await hashRecoveryCode(recoveryRow.salt, cleanCode);
  let matchedIndex = -1;
  for (let i = 0; i < storedHashes.length; i += 1) {
    const expectedBytes = fromBase64Url(storedHashes[i]);
    if (expectedBytes && constantTimeBytesEqual(candidateBytes, expectedBytes)) {
      matchedIndex = i;
    }
  }

  if (matchedIndex === -1) {
    await verifyPassword(newPassword, DUMMY_PASSWORD_HASH);
    await recordAuthFailureLimits(db, resetIpKey, resetUserKey, 15, 5);
    return jsonResponse({ error: 'Invalid username/email or recovery code.' }, 401);
  }

  const remaining = storedHashes.filter((_, idx) => idx !== matchedIndex);
  const updatedAt = new Date().toISOString();
  const nextPasswordHash = await hashPassword(newPassword);

  // Optimistic compare-and-set prevents concurrent TOCTOU reuse of the same recovery code
  const casResult = (await db
    .prepare(
      `UPDATE recovery_codes
       SET hashes_json = ?, updated_at = ?
       WHERE user_id = ? AND hashes_json = ?`
    )
    .bind(JSON.stringify(remaining), updatedAt, row.id, recoveryRow.hashes_json)
    .run()) as D1RunResultLike | undefined;

  if (casResult?.meta?.changes === 0) {
    await recordAuthFailureLimits(db, resetIpKey, resetUserKey, 15, 5);
    return jsonResponse({ error: 'Invalid username/email or recovery code.' }, 401);
  }

  await ensurePushSubscriptionsTable(db);
  const updatePwdStmt = db
    .prepare('UPDATE users SET password_hash = ? WHERE id = ?')
    .bind(nextPasswordHash, row.id);
  const revokeSessionsStmt = db
    .prepare('DELETE FROM auth_sessions WHERE user_id = ?')
    .bind(row.id);
  const revokePushSubsStmt = db
    .prepare('DELETE FROM push_subscriptions WHERE user_id = ?')
    .bind(row.id);

  await runBatch(db, [updatePwdStmt, revokeSessionsStmt, revokePushSubsStmt]);

  await clearRateLimit(db, resetUserKey);

  const referralCode =
    row.referral_code === null
      ? await ensureUserReferralCode(db, row.id)
      : row.referral_code ?? null;
  const user = toAuthUser(row, await getUserAvatarUpdatedAt(db, row.id), referralCode);
  const cookie = await createSessionCookieHeader(
    user,
    secret,
    isHttpsRequest(request),
    db
  );
  return jsonResponse(
    { user, remainingRecoveryCodes: remaining.length },
    200,
    { 'Set-Cookie': cookie }
  );
}

async function handleRecoveryCodesStatus(
  request: Request,
  db: D1DatabaseLike,
  env: CloudEnv
): Promise<Response> {
  const user = await authenticateSession(request, env);
  if (!user) {
    return jsonResponse({ error: 'Sign in required.' }, 401);
  }

  const row = await db
    .prepare('SELECT hashes_json FROM recovery_codes WHERE user_id = ?')
    .bind(user.id)
    .first<{ hashes_json: string }>();

  let remainingCount = 0;
  if (row) {
    try {
      const parsed = JSON.parse(row.hashes_json);
      if (Array.isArray(parsed)) {
        remainingCount = parsed.length;
      }
    } catch {
      remainingCount = 0;
    }
  }

  return jsonResponse({ remainingCount }, 200);
}

async function handleRegenerateRecoveryCodes(
  request: Request,
  db: D1DatabaseLike,
  env: CloudEnv
): Promise<Response> {
  const sessionUser = await authenticateSession(request, env);
  if (!sessionUser) {
    return jsonResponse({ error: 'Sign in required.' }, 401);
  }

  const rateKey = `regen:u:${sessionUser.id}`;
  const retryAfter = await checkRateLimits(db, [rateKey]);
  if (retryAfter !== null) {
    return rateLimitResponse(retryAfter);
  }

  const bodyRes = await readJsonBody(request);
  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const body = bodyRes.data;
  const currentPassword =
    body && typeof body.currentPassword === 'string' ? body.currentPassword : '';
  if (!currentPassword) {
    return jsonResponse(
      { error: 'Enter your current password to regenerate recovery codes.' },
      400
    );
  }
  if (currentPassword.length > MAX_PASSWORD_LENGTH) {
    await recordRateLimitFailure(db, rateKey, 5, 900, 900);
    return jsonResponse({ error: 'Incorrect current password.' }, 401);
  }

  const userRow = await db
    .prepare('SELECT id, password_hash FROM users WHERE id = ?')
    .bind(sessionUser.id)
    .first<{ id: string; password_hash: string | null }>();

  if (!userRow) {
    return jsonResponse({ error: 'Account not found.' }, 404);
  }
  if (!userRow.password_hash) {
    return jsonResponse(
      { error: 'Recovery codes are only available for password accounts.' },
      400
    );
  }

  const valid = await verifyPassword(currentPassword, userRow.password_hash);
  if (!valid) {
    await recordRateLimitFailure(db, rateKey, 5, 900, 900);
    return jsonResponse({ error: 'Incorrect current password.' }, 401);
  }

  await clearRateLimit(db, rateKey);

  const recovery = await generateRecoveryCodesBundle();
  await saveRecoveryCodes(
    db,
    sessionUser.id,
    recovery.salt,
    recovery.hashes,
    new Date().toISOString()
  );

  return jsonResponse(
    {
      recoveryCodes: recovery.plainCodes,
      remainingCount: recovery.plainCodes.length,
    },
    200
  );
}

async function handleDeleteAccount(
  request: Request,
  db: D1DatabaseLike,
  env: CloudEnv
): Promise<Response> {
  const sessionUser = await authenticateSession(request, env);
  if (!sessionUser) {
    return jsonResponse({ error: 'Sign in required.' }, 401);
  }

  const rateKey = `delete:u:${sessionUser.id}`;
  const retryAfter = await checkRateLimits(db, [rateKey]);
  if (retryAfter !== null) {
    return rateLimitResponse(retryAfter);
  }

  const bodyRes = await readJsonBody(request);
  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const body = bodyRes.data;
  if (!body) {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const userRow = await db
    .prepare('SELECT id, username, email, password_hash FROM users WHERE id = ?')
    .bind(sessionUser.id)
    .first<{
      id: string;
      username: string;
      email: string | null;
      password_hash: string | null;
    }>();

  if (!userRow) {
    return jsonResponse({ error: 'Account not found.' }, 404);
  }

  if (userRow.password_hash) {
    const candidatePassword =
      typeof body.password === 'string'
        ? body.password
        : typeof body.currentPassword === 'string'
          ? body.currentPassword
          : '';
    if (!candidatePassword) {
      return jsonResponse(
        { error: 'Enter your current password to delete your account.' },
        400
      );
    }
    if (candidatePassword.length > MAX_PASSWORD_LENGTH) {
      await recordRateLimitFailure(db, rateKey, 5, 900, 900);
      return jsonResponse({ error: 'Incorrect password.' }, 401);
    }
    const valid = await verifyPassword(candidatePassword, userRow.password_hash);
    if (!valid) {
      await recordRateLimitFailure(db, rateKey, 5, 900, 900);
      return jsonResponse({ error: 'Incorrect password.' }, 401);
    }
  } else {
    const confirmation =
      typeof body.confirmation === 'string' ? body.confirmation.trim() : '';
    if (confirmation !== 'DELETE') {
      return jsonResponse(
        { error: 'Type DELETE to confirm account deletion.' },
        400
      );
    }
  }

  await ensureAttendanceTable(db);
  await ensureFeedbackTable(db);
  await cleanupUserRoomsOnAccountDelete(db, userRow.id);
  await cleanupUserSharesOnAccountDelete(db, userRow.id);
  await ensurePushSubscriptionsTable(db);

  const clientIp = getClientIp(request);
  const rateKeysToClearSet = new Set<string>([
    rateKey,
    `regen:u:${userRow.id}`,
    `feedback:u:${userRow.id}`,
    `share_create:u:${userRow.id}`,
    `push_sub:u:${userRow.id}`,
    `room_join_push:u:${userRow.id}`,
    `room_join_submit:u:${userRow.id}`,
  ]);
  for (const identifier of [userRow.username, userRow.email]) {
    if (!identifier) continue;
    rateKeysToClearSet.add(`login:u:${identifier}`);
    rateKeysToClearSet.add(`reset:u:${identifier}`);
    for (const ipScopeCandidate of [clientIp, null]) {
      rateKeysToClearSet.add(
        buildScopedAuthRateLimitKeys('login', ipScopeCandidate, identifier).scopedUserKey
      );
      rateKeysToClearSet.add(
        buildScopedAuthRateLimitKeys('reset', ipScopeCandidate, identifier).scopedUserKey
      );
    }
  }
  const rateKeysToClear = Array.from(rateKeysToClearSet);

  const deleteStatements: D1PreparedStatementLike[] = [
    db
      .prepare('UPDATE users SET referred_by_user_id = NULL WHERE referred_by_user_id = ?')
      .bind(userRow.id),
    db.prepare('DELETE FROM user_attendance WHERE user_id = ?').bind(userRow.id),
    db.prepare('DELETE FROM user_feedback WHERE user_id = ?').bind(userRow.id),
    db.prepare('DELETE FROM user_avatars WHERE user_id = ?').bind(userRow.id),
    db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(userRow.id),
    db.prepare('DELETE FROM auth_sessions WHERE user_id = ?').bind(userRow.id),
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').bind(userRow.id),
    ...rateKeysToClear.map((key) =>
      db.prepare('DELETE FROM auth_rate_limits WHERE key = ?').bind(key)
    ),
    db.prepare('DELETE FROM users WHERE id = ?').bind(userRow.id),
  ];

  if (typeof db.batch === 'function') {
    await db.batch(deleteStatements);
  } else {
    for (const stmt of deleteStatements) {
      await stmt.run();
    }
  }

  const isHttps = isHttpsRequest(request);
  const headers = new Headers();
  appendClearSessionCookies(headers, isHttps);
  appendClearOAuthStateCookies(headers, isHttps);
  appendClearAuthEventCookies(headers, isHttps);

  return jsonResponse({ ok: true }, 200, headers);
}

async function handleLogin(
  request: Request,
  db: D1DatabaseLike,
  secret: string
): Promise<Response> {
  const clientIp = getClientIp(request);
  const preCheckIpKey = `login:ip:${clientIp ?? 'noip'}`;
  const ipBlocked = await checkRateLimits(db, [preCheckIpKey]);
  if (ipBlocked !== null) {
    return rateLimitResponse(ipBlocked);
  }

  const bodyRes = await readJsonBody(request);
  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const body = bodyRes.data;
  if (!body) {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const normalized = normalizeIdentifier(body.username);
  const password = typeof body.password === 'string' ? body.password : '';
  if (!normalized || !password) {
    return jsonResponse({ error: 'Username/email and password are required.' }, 400);
  }

  const {
    ipKey: loginIpKey,
    scopedUserKey: loginUserKey,
    keys: loginKeys,
  } = buildScopedAuthRateLimitKeys('login', clientIp, normalized.identifier);
  const blocked = await checkRateLimits(db, loginKeys);
  if (blocked !== null) {
    return rateLimitResponse(blocked);
  }

  if (password.length > MAX_PASSWORD_LENGTH) {
    await verifyPassword('invalid', DUMMY_PASSWORD_HASH);
    await recordAuthFailureLimits(db, loginIpKey, loginUserKey, 25, 10);
    return jsonResponse({ error: 'Invalid username/email or password.' }, 401);
  }

  const row = await db
    .prepare(
      `SELECT id, username, email, google_sub, display_name, password_hash, created_at, referral_code
       FROM users
       WHERE username = ? OR email = ?
       ORDER BY CASE WHEN username = ? THEN 0 ELSE 1 END,
                CASE WHEN password_hash IS NOT NULL THEN 0 ELSE 1 END
       LIMIT 1`
    )
    .bind(normalized.identifier, normalized.identifier, normalized.identifier)
    .first<UserRow>();

  if (!row || !row.password_hash) {
    // Burn comparable PBKDF2 time to avoid leaking account existence or auth method
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
    await recordAuthFailureLimits(db, loginIpKey, loginUserKey, 25, 10);
    return jsonResponse({ error: 'Invalid username/email or password.' }, 401);
  }

  const valid = await verifyPassword(password, row.password_hash);
  if (!valid) {
    await recordAuthFailureLimits(db, loginIpKey, loginUserKey, 25, 10);
    return jsonResponse({ error: 'Invalid username/email or password.' }, 401);
  }

  await clearRateLimit(db, loginUserKey);

  // Transparently upgrade legacy lower-iteration password hashes to current strength
  const currentIters = getPasswordHashIterations(row.password_hash);
  if (currentIters !== null && currentIters < PBKDF2_ITERATIONS) {
    const upgradedHash = await hashPassword(password);
    await db
      .prepare('UPDATE users SET password_hash = ? WHERE id = ?')
      .bind(upgradedHash, row.id)
      .run();
  }

  const referralCode =
    row.referral_code === null
      ? await ensureUserReferralCode(db, row.id)
      : row.referral_code ?? null;
  const user = toAuthUser(row, await getUserAvatarUpdatedAt(db, row.id), referralCode);
  const cookie = await createSessionCookieHeader(
    user,
    secret,
    isHttpsRequest(request),
    db
  );
  return jsonResponse({ user }, 200, { 'Set-Cookie': cookie });
}

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function handleGoogleStart(
  request: Request,
  env: CloudEnv,
  secret: string
): Promise<Response> {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  if (!clientId || !env.GOOGLE_CLIENT_SECRET?.trim()) {
    return jsonResponse({ error: 'Google Sign-In is not configured.' }, 503);
  }

  const url = new URL(request.url);
  const isHttps = isHttpsRequest(request);
  const state = randomBase64Url(16);
  const refCode = isSameOriginReferralNavigation(request)
    ? normalizeReferralCode(url.searchParams.get('ref'))
    : null;
  const stateToken = await signPayload(
    {
      typ: 'oauth_state',
      state,
      exp: Math.floor(Date.now() / 1000) + OAUTH_STATE_TTL_SECONDS,
      ...(refCode ? { ref: refCode } : {}),
    } satisfies OAuthStatePayload,
    'oauth_state',
    secret
  );

  const googleAuthUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  googleAuthUrl.searchParams.set('client_id', clientId);
  googleAuthUrl.searchParams.set('redirect_uri', `${url.origin}/api/auth/callback`);
  googleAuthUrl.searchParams.set('response_type', 'code');
  googleAuthUrl.searchParams.set('scope', 'openid email profile');
  googleAuthUrl.searchParams.set('state', state);
  googleAuthUrl.searchParams.set('prompt', 'select_account');

  const stateCookie = formatCookieHeader(
    getOAuthStateCookieName(isHttps),
    stateToken,
    OAUTH_STATE_TTL_SECONDS,
    isHttps
  );

  return new Response(null, {
    status: 302,
    headers: {
      Location: googleAuthUrl.toString(),
      'Set-Cookie': stateCookie,
      'Cache-Control': 'no-store',
    },
  });
}

async function handleGoogleCallback(
  request: Request,
  db: D1DatabaseLike,
  env: CloudEnv,
  secret: string
): Promise<Response> {
  const clientId = env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    return jsonResponse({ error: 'Google Sign-In is not configured.' }, 503);
  }

  const url = new URL(request.url);
  const isHttps = isHttpsRequest(request);
  const cookies = parseCookies(request.headers.get('Cookie'));
  const rawStateCookie = cookies.get(getOAuthStateCookieName(isHttps));
  const returnedState = url.searchParams.get('state');
  const clearHeaders = new Headers();
  appendClearOAuthStateCookies(clearHeaders, isHttps);

  const errorParam = url.searchParams.get('error');
  if (errorParam) {
    const verifiedOnError =
      rawStateCookie && returnedState
        ? await verifySignedPayload<OAuthStatePayload>(rawStateCookie, 'oauth_state', secret)
        : null;
    const stateMatchesOnError = Boolean(
      verifiedOnError &&
        verifiedOnError.state === returnedState &&
        verifiedOnError.exp > Math.floor(Date.now() / 1000)
    );
    const safeErr =
      stateMatchesOnError
        ? errorParam.slice(0, 48).replace(/[^a-zA-Z0-9_.-]/g, '') || 'oauth_error'
        : 'oauth_error';
    const errRedirectHeaders = new Headers({
      Location: `${url.origin}/?auth_error=${encodeURIComponent(safeErr)}`,
      'Cache-Control': 'no-store',
    });
    if (stateMatchesOnError) {
      appendClearOAuthStateCookies(errRedirectHeaders, isHttps);
    }
    return new Response(null, { status: 302, headers: errRedirectHeaders });
  }

  const code = url.searchParams.get('code');

  if (!code || !returnedState || !rawStateCookie) {
    return jsonResponse(
      { error: 'Invalid or expired Google login state.' },
      400,
      clearHeaders
    );
  }

  const verifiedState = await verifySignedPayload<OAuthStatePayload>(
    rawStateCookie,
    'oauth_state',
    secret
  );
  if (
    !verifiedState ||
    verifiedState.state !== returnedState ||
    verifiedState.exp <= Math.floor(Date.now() / 1000)
  ) {
    return jsonResponse(
      { error: 'Invalid or expired Google login state.' },
      400,
      clearHeaders
    );
  }

  let tokenRes: Response;
  try {
    tokenRes = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${url.origin}/api/auth/callback`,
        grant_type: 'authorization_code',
      }),
    });
  } catch {
    return jsonResponse(
      { error: 'Failed to contact Google login service.' },
      502,
      clearHeaders
    );
  }

  if (!tokenRes.ok) {
    return jsonResponse(
      { error: 'Failed to exchange Google login code.' },
      502,
      clearHeaders
    );
  }

  let tokenJson: { access_token?: string };
  try {
    tokenJson = (await tokenRes.json()) as { access_token?: string };
  } catch {
    return jsonResponse(
      { error: 'Invalid response from Google token service.' },
      502,
      clearHeaders
    );
  }
  if (!tokenJson.access_token) {
    return jsonResponse(
      { error: 'Google response missing access token.' },
      502,
      clearHeaders
    );
  }

  let profileRes: Response;
  try {
    profileRes = await fetchWithTimeout('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
    });
  } catch {
    return jsonResponse(
      { error: 'Failed to fetch Google user profile.' },
      502,
      clearHeaders
    );
  }

  if (!profileRes.ok) {
    return jsonResponse(
      { error: 'Failed to fetch Google user profile.' },
      502,
      clearHeaders
    );
  }

  let profile: {
    sub?: string;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  };
  try {
    profile = (await profileRes.json()) as typeof profile;
  } catch {
    return jsonResponse(
      { error: 'Invalid response from Google profile service.' },
      502,
      clearHeaders
    );
  }

  if (!profile.sub || !profile.email || profile.email_verified !== true) {
    return jsonResponse(
      { error: 'Google account email must be verified.' },
      400,
      clearHeaders
    );
  }

  const normalizedEmail = profile.email.trim().toLowerCase();
  const displayName = (profile.name || normalizedEmail.split('@')[0]).trim().slice(0, 60);

  // Match strictly by verified google_sub so unverified password signups can never pre-hijack a Google login
  let row = await db
    .prepare(
      `SELECT id, username, email, google_sub, display_name, password_hash, created_at, referral_code
       FROM users
       WHERE google_sub = ?`
    )
    .bind(profile.sub)
    .first<UserRow>();

  let isNewGoogleUser = false;
  let attributedReferralCode: string | null = null;

  if (row) {
    if (row.email !== normalizedEmail) {
      try {
        await db
          .prepare('UPDATE users SET email = ? WHERE id = ?')
          .bind(normalizedEmail, row.id)
          .run();
        row = { ...row, email: normalizedEmail };
      } catch (err) {
        if (isUniqueConstraintError(err)) {
          return jsonResponse(
            { error: 'Another account already uses that Google email.' },
            409,
            clearHeaders
          );
        }
        throw err;
      }
    }
    if (row.referral_code === null) {
      const assignedCode = await ensureUserReferralCode(db, row.id);
      row = { ...row, referral_code: assignedCode };
    }
  } else {
    const basePrefix = normalizedEmail
      .split('@')[0]
      .replace(/[^a-z0-9_.-]/g, '')
      .slice(0, 20);
    let candidateUsername =
      basePrefix.length >= 3 ? basePrefix : `user_${randomBase64Url(3).toLowerCase()}`;

    const taken = await db
      .prepare('SELECT id FROM users WHERE username = ? OR email = ?')
      .bind(candidateUsername, candidateUsername)
      .first<{ id: string }>();

    if (taken) {
      candidateUsername = `${candidateUsername.slice(0, 22)}_${randomBase64Url(3).toLowerCase()}`;
    }

    const id = getCrypto().randomUUID();
    const createdAt = new Date().toISOString();
    const referrer = await resolveReferrer(db, verifiedState.ref);
    attributedReferralCode = referrer?.code ?? null;
    let referralCode = '';
    let inserted = false;

    for (let attempt = 0; attempt < 5; attempt += 1) {
      referralCode = await generateAvailableReferralCode(db);
      try {
        await db
          .prepare(
            `INSERT INTO users (id, username, email, google_sub, display_name, password_hash, created_at, referral_code, referred_by_user_id, referred_by_code, referred_at)
             VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`
          )
          .bind(
            id,
            candidateUsername,
            normalizedEmail,
            profile.sub,
            displayName,
            createdAt,
            referralCode,
            referrer?.userId ?? null,
            referrer?.code ?? null,
            referrer ? createdAt : null
          )
          .run();
        inserted = true;
        break;
      } catch (err) {
        if (isReferralCodeUniqueError(err) && attempt < 4) {
          continue;
        }
        if (isUniqueConstraintError(err)) {
          return jsonResponse(
            { error: 'Account creation conflicted. Please try signing in again.' },
            409,
            clearHeaders
          );
        }
        throw err;
      }
    }

    if (!inserted) {
      return jsonResponse(
        { error: 'Account creation conflicted. Please try signing in again.' },
        503,
        clearHeaders
      );
    }

    isNewGoogleUser = true;
    row = {
      id,
      username: candidateUsername,
      email: normalizedEmail,
      google_sub: profile.sub,
      display_name: displayName,
      password_hash: null,
      created_at: createdAt,
      referral_code: referralCode,
    };
  }

  const avatarUpdatedAt = await syncGoogleUserAvatar(db, row.id, profile.picture);

  const redirectUrl = new URL('/', url.origin);
  const authEventCookie = await createAuthEventCookieHeader(
    row.id,
    isNewGoogleUser ? 'google_signup' : 'google_login',
    secret,
    isHttps,
    isNewGoogleUser ? attributedReferralCode : null
  );

  const headers = new Headers();
  headers.set('Location', redirectUrl.toString());
  headers.set('Cache-Control', 'no-store');
  headers.append(
    'Set-Cookie',
    await createSessionCookieHeader(toAuthUser(row, avatarUpdatedAt), secret, isHttps, db)
  );
  headers.append('Set-Cookie', authEventCookie);
  appendClearOAuthStateCookies(headers, isHttps);

  return new Response(null, { status: 302, headers });
}

async function revokeSessionFromRequest(
  request: Request,
  env: CloudEnv
): Promise<void> {
  const secret = getSigningSecret(env);
  if (!secret || !env.DB) return;
  const isHttps = isHttpsRequest(request);
  const cookies = parseCookies(request.headers.get('Cookie'));
  const rawToken = cookies.get(getSessionCookieName(isHttps));
  if (!rawToken) return;
  const payload = await verifySignedPayload<SessionPayload>(rawToken, 'session', secret);
  if (!payload?.sid) return;
  await ensureUsersTable(env.DB);
  await ensurePushSubscriptionsTable(env.DB);
  await runBatch(env.DB, [
    env.DB.prepare('DELETE FROM auth_sessions WHERE id = ?').bind(payload.sid),
    env.DB.prepare('DELETE FROM push_subscriptions WHERE session_id = ?').bind(payload.sid),
  ]);
}

async function handleGetAvatar(
  request: Request,
  db: D1DatabaseLike,
  env: CloudEnv
): Promise<Response> {
  const user = await authenticateSession(request, env);
  if (!user) {
    return jsonResponse({ error: 'Authentication required.' }, 401);
  }

  const url = new URL(request.url);
  const requestedUserId = url.searchParams.get('userId')?.trim() || user.id;
  if (requestedUserId.length > 128) {
    return jsonResponse({ error: 'Invalid user ID.' }, 400);
  }

  if (requestedUserId !== user.id) {
    await ensureRoomsTables(db);
    const sharedRoomAccess = await db
      .prepare(
        `SELECT viewer.room_id AS room_id
         FROM room_members viewer
         JOIN rooms r ON r.id = viewer.room_id
         JOIN room_members target ON target.room_id = viewer.room_id
         WHERE viewer.user_id = ?
           AND viewer.status = 'accepted'
           AND target.user_id = ?
           AND (
             target.status = 'accepted'
             OR (target.status = 'pending' AND r.creator_id = viewer.user_id)
           )
         LIMIT 1`
      )
      .bind(user.id, requestedUserId)
      .first<{ room_id: string }>();

    if (!sharedRoomAccess) {
      return jsonResponse({ error: 'You do not have access to this avatar.' }, 403);
    }
  }

  const avatar = await db
    .prepare('SELECT mime_type, data_base64, updated_at FROM user_avatars WHERE user_id = ?')
    .bind(requestedUserId)
    .first<AvatarRow>();

  if (!avatar || !ALLOWED_AVATAR_MIMES.has(avatar.mime_type)) {
    return jsonResponse({ error: 'Avatar not found.' }, 404);
  }

  const bytes = fromBase64Url(avatar.data_base64);
  if (!bytes || bytes.byteLength === 0) {
    return jsonResponse({ error: 'Avatar not found.' }, 404);
  }

  return new Response(bytes as BodyInit, {
    status: 200,
    headers: {
      'Content-Type': avatar.mime_type,
      'Cache-Control': 'no-store',
      Vary: 'Cookie',
    },
  });
}

async function dispatchAuthRequest(
  request: Request,
  env: CloudEnv
): Promise<Response> {
  if (!isSameOriginStateChange(request)) {
    return jsonResponse({ error: 'Forbidden cross-origin request.' }, 403);
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  if (path === '/api/auth/logout' && method === 'POST') {
    await revokeSessionFromRequest(request, env);
    const isHttps = isHttpsRequest(request);
    const logoutHeaders = new Headers();
    appendClearSessionCookies(logoutHeaders, isHttps);
    appendClearAuthEventCookies(logoutHeaders, isHttps);
    return jsonResponse({ ok: true }, 200, logoutHeaders);
  }

  if (path === '/api/auth/me' && method === 'GET') {
    const user = await authenticateSession(request, env, { ensureReferralCode: true });
    return jsonResponse(
      {
        authenticated: Boolean(user),
        user,
        googleEnabled: isGoogleConfigured(env),
      },
      200
    );
  }
  if (path === '/api/auth/avatar' && method === 'GET') {
    if (!env.DB || !getSigningSecret(env)) {
      return jsonResponse({ error: 'Authentication required.' }, 401);
    }
    await ensureUsersTable(env.DB);
    return handleGetAvatar(request, env.DB, env);
  }

  if (!env.DB) {
    return jsonResponse(
      { error: 'Cloudflare D1 binding "DB" is not configured.' },
      503
    );
  }

  const secret = getSigningSecret(env);
  if (!secret) {
    return jsonResponse(
      { error: 'AUTH_SECRET environment variable must be at least 32 characters.' },
      503
    );
  }

  await ensureUsersTable(env.DB);

  if (path === '/api/auth/logout-all' && method === 'POST') {
    const user = await authenticateSession(request, env);
    if (!user) {
      return jsonResponse({ error: 'Sign in required.' }, 401);
    }
    await ensureUsersTable(env.DB);
    await ensurePushSubscriptionsTable(env.DB);
    await runBatch(env.DB, [
      env.DB.prepare('DELETE FROM auth_sessions WHERE user_id = ?').bind(user.id),
      env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id = ?').bind(user.id),
    ]);
    const isHttps = isHttpsRequest(request);
    const logoutHeaders = new Headers();
    appendClearSessionCookies(logoutHeaders, isHttps);
    appendClearAuthEventCookies(logoutHeaders, isHttps);
    return jsonResponse({ ok: true }, 200, logoutHeaders);
  }
  if (path === '/api/auth/signup' && method === 'POST') {
    return handleSignup(request, env.DB, secret);
  }
  if (path === '/api/auth/login' && method === 'POST') {
    return handleLogin(request, env.DB, secret);
  }
  if (path === '/api/auth/reset-password' && method === 'POST') {
    return handleResetPassword(request, env.DB, secret);
  }
  if (path === '/api/auth/recovery-codes' && method === 'GET') {
    return handleRecoveryCodesStatus(request, env.DB, env);
  }
  if (path === '/api/auth/recovery-codes/regenerate' && method === 'POST') {
    return handleRegenerateRecoveryCodes(request, env.DB, env);
  }
  if (path === '/api/auth/delete-account' && method === 'POST') {
    return handleDeleteAccount(request, env.DB, env);
  }
  if (path === '/api/auth/google' && method === 'GET') {
    return handleGoogleStart(request, env, secret);
  }
  if (path === '/api/auth/callback' && method === 'GET') {
    return handleGoogleCallback(request, env.DB, env, secret);
  }

  return jsonResponse({ error: 'Not found' }, 404);
}

export async function handleAuthRequest(
  request: Request,
  env: CloudEnv
): Promise<Response> {
  const httpsRedirectOrBlock = enforceHttpsRequest(request);
  if (httpsRedirectOrBlock) {
    return httpsRedirectOrBlock;
  }

  const res = await dispatchAuthRequest(request, env);
  return withSecurityHeaders(res, {
    isApi: true,
    isHttps: isHttpsUrl(request.url),
  });
}
