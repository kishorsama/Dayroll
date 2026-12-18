import { webcrypto } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createSessionCookieHeader,
  ensureUsersTable,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from './auth';
import { handleSharesRequest } from './shares';
import { cleanupUserSharesOnAccountDelete } from './sharesSchema';

beforeAll(() => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', {
      value: webcrypto,
      configurable: true,
    });
  }
});

const TEST_SECRET = 'test-signing-secret-with-at-least-32-bytes';
const ORIGIN = 'https://example.workers.dev';

interface MockShareRow {
  user_id: string;
  code: string;
  title: string | null;
  description: string | null;
  payload: string;
  created_at: string;
  expires_at: number;
}

function createMockSharesD1(): D1DatabaseLike & {
  seedUser: (id: string, username: string, displayName: string, hasAvatar?: boolean) => void;
  setShareExpiresAt: (userId: string, expiresAtSec: number) => void;
  getShareCount: () => number;
} {
  const users = new Map<
    string,
    { id: string; username: string; display_name: string; email: string | null; password_hash: string | null }
  >();
  const avatars = new Map<string, string>();
  const authSessions = new Map<
    string,
    { id: string; user_id: string; expires_at: number; created_at: string }
  >();
  const rateLimits = new Map<
    string,
    { key: string; attempts: number; window_start: number; blocked_until: number }
  >();
  const shares = new Map<string, MockShareRow>();

  const makeStmt = (query: string, bound: unknown[] = []): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return makeStmt(query, values);
    },
    async first<T>() {
      if (query.includes('FROM auth_sessions')) {
        const [sid, uid] = bound as [string, string];
        const s = authSessions.get(sid);
        if (!s || s.user_id !== uid) return null;
        const u = users.get(uid);
        if (!u) return null;
        return {
          id: u.id,
          username: u.username,
          email: u.email,
          display_name: u.display_name,
          password_hash: u.password_hash,
          avatar_updated_at: avatars.get(uid) ?? null,
          expires_at: s.expires_at,
        } as unknown as T;
      }
      if (query.includes('FROM auth_rate_limits')) {
        return (rateLimits.get(String(bound[0])) ?? null) as unknown as T | null;
      }
      if (query.includes('FROM setup_shares s') && query.includes('WHERE s.code = ?')) {
        const code = String(bound[0]);
        for (const s of shares.values()) {
          if (s.code === code) {
            const u = users.get(s.user_id);
            if (!u) return null;
            return {
              ...s,
              username: u.username,
              display_name: u.display_name,
              avatar_updated_at: avatars.get(u.id) ?? null,
            } as unknown as T;
          }
        }
        return null;
      }
      if (query.includes('FROM setup_shares') && query.includes('WHERE user_id = ?')) {
        return (shares.get(String(bound[0])) ?? null) as unknown as T | null;
      }
      return null;
    },
    async run() {
      if (
        query.includes('CREATE TABLE') ||
        query.includes('CREATE INDEX')
      ) {
        return { success: true };
      }
      if (query.includes('DELETE FROM auth_sessions WHERE user_id = ? AND expires_at <=')) {
        const [uid, cutoff] = bound as [string, number];
        for (const [sid, s] of authSessions.entries()) {
          if (s.user_id === uid && s.expires_at <= cutoff) authSessions.delete(sid);
        }
        return { success: true };
      }
      if (query.includes('INSERT INTO auth_sessions')) {
        const [id, user_id, expires_at, created_at] = bound as [string, string, number, string];
        authSessions.set(id, { id, user_id, expires_at, created_at });
        return { success: true };
      }
      if (query.includes('INSERT INTO auth_rate_limits')) {
        const [key, nowSec, immediateBlock, , windowSeconds, , , , , , , maxAttempts, blockUntil] =
          bound as [string, number, number, unknown, number, unknown, unknown, unknown, unknown, unknown, unknown, number, number];
        const existing = rateLimits.get(key);
        if (existing) {
          if (nowSec - existing.window_start >= windowSeconds) {
            existing.attempts = 1;
            existing.window_start = nowSec;
            existing.blocked_until = immediateBlock;
          } else {
            existing.attempts += 1;
            if (existing.attempts >= maxAttempts) {
              existing.blocked_until = Math.max(existing.blocked_until, blockUntil);
            }
          }
        } else {
          rateLimits.set(key, {
            key,
            attempts: 1,
            window_start: nowSec,
            blocked_until: immediateBlock,
          });
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM setup_shares WHERE expires_at <= ?')) {
        const cutoff = Number(bound[0]);
        for (const [uid, row] of shares.entries()) {
          if (row.expires_at <= cutoff) shares.delete(uid);
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM setup_shares WHERE user_id = ? AND expires_at <= ?')) {
        const [uid, cutoff] = bound as [string, number];
        const cur = shares.get(uid);
        if (cur && cur.expires_at <= cutoff) shares.delete(uid);
        return { success: true };
      }
      if (query.includes('DELETE FROM setup_shares WHERE code = ? AND expires_at <= ?')) {
        const [code, cutoff] = bound as [string, number];
        for (const [uid, row] of shares.entries()) {
          if (row.code === code && row.expires_at <= cutoff) shares.delete(uid);
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM setup_shares WHERE user_id = ?')) {
        shares.delete(String(bound[0]));
        return { success: true };
      }
      if (query.includes('INSERT INTO setup_shares')) {
        const [user_id, code, title, description, payload, created_at, expires_at] =
          bound as [string, string, string | null, string | null, string, string, number];
        for (const [uid, row] of shares.entries()) {
          if (row.code === code && uid !== user_id) {
            throw new Error('UNIQUE constraint failed: setup_shares.code');
          }
        }
        shares.set(user_id, {
          user_id,
          code,
          title,
          description,
          payload,
          created_at,
          expires_at,
        });
        return { success: true };
      }
      return { success: true };
    },
  });

  return {
    prepare: (sql: string) => makeStmt(sql),
    seedUser(id, username, displayName, hasAvatar = false) {
      users.set(id, {
        id,
        username,
        display_name: displayName,
        email: null,
        password_hash: 'hash',
      });
      if (hasAvatar) {
        avatars.set(id, '2026-12-18T00:00:00.000Z');
      }
    },
    setShareExpiresAt(userId, expiresAtSec) {
      const cur = shares.get(userId);
      if (cur) cur.expires_at = expiresAtSec;
    },
    getShareCount() {
      return shares.size;
    },
  };
}

