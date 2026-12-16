import { webcrypto } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createSessionCookieHeader,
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

function createMockDataD1(): D1DatabaseLike {
  let tableReady = false;
  const rows = new Map<
    string,
    { user_id: string; payload: string; updated_at: string }
  >();

  const makeStmt = (
    query: string,
    bound: unknown[] = []
  ): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return makeStmt(query, values);
    },
    async first<T>() {
      if (!tableReady) throw new Error('no such table: user_attendance');
      const userId = String(bound[0] ?? '');
      const row = rows.get(userId);
      return (row
        ? { payload: row.payload, updated_at: row.updated_at }
        : null) as T | null;
    },
    async run() {
      if (query.includes('CREATE TABLE IF NOT EXISTS user_attendance')) {
        tableReady = true;
        return { success: true };
      }
      if (!tableReady) throw new Error('no such table: user_attendance');
      if (query.includes('INSERT INTO user_attendance')) {
        const [userId, payload, updatedAt] = bound as [string, string, string];
        rows.set(userId, { user_id: userId, payload, updated_at: updatedAt });
      }
      return { success: true };
    },
  });

  return {
    prepare: (query: string) => makeStmt(query),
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
  it('returns 503 when DB binding or AUTH_SECRET is missing', async () => {
    const noDb = await onRequest({
      request: new Request('https://example.workers.dev/api/data'),
      env: { AUTH_SECRET: 'secret123' },
    });
    expect(noDb.status).toBe(503);

    const noSecret = await onRequest({
      request: new Request('https://example.workers.dev/api/data'),
      env: { DB: createMockDataD1(), AUTH_SECRET: '   ' },
    });
    expect(noSecret.status).toBe(503);
  });

  it('rejects unauthenticated requests with 401 and googleEnabled hint', async () => {
    const db = createMockDataD1();
    const env = {
      DB: db,
      AUTH_SECRET: 'secret123',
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

  it('isolates data strictly per authenticated user', async () => {
    const db = createMockDataD1();
    const secret = 'secret123';
    const env = { DB: db, AUTH_SECRET: secret };

    const cookieA = (
      await createSessionCookieHeader(
        { id: 'user-a', username: 'alice', email: null, displayName: 'Alice' },
        secret,
        true
      )
    ).split(';')[0];

    const cookieB = (
      await createSessionCookieHeader(
        { id: 'user-b', username: 'bob', email: null, displayName: 'Bob' },
        secret,
        true
      )
    ).split(';')[0];

    // User A saves DBMS
    const putA = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: { Cookie: cookieA, 'Content-Type': 'application/json' },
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
        headers: { Cookie: cookieB, 'Content-Type': 'application/json' },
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

  it('rejects malformed JSON, invalid schemas, >2MB payloads, and unsupported methods', async () => {
    const db = createMockDataD1();
    const secret = 'secret123';
    const env = { DB: db, AUTH_SECRET: secret };
    const cookie = (
      await createSessionCookieHeader(
        { id: 'user-a', username: 'alice', email: null, displayName: 'Alice' },
        secret,
        true
      )
    ).split(';')[0];

    const badJson = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: { Cookie: cookie },
        body: '{bad',
      }),
      env,
    });
    expect(badJson.status).toBe(400);

    const badSchema = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: { Cookie: cookie },
        body: JSON.stringify({ version: 2 }),
      }),
      env,
    });
    expect(badSchema.status).toBe(400);

    const tooLarge = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'PUT',
        headers: { Cookie: cookie, 'Content-Length': String(3 * 1024 * 1024) },
        body: JSON.stringify(makePayload('OS')),
      }),
      env,
    });
    expect(tooLarge.status).toBe(413);

    const badMethod = await onRequest({
      request: new Request('https://example.workers.dev/api/data', {
        method: 'POST',
        headers: { Cookie: cookie },
      }),
      env,
    });
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get('allow')).toBe('GET, PUT');
  });
});
