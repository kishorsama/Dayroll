import { webcrypto } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createSessionCookieHeader,
  ensureUsersTable,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from './auth';
import { onRequest } from './data';

beforeAll(() => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', {
      value: webcrypto,
      configurable: true,
    });
  }
});

const TEST_SECRET = 'test-signing-secret-with-at-least-32-bytes';

function createMockDataD1(): D1DatabaseLike & {
  seedUser: (user: { id: string; username: string; displayName: string }) => void;
} {
  let tableReady = false;
  let authReady = false;
  const rows = new Map<
    string,
    { user_id: string; payload: string; updated_at: string }
  >();
  const users = new Map<
    string,
    { id: string; username: string; email: string | null; display_name: string; password_hash: string | null }
  >();
  const sessions = new Map<
    string,
    { id: string; user_id: string; expires_at: number; created_at: string }
  >();

  const makeStmt = (
    query: string,
    bound: unknown[] = []
  ): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return makeStmt(query, values);
    },
    async first<T>() {
      if (query.includes('FROM auth_sessions')) {
        if (!authReady) throw new Error('no such table: auth_sessions');
        const [sid, uid] = bound as [string, string];
        const s = sessions.get(sid);
        if (!s || s.user_id !== uid) return null;
        const u = users.get(uid);
        if (!u) return null;
        return {
          id: u.id,
          username: u.username,
          email: u.email,
          display_name: u.display_name,
          password_hash: u.password_hash,
          avatar_updated_at: null,
          expires_at: s.expires_at,
        } as unknown as T;
      }
      if (!tableReady) throw new Error('no such table: user_attendance');
      const userId = String(bound[0] ?? '');
      const row = rows.get(userId);
      return (row
        ? { payload: row.payload, updated_at: row.updated_at }
        : null) as T | null;
    },
    async run() {
      if (query.includes('CREATE TABLE IF NOT EXISTS users')) {
        authReady = true;
        return { success: true };
      }
      if (
        query.includes('CREATE TABLE IF NOT EXISTS recovery_codes') ||
        query.includes('CREATE TABLE IF NOT EXISTS auth_sessions') ||
        query.includes('CREATE TABLE IF NOT EXISTS auth_rate_limits') ||
        query.includes('CREATE TABLE IF NOT EXISTS user_avatars') ||
        query.includes('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code') ||
        query.includes('CREATE INDEX IF NOT EXISTS idx_users_referred_by') ||
        query.includes('PRAGMA table_info(users)')
      ) {
        return { success: true };
      }
      if (query.includes('DELETE FROM auth_sessions WHERE user_id = ? AND expires_at <=')) {
        const [uid, cutoff] = bound as [string, number];
        for (const [sid, s] of sessions.entries()) {
          if (s.user_id === uid && s.expires_at <= cutoff) sessions.delete(sid);
        }
        return { success: true };
      }
      if (query.includes('INSERT INTO auth_sessions')) {
        const [id, userId, expiresAt, createdAt] = bound as [string, string, number, string];
        sessions.set(id, { id, user_id: userId, expires_at: expiresAt, created_at: createdAt });
        return { success: true };
      }
      if (query.includes('CREATE TABLE IF NOT EXISTS user_attendance')) {
        tableReady = true;
        return { success: true };
      }
      if (!tableReady) throw new Error('no such table: user_attendance');
      if (query.includes('INSERT INTO user_attendance')) {
        const [userId, payload, updatedAt] = bound as [string, string, string];
        if (query.includes('DO NOTHING')) {
          if (rows.has(userId)) {
            return { success: true, meta: { changes: 0 } };
          }
          rows.set(userId, { user_id: userId, payload, updated_at: updatedAt });
          return { success: true, meta: { changes: 1 } };
        }
        rows.set(userId, { user_id: userId, payload, updated_at: updatedAt });
        return { success: true, meta: { changes: 1 } };
      }
      const normQuery = query.replace(/\s+/g, ' ').trim();
      if (normQuery.includes('UPDATE user_attendance SET payload = ?, updated_at = ?')) {
        const [payload, updatedAt, userId, expectedUpdatedAt] = bound as [
          string,
          string,
          string,
          string,
        ];
        const existing = rows.get(userId);
        if (!existing || existing.updated_at !== expectedUpdatedAt) {
          return { success: true, meta: { changes: 0 } };
        }
        rows.set(userId, { user_id: userId, payload, updated_at: updatedAt });
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true };
    },
  });

  return {
    prepare: (query: string) => makeStmt(query),
    seedUser(u) {
      users.set(u.id, {
        id: u.id,
        username: u.username,
        email: null,
        display_name: u.displayName,
        password_hash: 'hash',
      });
    },
  };
}

