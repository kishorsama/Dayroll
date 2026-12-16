import { webcrypto } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  onRequest,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from './data';

beforeAll(() => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', {
      value: webcrypto,
      configurable: true,
    });
  }
});

interface StoredRow {
  id: string;
  payload: string;
  updated_at: string;
}

function createMockD1(): D1DatabaseLike {
  let tableExists = false;
  const rows = new Map<string, StoredRow>();

  const makeStatement = (
    query: string,
    bound: unknown[] = []
  ): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return makeStatement(query, values);
    },
    async first<T>() {
      if (!tableExists) {
        throw new Error('no such table: attendance_store');
      }
      if (query.includes('SELECT payload, updated_at FROM attendance_store')) {
        const id = String(bound[0] ?? '');
        const row = rows.get(id);
        return (row ? { payload: row.payload, updated_at: row.updated_at } : null) as T | null;
      }
      return null;
    },
    async run() {
      if (query.includes('CREATE TABLE IF NOT EXISTS attendance_store')) {
        tableExists = true;
        return { success: true };
      }
      if (!tableExists) {
        throw new Error('no such table: attendance_store');
      }
      if (query.includes('INSERT INTO attendance_store')) {
        const [id, payload, updated_at] = bound as [string, string, string];
        rows.set(id, { id, payload, updated_at });
        return { success: true };
      }
      return { success: true };
    },
  });

  return {
    prepare(query: string) {
      return makeStatement(query);
    },
  };
}

const VALID_PAYLOAD = {
  version: 1,
  exported_at: '2026-12-16T12:00:00.000Z',
  subjects: [
    {
      id: 'sub-1',
      name: 'DBMS',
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
  sessions: [
    {
      id: 'sess-1',
      date: '2026-12-16',
      start_time: '09:00',
      end_time: '10:00',
      subject_id: 'sub-1',
      status_id: 'st-1',
      points: 1,
      created_at: 1,
      updated_at: 1,
    },
  ],
};

describe('Cloudflare Pages D1 /api/data handler', () => {
  it('returns 503 when DB binding or SYNC_PASSCODE is missing', async () => {
    const noDb = await onRequest({
      request: new Request('https://example.pages.dev/api/data'),
      env: { SYNC_PASSCODE: 'secret123' },
    });
    expect(noDb.status).toBe(503);

    const noPasscode = await onRequest({
      request: new Request('https://example.pages.dev/api/data'),
      env: { DB: createMockD1(), SYNC_PASSCODE: '   ' },
    });
    expect(noPasscode.status).toBe(503);
  });

  it('rejects unauthenticated or wrong-passcode requests with 401', async () => {
    const db = createMockD1();
    const env = { DB: db, SYNC_PASSCODE: 'my-secret-passcode' };

    const missingAuth = await onRequest({
      request: new Request('https://example.pages.dev/api/data'),
      env,
    });
    expect(missingAuth.status).toBe(401);
    expect(await missingAuth.json()).toMatchObject({ authRequired: true });

    const wrongAuth = await onRequest({
      request: new Request('https://example.pages.dev/api/data', {
        headers: { Authorization: 'Bearer wrong-passcode' },
      }),
      env,
    });
    expect(wrongAuth.status).toBe(401);
  });

  it('returns exists: false initially, then saves via PUT and reads back via GET', async () => {
    const db = createMockD1();
    const env = { DB: db, SYNC_PASSCODE: 'my-secret-passcode' };
    const authHeaders = { Authorization: 'Bearer my-secret-passcode' };

    const initial = await onRequest({
      request: new Request('https://example.pages.dev/api/data', { headers: authHeaders }),
      env,
    });
    expect(initial.status).toBe(200);
    expect(initial.headers.get('cache-control')).toBe('no-store');
    expect(await initial.json()).toEqual({ exists: false, storage: 'cloud' });

    const putRes = await onRequest({
      request: new Request('https://example.pages.dev/api/data', {
        method: 'PUT',
        headers: { ...authHeaders, 'Content-Type': 'application/json' },
        body: JSON.stringify(VALID_PAYLOAD),
      }),
      env,
    });
    expect(putRes.status).toBe(200);
    const putJson = (await putRes.json()) as {
      ok: boolean;
      storage: string;
      saved_at: string;
    };
    expect(putJson.ok).toBe(true);
    expect(putJson.storage).toBe('cloud');
    expect(typeof putJson.saved_at).toBe('string');

    const afterGet = await onRequest({
      request: new Request('https://example.pages.dev/api/data', { headers: authHeaders }),
      env,
    });
    expect(afterGet.status).toBe(200);
    const afterJson = (await afterGet.json()) as {
      exists: boolean;
      storage: string;
      updated_at: string;
      data: typeof VALID_PAYLOAD;
    };
    expect(afterJson.exists).toBe(true);
    expect(afterJson.storage).toBe('cloud');
    expect(afterJson.updated_at).toBe(putJson.saved_at);
    expect(afterJson.data.sessions).toHaveLength(1);
    expect(afterJson.data.subjects[0].name).toBe('DBMS');
  });

  it('rejects malformed JSON, invalid payload schema, oversized requests, and unsupported methods', async () => {
    const db = createMockD1();
    const env = { DB: db, SYNC_PASSCODE: 'my-secret-passcode' };
    const authHeaders = { Authorization: 'Bearer my-secret-passcode' };

    const badJson = await onRequest({
      request: new Request('https://example.pages.dev/api/data', {
        method: 'PUT',
        headers: authHeaders,
        body: '{not-json',
      }),
      env,
    });
    expect(badJson.status).toBe(400);

    const badSchema = await onRequest({
      request: new Request('https://example.pages.dev/api/data', {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ version: 2 }),
      }),
      env,
    });
    expect(badSchema.status).toBe(400);

    const tooLargeHeader = await onRequest({
      request: new Request('https://example.pages.dev/api/data', {
        method: 'PUT',
        headers: { ...authHeaders, 'Content-Length': String(11 * 1024 * 1024) },
        body: JSON.stringify(VALID_PAYLOAD),
      }),
      env,
    });
    expect(tooLargeHeader.status).toBe(413);

    const badMethod = await onRequest({
      request: new Request('https://example.pages.dev/api/data', {
        method: 'POST',
        headers: authHeaders,
      }),
      env,
    });
    expect(badMethod.status).toBe(405);
    expect(badMethod.headers.get('allow')).toBe('GET, PUT');
  });
});
