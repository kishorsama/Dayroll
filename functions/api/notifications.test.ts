import { webcrypto } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  createSessionCookieHeader,
  ensureUsersTable,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from './auth';
import { handleNotificationsRequest } from './notifications';
import { bytesToBase64Url } from './webPush';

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

async function generateVapidKeys() {
  const kp = (await globalThis.crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['sign', 'verify']
  )) as CryptoKeyPair;
  const pubRaw = new Uint8Array(
    await globalThis.crypto.subtle.exportKey('raw', kp.publicKey)
  );
  const pkcs8 = new Uint8Array(
    await globalThis.crypto.subtle.exportKey('pkcs8', kp.privateKey)
  );
  return {
    VAPID_PUBLIC_KEY: bytesToBase64Url(pubRaw),
    VAPID_PRIVATE_KEY: bytesToBase64Url(pkcs8),
    VAPID_SUBJECT: 'mailto:admin@dayroll.example',
  };
}

interface SubRow {
  id: string;
  user_id: string;
  session_id: string | null;
  endpoint: string;
  p256dh: string;
  auth: string;
  created_at: string;
  updated_at: string;
}

function createMockNotificationsD1() {
  const users = new Map<string, { id: string; username: string; display_name: string }>();
  const sessions = new Map<string, { id: string; user_id: string; expires_at: number }>();
  const rateLimits = new Map<
    string,
    { key: string; attempts: number; window_start: number; blocked_until: number }
  >();
  const subs: SubRow[] = [];
  let seq = 0;

  const makeStmt = (q: string, bound: unknown[] = []): D1PreparedStatementLike => {
    const sql = q.replace(/\s+/g, ' ').trim();
    return {
    bind: (...vals: unknown[]) => makeStmt(q, vals),
    async first<T>() {
      if (sql.includes('FROM auth_sessions s')) {
        const [sid, uid] = bound as [string, string];
        const sess = sessions.get(sid);
        if (!sess || sess.user_id !== uid) return null;
        const u = users.get(uid);
        if (!u) return null;
        return {
          id: u.id,
          username: u.username,
          email: null,
          display_name: u.display_name,
          password_hash: 'hash',
          avatar_updated_at: null,
          referral_code: null,
          expires_at: sess.expires_at,
        } as unknown as T;
      }
      if (sql.includes('FROM push_subscriptions WHERE endpoint = ?')) {
        const ep = String(bound[0] ?? '');
        const existing = subs.find((s) => s.endpoint === ep);
        return (
          existing
            ? {
                id: existing.id,
                user_id: existing.user_id,
                p256dh: existing.p256dh,
                auth: existing.auth,
              }
            : null
        ) as T | null;
      }
      if (sql.includes('FROM auth_rate_limits')) {
        return (rateLimits.get(String(bound[0] ?? '')) ?? null) as T | null;
      }
      return null;
    },
    async all<T>() {
      if (sql.includes('PRAGMA table_info(push_subscriptions)')) {
        return {
          results: [
            { name: 'id' },
            { name: 'user_id' },
            { name: 'session_id' },
            { name: 'endpoint' },
            { name: 'p256dh' },
            { name: 'auth' },
            { name: 'created_at' },
            { name: 'updated_at' },
          ] as unknown as T[],
        };
      }
      if (sql.includes('FROM push_subscriptions')) {
        const uid = String(bound[0] ?? '');
        const rows = subs
          .filter((s) => s.user_id === uid)
          .sort(
            (a, b) =>
              b.updated_at.localeCompare(a.updated_at) ||
              b.created_at.localeCompare(a.created_at) ||
              b.id.localeCompare(a.id)
          );
        return { results: rows.map((r) => ({ ...r })) as unknown as T[] };
      }
      return { results: [] };
    },
    async run() {
      if (sql.includes('INSERT INTO auth_sessions')) {
        const [id, userId, expiresAt] = bound as [string, string, number];
        sessions.set(id, { id, user_id: userId, expires_at: expiresAt });
        return { success: true };
      }
      if (sql.includes('INSERT INTO auth_rate_limits')) {
        const [key, nowSec, immediateBlock] = bound as [string, number, number];
        rateLimits.set(key, {
          key,
          attempts: 1,
          window_start: nowSec,
          blocked_until: immediateBlock,
        });
        return { success: true };
      }
      if (sql.includes('UPDATE push_subscriptions SET p256dh = ?')) {
        seq += 1;
        const [p256dh, auth, session_id, updated_at, id, user_id] = bound as [
          string,
          string,
          string,
          string,
          string,
          string,
        ];
        const existing = subs.find((s) => s.id === id && s.user_id === user_id);
        if (!existing) return { success: true, meta: { changes: 0 } };
        existing.p256dh = p256dh;
        existing.auth = auth;
        existing.session_id = session_id;
        existing.updated_at = `${updated_at}:${String(seq).padStart(4, '0')}`;
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes('UPDATE push_subscriptions SET id = ?')) {
        seq += 1;
        const [nextId, nextUserId, session_id, updated_at, oldId, oldUserId, p256dh, auth] =
          bound as [string, string, string, string, string, string, string, string];
        const existing = subs.find(
          (s) =>
            s.id === oldId &&
            s.user_id === oldUserId &&
            s.p256dh === p256dh &&
            s.auth === auth
        );
        if (!existing) return { success: true, meta: { changes: 0 } };
        existing.id = nextId;
        existing.user_id = nextUserId;
        existing.session_id = session_id;
        existing.updated_at = `${updated_at}:${String(seq).padStart(4, '0')}`;
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes('INSERT INTO push_subscriptions')) {
        seq += 1;
        const [id, user_id, session_id, endpoint, p256dh, auth, created_at, updated_at] =
          bound as [string, string, string, string, string, string, string, string];
        const existing = subs.find((s) => s.endpoint === endpoint);
        if (existing) {
          return { success: true, meta: { changes: 0 } };
        }
        const stamp = `${updated_at}:${String(seq).padStart(4, '0')}`;
        subs.push({
          id,
          user_id,
          session_id,
          endpoint,
          p256dh,
          auth,
          created_at: `${created_at}:${String(seq).padStart(4, '0')}`,
          updated_at: stamp,
        });
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?')) {
        const [uid, ep] = bound as [string, string];
        for (let i = subs.length - 1; i >= 0; i -= 1) {
          if (subs[i].user_id === uid && subs[i].endpoint === ep) subs.splice(i, 1);
        }
        return { success: true };
      }
      if (sql.includes('DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?')) {
        const [id, uid] = bound as [string, string];
        for (let i = subs.length - 1; i >= 0; i -= 1) {
          if (subs[i].id === id && subs[i].user_id === uid) subs.splice(i, 1);
        }
        return { success: true };
      }
      return { success: true };
    },
    };
  };

  return {
    db: { prepare: (q: string) => makeStmt(q) } as D1DatabaseLike,
    seedUser(id: string, username: string) {
      users.set(id, { id, username, display_name: username });
    },
    getSubs: () => subs.map((s) => ({ ...s })),
  };
}