const makePayload = (subjectName: string) => ({
  version: 1,
  exported_at: '2026-12-16T12:00:00.000Z',
  subjects: [
    {
      id: `sub-${subjectName}`,
      name: subjectName,
      color: '#4285f4',
      disabled_mode: 'none',
      disabled_from: null,
      created_at: 1,
    },
  ],
  statuses: [
    {
      id: 'st-1',
      label: 'P',
      category: 'ATTENDED',
      color: '#0b8043',
      created_at: 1,
    },
  ],
  slotTypes: [],
  sessions: [],
});

describe('Cloudflare D1 multi-user /api/data handler', () => {
  it('returns 503 when DB binding or valid AUTH_SECRET is missing', async () => {
    const noDb = await onRequest({
      request: new Request('https://example.workers.dev/api/data'),
      env: { AUTH_SECRET: TEST_SECRET },
    });
    expect(noDb.status).toBe(503);

    const shortSecret = await onRequest({
      request: new Request('https://example.workers.dev/api/data'),
      env: { DB: createMockDataD1(), AUTH_SECRET: 'too-short' },
    });
    expect(shortSecret.status).toBe(503);
  });

  it('rejects unauthenticated requests with 401 and googleEnabled hint', async () => {
    const db = createMockDataD1();
    const env = {
      DB: db,
      AUTH_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'gid',
      GOOGLE_CLIENT_SECRET: 'gsec',
    };

    const res = await onRequest({
      request: new Request('https://example.workers.dev/api/data'),
      env,
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      authRequired: true,
      googleEnabled: true,
    });
  });

  it('isolates data strictly per authenticated user and checks same-origin CSRF directly', async () => {
    const db = createMockDataD1();
    await ensureUsersTable(db);
    db.seedUser({ id: 'user-a', username: 'alice', displayName: 'Alice' });
    db.seedUser({ id: 'user-b', username: 'bob', displayName: 'Bob' });
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    const cookieA = (
      await createSessionCookieHeader(
        { id: 'user-a', username: 'alice', email: null, displayName: 'Alice' },
        TEST_SECRET,
        true,
        db
      )
    ).split(';')[0];

    const cookieB = (
      await createSessionCookieHeader(
        { id: 'user-b', username: 'bob', email: null, displayName: 'Bob' },
        TEST_SECRET,
        true,
        db
      )
    ).split(';')[0];

    // Cross-origin PUT blocked directly inside handler too (Pages Function defense-in-depth)
    const crossOriginPut = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookieA,
          Origin: 'https://evil.example',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(makePayload('DBMS')),
      }),
      env,
    });
    expect(crossOriginPut.status).toBe(403);

    // User A saves DBMS
    const putA = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookieA,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(makePayload('DBMS')),
      }),
      env,
    });
    expect(putA.status).toBe(200);

    // User B starts with empty cloud data (never sees User A's DBMS)
    const getBInitial = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        headers: { Cookie: cookieB },
      }),
      env,
    });
    expect(getBInitial.status).toBe(200);
    expect(await getBInitial.json()).toMatchObject({
      exists: false,
      storage: 'cloud',
      user: { id: 'user-b', username: 'bob' },
    });

    // User B saves Networks
    const putB = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookieB,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(makePayload('Networks')),
      }),
      env,
    });
    expect(putB.status).toBe(200);

    // Both read back only their own data
    const getA = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        headers: { Cookie: cookieA },
      }),
      env,
    });
    const jsonA = (await getA.json()) as {
      exists: boolean;
      data: { subjects: Array<{ name: string }> };
    };
    expect(jsonA.exists).toBe(true);
    expect(jsonA.data.subjects[0].name).toBe('DBMS');

    const getB = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        headers: { Cookie: cookieB },
      }),
      env,
    });
    const jsonB = (await getB.json()) as {
      exists: boolean;
      data: { subjects: Array<{ name: string }> };
    };
    expect(jsonB.exists).toBe(true);
    expect(jsonB.data.subjects[0].name).toBe('Networks');
  });

  it('rejects non-JSON Content-Type, malformed JSON, invalid element schemas, >2MB payloads, and unsupported methods', async () => {
    const db = createMockDataD1();
    await ensureUsersTable(db);
    db.seedUser({ id: 'user-a', username: 'alice', displayName: 'Alice' });
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };
    const cookie = (
      await createSessionCookieHeader(
        { id: 'user-a', username: 'alice', email: null, displayName: 'Alice' },
        TEST_SECRET,
        true,
        db
      )
    ).split(';')[0];

    const badCt = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'text/plain',
        },
        body: JSON.stringify(makePayload('OS')),
      }),
      env,
    });
    expect(badCt.status).toBe(415);

    const badJson = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
        },
        body: '{bad',
      }),
      env,
    });
    expect(badJson.status).toBe(400);

    const badSchema = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ version: 2 }),
      }),
      env,
    });
    expect(badSchema.status).toBe(400);

    const badElement = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          version: 1,
          subjects: [{ id: 's1', name: 'OS', color: 'javascript:alert(1)', disabled_mode: 'none', created_at: 1 }],
          statuses: [],
          slotTypes: [],
          sessions: [],
        }),
      }),
      env,
    });
    expect(badElement.status).toBe(400);

    const tooLarge = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
          'Content-Length': String(3 * 1024 * 1024),
        },
        body: JSON.stringify(makePayload('OS')),
      }),
      env,
    });
    expect(tooLarge.status).toBe(413);

    const badMethod = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'POST',
        headers: { Cookie: cookie, Origin: 'https://example.workers.dev' },
      }),
      env,
    });
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get('allow')).toBe('GET, PUT');
  });

  it('preserves valid session room_source attribution across /api/data round-trip and rejects malformed room_source', async () => {
    const db = createMockDataD1();
    await ensureUsersTable(db);
    db.seedUser({ id: 'u-attr', username: 'alice', displayName: 'Alice' });
    const cookie = (
      await createSessionCookieHeader(
        { id: 'u-attr', username: 'alice', email: null, displayName: 'Alice' },
        TEST_SECRET,
        true,
        db
      )
    ).split(';')[0];
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    const base = makePayload('DBMS');
    const validPayload = {
      ...base,
      sessions: [
        {
          id: 's-room-1',
          date: '2026-12-18',
          start_time: '10:30',
          end_time: '11:30',
          subject_id: 'sub-DBMS',
          status_id: 'st-1',
          points: 1,
          room_source: {
            userId: 'u-bob',
            username: 'bob',
            displayName: 'Bob',
            roomName: 'Sem 6',
          },
          created_at: 100,
          updated_at: 100,
        },
      ],
    };

    const putRes = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(validPayload),
      }),
      env,
    });
    expect(putRes.status).toBe(200);

    const getRes = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        headers: { Cookie: cookie },
      }),
      env,
    });
    expect(getRes.status).toBe(200);
    const loaded = (await getRes.json()) as {
      data: { sessions: Array<{ id: string; room_source?: unknown }> };
    };
    expect(loaded.data.sessions[0].room_source).toEqual({
      userId: 'u-bob',
      username: 'bob',
      displayName: 'Bob',
      roomName: 'Sem 6',
    });

    const badAttrPut = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ...base,
          sessions: [
            {
              ...validPayload.sessions[0],
              room_source: { userId: '' },
            },
          ],
        }),
      }),
      env,
    });
    expect(badAttrPut.status).toBe(400);
  });

  it('enforces optimistic concurrency via ETag / If-Match / If-None-Match and supports unconditional overwrite', async () => {
    const db = createMockDataD1();
    await ensureUsersTable(db);
    db.seedUser({ id: 'u-occ', username: 'alice', displayName: 'Alice' });
    const cookie = (
      await createSessionCookieHeader(
        { id: 'u-occ', username: 'alice', email: null, displayName: 'Alice' },
        TEST_SECRET,
        true,
        db
      )
    ).split(';')[0];
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    // Initial write succeeds when row does not exist yet (If-None-Match: *)
    const firstPut = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
          'If-None-Match': '*',
        },
        body: JSON.stringify(makePayload('Initial')),
      }),
      env,
    });
    expect(firstPut.status).toBe(200);
    const firstEtag = firstPut.headers.get('etag');
    expect(firstEtag).toBeTruthy();

    // Another device also using If-None-Match: * gets 409 Conflict instead of clobbering
    const racingFirstPut = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
          'If-None-Match': '*',
        },
        body: JSON.stringify(makePayload('Raced')),
      }),
      env,
    });
    expect(racingFirstPut.status).toBe(409);

    // GET exposes matching ETag
    const getRes = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        headers: { Cookie: cookie },
      }),
      env,
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('etag')).toBe(firstEtag);

    // Matching If-Match updates successfully and advances ETag
    const secondPut = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
          'If-Match': firstEtag!,
        },
        body: JSON.stringify(makePayload('Updated')),
      }),
      env,
    });
    expect(secondPut.status).toBe(200);
    const secondEtag = secondPut.headers.get('etag');
    expect(secondEtag).not.toBe(firstEtag);

    // Stale If-Match gets 409 Conflict and preserves 'Updated'
    const stalePut = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: {
          Cookie: cookie,
          Origin: 'https://example.workers.dev',
          'Content-Type': 'application/json',
          'If-Match': firstEtag!,
        },
        body: JSON.stringify(makePayload('Stale')),
      }),
      env,
    });
    expect(stalePut.status).toBe(409);
    const staleJson = (await stalePut.json()) as {
      conflict: boolean;
      current_updated_at: string;
    };
    expect(staleJson.conflict).toBe(true);
    expect(`"${staleJson.current_updated_at}"`).toBe(secondEtag);

    const checkRes = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        headers: { Cookie: cookie },
      }),
      env,
    });
    const checkJson = (await checkRes.json()) as { data: { subjects: Array<{ name: string }> } };
    expect(checkJson.data.subjects[0].name).toBe('Updated');
  });
});
