import { isValidBackupPayload, MAX_BACKUP_BYTES } from '../../shared/backupPayload.mjs';

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<unknown>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

export interface CloudSyncEnv {
  DB?: D1DatabaseLike;
  SYNC_PASSCODE?: string;
}

export interface PagesFunctionContext {
  request: Request;
  env: CloudSyncEnv;
}

interface AttendanceStoreRow {
  payload: string;
  updated_at: string;
}

const STORE_ROW_ID = 'primary';
const CREATE_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS attendance_store (
    id TEXT PRIMARY KEY,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`;

const initializedDatabases = new WeakSet<object>();

function jsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  const encoder = new TextEncoder();
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const [hashA, hashB] = await Promise.all([
      subtle.digest('SHA-256', encoder.encode(a)),
      subtle.digest('SHA-256', encoder.encode(b)),
    ]);
    const bytesA = new Uint8Array(hashA);
    const bytesB = new Uint8Array(hashB);
    let diff = 0;
    for (let i = 0; i < bytesA.length; i += 1) {
      diff |= bytesA[i] ^ bytesB[i];
    }
    return diff === 0;
  }

  const bytesA = encoder.encode(a);
  const bytesB = encoder.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

async function ensureTable(db: D1DatabaseLike): Promise<void> {
  if (initializedDatabases.has(db)) return;
  await db.prepare(CREATE_TABLE_SQL).run();
  initializedDatabases.add(db);
}

function extractBearerToken(request: Request): string | null {
  const auth = request.headers.get('Authorization');
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

async function handleGet(db: D1DatabaseLike): Promise<Response> {
  try {
    const row = await db
      .prepare('SELECT payload, updated_at FROM attendance_store WHERE id = ?')
      .bind(STORE_ROW_ID)
      .first<AttendanceStoreRow>();

    if (!row) {
      return jsonResponse({ exists: false, storage: 'cloud' }, 200);
    }

    const parsed = JSON.parse(row.payload);
    if (!isValidBackupPayload(parsed)) {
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
        data: parsed,
      },
      200
    );
  } catch (err) {
    return jsonResponse(
      {
        error: err instanceof Error ? err.message : 'Failed to read cloud attendance data.',
      },
      500
    );
  }
}

async function handlePut(request: Request, db: D1DatabaseLike): Promise<Response> {
  const contentLengthHeader = request.headers.get('Content-Length');
  if (contentLengthHeader) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > MAX_BACKUP_BYTES) {
      return jsonResponse({ error: 'Payload too large' }, 413);
    }
  }

  let text: string;
  try {
    text = await request.text();
  } catch {
    return jsonResponse({ error: 'Failed to read request body.' }, 400);
  }

  const byteLength = new TextEncoder().encode(text).byteLength;
  if (byteLength > MAX_BACKUP_BYTES) {
    return jsonResponse({ error: 'Payload too large' }, 413);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return jsonResponse({ error: 'Invalid JSON payload.' }, 400);
  }

  if (!isValidBackupPayload(parsed)) {
    return jsonResponse({ error: 'Invalid attendance backup payload.' }, 400);
  }

  const savedAt = new Date().toISOString();
  const formatted = JSON.stringify(parsed);

  try {
    await db
      .prepare(
        `INSERT INTO attendance_store (id, payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           payload = excluded.payload,
           updated_at = excluded.updated_at`
      )
      .bind(STORE_ROW_ID, formatted, savedAt)
      .run();

    return jsonResponse({ ok: true, storage: 'cloud', saved_at: savedAt }, 200);
  } catch (err) {
    return jsonResponse(
      {
        error: err instanceof Error ? err.message : 'Failed to save cloud attendance data.',
      },
      500
    );
  }
}

/**
 * Cloudflare Pages Function handler for passcode-protected /api/data cloud sync backed by D1.
 */
export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  const { request, env } = context;

  if (!env?.DB) {
    return jsonResponse(
      { error: 'Cloudflare D1 binding "DB" is not configured.' },
      503
    );
  }

  const configuredPasscode = env.SYNC_PASSCODE?.trim();
  if (!configuredPasscode) {
    return jsonResponse(
      { error: 'SYNC_PASSCODE environment variable is not configured.' },
      503
    );
  }

  const token = extractBearerToken(request);
  if (!token || !(await constantTimeEqual(token, configuredPasscode))) {
    return jsonResponse(
      { error: 'Passcode required to unlock cloud sync.', authRequired: true },
      401
    );
  }

  try {
    await ensureTable(env.DB);
  } catch (err) {
    return jsonResponse(
      {
        error: err instanceof Error ? err.message : 'Failed to initialize D1 storage table.',
      },
      500
    );
  }

  const method = request.method.toUpperCase();
  if (method === 'GET') {
    return handleGet(env.DB);
  }
  if (method === 'PUT') {
    return handlePut(request, env.DB);
  }

  return jsonResponse({ error: 'Method not allowed' }, 405, { Allow: 'GET, PUT' });
}