function makeSubBody(endpoint: string, authFill = 5) {
  const p256dh = new Uint8Array(65);
  p256dh[0] = 0x04;
  return {
    endpoint,
    keys: {
      p256dh: bytesToBase64Url(p256dh),
      auth: bytesToBase64Url(new Uint8Array(16).fill(authFill)),
    },
  };
}

describe('/api/notifications endpoints', () => {
  it('enforces auth, graceful unconfigured state, max 2 devices per user, ownership transfer, and scoped delete', async () => {
    const mock = createMockNotificationsD1();
    mock.seedUser('u1', 'alice');
    mock.seedUser('u2', 'bob');
    await ensureUsersTable(mock.db);

    const aliceCookie = (
      await createSessionCookieHeader(
        { id: 'u1', username: 'alice', email: null, displayName: 'Alice' },
        TEST_SECRET,
        true,
        mock.db
      )
    ).split(';')[0];
    const bobCookie = (
      await createSessionCookieHeader(
        { id: 'u2', username: 'bob', email: null, displayName: 'Bob' },
        TEST_SECRET,
        true,
        mock.db
      )
    ).split(';')[0];

    // Unauthenticated rejected
    const unauth = await handleNotificationsRequest(
      new Request(`${ORIGIN}/api/notifications/status`),
      { DB: mock.db, AUTH_SECRET: TEST_SECRET }
    );
    expect(unauth.status).toBe(401);

    // Unconfigured VAPID reports enabled: false cleanly
    const disabledStatus = await handleNotificationsRequest(
      new Request(`${ORIGIN}/api/notifications/status`, {
        headers: { Cookie: aliceCookie },
      }),
      { DB: mock.db, AUTH_SECRET: TEST_SECRET }
    );
    expect(disabledStatus.status).toBe(200);
    expect(await disabledStatus.json()).toEqual({
      enabled: false,
      publicKey: null,
      subscriptionCount: 0,
      maxDevices: 2,
    });

    const vapid = await generateVapidKeys();
    const env = { DB: mock.db, AUTH_SECRET: TEST_SECRET, ...vapid };
    const headersFor = (cookie: string) => ({
      'Content-Type': 'application/json',
      Origin: ORIGIN,
      Cookie: cookie,
    });

    // Reject disallowed push host (SSRF)
    const badEp = await handleNotificationsRequest(
      new Request(`${ORIGIN}/api/notifications/subscribe`, {
        method: 'POST',
        headers: headersFor(aliceCookie),
        body: JSON.stringify(makeSubBody('https://evil.example/push')),
      }),
      env
    );
    expect(badEp.status).toBe(400);

    // Subscribe 3 devices for Alice -> oldest (ep1) evicted so max 2 retained
    for (const n of [1, 2, 3]) {
      const res = await handleNotificationsRequest(
        new Request(`${ORIGIN}/api/notifications/subscribe`, {
          method: 'POST',
          headers: headersFor(aliceCookie),
          body: JSON.stringify(makeSubBody(`https://fcm.googleapis.com/fcm/send/ep${n}`)),
        }),
        env
      );
      expect(res.status).toBe(201);
    }
    const aliceEps = mock
      .getSubs()
      .filter((s) => s.user_id === 'u1')
      .map((s) => s.endpoint)
      .sort();
    expect(aliceEps).toEqual([
      'https://fcm.googleapis.com/fcm/send/ep2',
      'https://fcm.googleapis.com/fcm/send/ep3',
    ]);

    // Endpoint-only hijack with mismatched keys is rejected without modifying Alice's row
    const ep3Before = mock.getSubs().find((s) => s.endpoint.endsWith('/ep3'))!;
    expect(ep3Before.session_id).toBeTruthy();
    const hijackAttempt = await handleNotificationsRequest(
      new Request(`${ORIGIN}/api/notifications/subscribe`, {
        method: 'POST',
        headers: headersFor(bobCookie),
        body: JSON.stringify(makeSubBody('https://fcm.googleapis.com/fcm/send/ep3', 9)),
      }),
      env
    );
    expect(hijackAttempt.status).toBe(409);
    const ep3AfterHijack = mock.getSubs().find((s) => s.endpoint.endsWith('/ep3'))!;
    expect(ep3AfterHijack.user_id).toBe('u1');
    expect(ep3AfterHijack.id).toBe(ep3Before.id);
    expect(ep3AfterHijack.auth).toBe(ep3Before.auth);

    // Shared device: Bob subscribing ep3 with matching subscription keys transfers ownership and rotates id
    const transfer = await handleNotificationsRequest(
      new Request(`${ORIGIN}/api/notifications/subscribe`, {
        method: 'POST',
        headers: headersFor(bobCookie),
        body: JSON.stringify(makeSubBody('https://fcm.googleapis.com/fcm/send/ep3', 5)),
      }),
      env
    );
    expect(transfer.status).toBe(201);
    const ep3Transferred = mock.getSubs().find((s) => s.endpoint.endsWith('/ep3'))!;
    expect(ep3Transferred.user_id).toBe('u2');
    expect(ep3Transferred.id).not.toBe(ep3Before.id);
    expect(ep3Transferred.session_id).not.toBe(ep3Before.session_id);

    // Alice cannot delete Bob's subscription
    const crossDel = await handleNotificationsRequest(
      new Request(`${ORIGIN}/api/notifications/subscribe`, {
        method: 'DELETE',
        headers: headersFor(aliceCookie),
        body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/ep3' }),
      }),
      env
    );
    expect(crossDel.status).toBe(200);
    expect(mock.getSubs().some((s) => s.endpoint.endsWith('/ep3'))).toBe(true);

    // Bob can delete his own subscription
    const ownDel = await handleNotificationsRequest(
      new Request(`${ORIGIN}/api/notifications/subscribe`, {
        method: 'DELETE',
        headers: headersFor(bobCookie),
        body: JSON.stringify({ endpoint: 'https://fcm.googleapis.com/fcm/send/ep3' }),
      }),
      env
    );
    expect(ownDel.status).toBe(200);
    expect(mock.getSubs().some((s) => s.endpoint.endsWith('/ep3'))).toBe(false);
  });
});