async function createAuthCookie(
  db: D1DatabaseLike,
  userId: string,
  username: string,
  displayName = username
): Promise<string> {
  await ensureUsersTable(db);
  const header = await createSessionCookieHeader(
    { id: userId, username, email: null, displayName },
    TEST_SECRET,
    true,
    db
  );
  return header.split(';')[0];
}

describe('/api/shares API', () => {
  it('requires auth for /mine and supports create, single-link replacement, public preview, expiry cleanup, and revoke', async () => {
    const db = createMockSharesD1();
    db.seedUser('u1', 'alice', 'Alice', true);
    db.seedUser('u2', 'bob', 'Bob', false);

    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    // Unauthenticated /mine fails with 401
    const unauthMine = await handleSharesRequest(
      new Request(`${ORIGIN}/api/shares/mine`),
      env
    );
    expect(unauthMine.status).toBe(401);

    const aliceCookie = await createAuthCookie(db, 'u1', 'alice');
    const bobCookie = await createAuthCookie(db, 'u2', 'bob');

    // Rejects invalid TTL
    const badTtl = await handleSharesRequest(
      new Request(`${ORIGIN}/api/shares/mine`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Origin: ORIGIN,
          Cookie: aliceCookie,
        },
        body: JSON.stringify({
          ttlHours: 999,
          payload: {
            version: 1,
            subjects: [{ id: 's1', name: 'DBMS', color: '#1a73e8' }],
          },
        }),
      }),
      env
    );
    expect(badTtl.status).toBe(400);

    // Creates first share link
    const put1 = await handleSharesRequest(
      new Request(`${ORIGIN}/api/shares/mine`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Origin: ORIGIN,
          Cookie: aliceCookie,
        },
        body: JSON.stringify({
          ttlHours: 24,
          payload: {
            version: 1,
            title: 'Sem 8 Pack',
            subjects: [{ id: 's1', name: 'DBMS', color: '#1a73e8' }],
          },
        }),
      }),
      env
    );
    expect(put1.status).toBe(200);
    const json1 = (await put1.json()) as { active: { code: string } };
    const code1 = json1.active.code;
    expect(db.getShareCount()).toBe(1);

    // Replacing creates a new code and invalidates the old code (1 active link per user)
    const put2 = await handleSharesRequest(
      new Request(`${ORIGIN}/api/shares/mine`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Origin: ORIGIN,
          Cookie: aliceCookie,
        },
        body: JSON.stringify({
          ttlHours: 168,
          payload: {
            version: 1,
            title: 'Updated Sem 8',
            settings: { target_percentage: 80 },
          },
        }),
      }),
      env
    );
    expect(put2.status).toBe(200);
    const json2 = (await put2.json()) as { active: { code: string; title: string } };
    expect(json2.active.code).not.toBe(code1);
    expect(db.getShareCount()).toBe(1);

    const oldLookup = await handleSharesRequest(
      new Request(`${ORIGIN}/api/shares/${code1}`),
      env
    );
    expect(oldLookup.status).toBe(404);

    // Public lookup works without auth and hides sender's avatarUrl from other users
    const anonLookup = await handleSharesRequest(
      new Request(`${ORIGIN}/api/shares/${json2.active.code}`),
      env
    );
    expect(anonLookup.status).toBe(200);
    const anonBody = (await anonLookup.json()) as {
      share: { title: string };
      sender: { avatarUrl: string | null };
      viewer: { authenticated: boolean; isSelf: boolean };
    };
    expect(anonBody.share.title).toBe('Updated Sem 8');
    expect(anonBody.sender.avatarUrl).toBeNull();
    expect(anonBody.viewer.authenticated).toBe(false);
    expect(anonBody.viewer.isSelf).toBe(false);

    const bobLookup = await handleSharesRequest(
      new Request(`${ORIGIN}/api/shares/${json2.active.code}`, {
        headers: { Cookie: bobCookie },
      }),
      env
    );
    const bobBody = (await bobLookup.json()) as {
      sender: { avatarUrl: string | null };
      viewer: { authenticated: boolean; isSelf: boolean };
    };
    expect(bobBody.sender.avatarUrl).toBeNull();
    expect(bobBody.viewer.authenticated).toBe(true);
    expect(bobBody.viewer.isSelf).toBe(false);

    // Self preview exposes sender's own avatarUrl
    const selfLookup = await handleSharesRequest(
      new Request(`${ORIGIN}/api/shares/${json2.active.code}`, {
        headers: { Cookie: aliceCookie },
      }),
      env
    );
    const selfBody = (await selfLookup.json()) as {
      sender: { avatarUrl: string | null };
      viewer: { isSelf: boolean };
    };
    expect(selfBody.viewer.isSelf).toBe(true);
    expect(selfBody.sender.avatarUrl).toContain('/api/auth/avatar');

    // Expired share is purged on read
    db.setShareExpiresAt('u1', Math.floor(Date.now() / 1000) - 60);
    const expiredLookup = await handleSharesRequest(
      new Request(`${ORIGIN}/api/shares/${json2.active.code}`),
      env
    );
    expect(expiredLookup.status).toBe(404);
    expect(db.getShareCount()).toBe(0);

    // Recreate and verify cleanup on account deletion
    await handleSharesRequest(
      new Request(`${ORIGIN}/api/shares/mine`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Origin: ORIGIN,
          Cookie: aliceCookie,
        },
        body: JSON.stringify({
          ttlHours: 720,
          payload: { version: 1, settings: { week_starts_on: 1 } },
        }),
      }),
      env
    );
    expect(db.getShareCount()).toBe(1);
    await cleanupUserSharesOnAccountDelete(db, 'u1');
    expect(db.getShareCount()).toBe(0);
  });

  it('rejects prototype-polluting keys in timetable.seriesMeta', async () => {
    const db = createMockSharesD1();
    await ensureUsersTable(db);
    db.seedUser('u1', 'alice', 'Alice');
    const aliceCookie = await createSessionCookieHeader(
      { id: 'u1', username: 'alice', displayName: 'Alice', hasPassword: true },
      TEST_SECRET,
      true,
      db
    );
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    for (const badKey of ['__proto__', 'constructor', 'prototype']) {
      const rawJson = JSON.stringify({
        ttlHours: 24,
        payload: {
          version: 1,
          subjects: [{ id: 's1', name: 'DBMS', color: '#1a73e8' }],
          timetable: {
            seriesMeta: {},
            sessions: [
              {
                date: '2026-12-18',
                start_time: '09:00',
                end_time: '10:00',
                subject_id: 's1',
                points: 1,
                recurrence_id: badKey,
              },
            ],
          },
        },
      }).replace(
        '"seriesMeta":{}',
        `"seriesMeta":{"${badKey}":{"frequency":"WEEKLY","interval":1,"weekdays":[5],"endType":"COUNT","count":2}}`
      );

      const res = await handleSharesRequest(
        new Request(`${ORIGIN}/api/shares/mine`, {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
            Origin: ORIGIN,
            Cookie: aliceCookie,
          },
          body: rawJson,
        }),
        env
      );
      expect(res.status).toBe(400);
    }
  });
});
