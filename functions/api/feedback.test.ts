import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createSessionCookieHeader,
  ensureUsersTable,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from './auth';
import {
  FEEDBACK_RATE_LIMIT_USER_MAX,
  handleFeedbackRequest,
  MAX_FEEDBACK_MESSAGE_LENGTH,
} from './feedback';

beforeAll(() => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', {
      value: webcrypto,
      configurable: true,
    });
  }
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const TEST_SECRET = 'test-signing-secret-with-at-least-32-bytes';

interface FeedbackRecord {
  id: string;
  user_id: string;
  username: string;
  category: string;
  message: string;
  app_context: string | null;
  status: string;
  created_at: string;
}

function createMockFeedbackD1(): D1DatabaseLike & {
  feedbackRows: FeedbackRecord[];
  seedUser: (user: { id: string; username: string; displayName: string }) => void;
} {
  let authReady = false;
  let feedbackReady = false;
  const feedbackRows: FeedbackRecord[] = [];
  const users = new Map<
    string,
    { id: string; username: string; email: string | null; display_name: string; password_hash: string | null }
  >();
  const sessions = new Map<
    string,
    { id: string; user_id: string; expires_at: number; created_at: string }
  >();
  const rateLimits = new Map<
    string,
    { key: string; attempts: number; window_start: number; blocked_until: number }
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
      if (query.includes('FROM auth_rate_limits')) {
        const key = String(bound[0] ?? '');
        return (rateLimits.get(key) ?? null) as unknown as T | null;
      }
      return null;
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
        query.includes('CREATE TABLE IF NOT EXISTS user_avatars')
      ) {
        return { success: true };
      }
      if (query.includes('CREATE TABLE IF NOT EXISTS user_feedback')) {
        feedbackReady = true;
        return { success: true };
      }
      if (query.includes('CREATE INDEX IF NOT EXISTS idx_user_feedback_user_created')) {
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
      if (query.includes('INSERT INTO auth_rate_limits')) {
        const [key, nowSec, immediateBlock, , windowSeconds, , , , , , , maxAttempts, blockUntil] =
          bound as [
            string,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
            number,
          ];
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
      if (query.includes('DELETE FROM auth_rate_limits WHERE blocked_until <=')) {
        return { success: true };
      }
      if (query.includes('INSERT INTO user_feedback')) {
        if (!feedbackReady) throw new Error('no such table: user_feedback');
        const [id, userId, username, category, message, appContext, createdAt] = bound as [
          string,
          string,
          string,
          string,
          string,
          string | null,
          string,
        ];
        feedbackRows.push({
          id,
          user_id: userId,
          username,
          category,
          message,
          app_context: appContext,
          status: 'new',
          created_at: createdAt,
        });
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true };
    },
  });

  return {
    feedbackRows,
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

async function createAuthCookie(db: D1DatabaseLike, user = { id: 'u1', username: 'kishor', displayName: 'Kishor' }) {
  await ensureUsersTable(db);
  const setCookie = await createSessionCookieHeader(
    { id: user.id, username: user.username, email: null, displayName: user.displayName },
    TEST_SECRET,
    true,
    db
  );
  return setCookie.split(';')[0];
}

describe('POST /api/feedback', () => {
  it('rejects non-POST methods with 405', async () => {
    const res = await handleFeedbackRequest(
      new Request('https://example.workers.dev/api/feedback', { method: 'GET' }),
      { DB: createMockFeedbackD1(), AUTH_SECRET: TEST_SECRET }
    );
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('POST');
  });

  it('rejects unauthenticated requests with 401', async () => {
    const db = createMockFeedbackD1();
    const res = await handleFeedbackRequest(
      new Request('https://example.workers.dev/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'bug', message: 'Something broke' }),
      }),
      { DB: db, AUTH_SECRET: TEST_SECRET }
    );
    expect(res.status).toBe(401);
    expect(db.feedbackRows).toHaveLength(0);
  });

  it('validates category and message length', async () => {
    const db = createMockFeedbackD1();
    db.seedUser({ id: 'u1', username: 'kishor', displayName: 'Kishor' });
    const cookie = await createAuthCookie(db);

    const badCat = await handleFeedbackRequest(
      new Request('https://example.workers.dev/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ category: 'spam', message: 'Hello world' }),
      }),
      { DB: db, AUTH_SECRET: TEST_SECRET }
    );
    expect(badCat.status).toBe(400);

    const tooShort = await handleFeedbackRequest(
      new Request('https://example.workers.dev/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ category: 'bug', message: 'hi' }),
      }),
      { DB: db, AUTH_SECRET: TEST_SECRET }
    );
    expect(tooShort.status).toBe(400);

    const tooLong = await handleFeedbackRequest(
      new Request('https://example.workers.dev/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          category: 'feature',
          message: 'a'.repeat(MAX_FEEDBACK_MESSAGE_LENGTH + 1),
        }),
      }),
      { DB: db, AUTH_SECRET: TEST_SECRET }
    );
    expect(tooLong.status).toBe(400);
    expect(db.feedbackRows).toHaveLength(0);
  });

  it('stores feedback in D1 and pings the Discord webhook when configured', async () => {
    const db = createMockFeedbackD1();
    db.seedUser({ id: 'u1', username: 'kishor', displayName: 'Kishor J' });
    const cookie = await createAuthCookie(db, {
      id: 'u1',
      username: 'kishor',
      displayName: 'Kishor J',
    });

    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    const res = await handleFeedbackRequest(
      new Request('https://example.workers.dev/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({
          category: 'feature',
          message: 'Please add dark mode contrast presets.',
          context: {
            path: '/',
            standalone: false,
            viewport: '1280x800',
            appVersion: 'v1.0.0 (62df9f6)',
          },
        }),
      }),
      {
        DB: db,
        AUTH_SECRET: TEST_SECRET,
        DISCORD_FEEDBACK_WEBHOOK: 'https://discord.com/api/webhooks/123/abc',
      }
    );

    expect(res.status).toBe(201);
    const json = (await res.json()) as { ok: boolean; id: string; discordNotified: boolean };
    expect(json.ok).toBe(true);
    expect(json.discordNotified).toBe(true);

    expect(db.feedbackRows).toHaveLength(1);
    expect(db.feedbackRows[0]).toMatchObject({
      user_id: 'u1',
      username: 'kishor',
      category: 'feature',
      message: 'Please add dark mode contrast presets.',
      status: 'new',
    });
    expect(db.feedbackRows[0].app_context).toContain('"standalone":false');
    expect(db.feedbackRows[0].app_context).toContain('"appVersion":"v1.0.0 (62df9f6)"');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://discord.com/api/webhooks/123/abc');
    const webhookBody = JSON.parse(String(init.body)) as {
      allowed_mentions?: { parse: string[] };
      embeds: Array<{ title: string; description: string }>;
    };
    expect(webhookBody.allowed_mentions).toEqual({ parse: [] });
    expect(webhookBody.embeds[0].title).toBe('Feature Idea');
    expect(webhookBody.embeds[0].description).toBe('Please add dark mode contrast presets.');
  });

  it('ignores non-Discord or malformed webhook URLs without calling fetch', async () => {
    const invalidUrls = [
      'http://discord.com/api/webhooks/123/abc',
      'https://evil.example/api/webhooks/123/abc',
      'https://discord.com/api/v10/users/@me',
      'https://user:pass@discord.com/api/webhooks/123/abc',
      'https://discord.com:8443/api/webhooks/123/abc',
      'https://discord.com/api/webhooks/123/abc?redirect=https://evil.example',
    ];

    for (const badUrl of invalidUrls) {
      const db = createMockFeedbackD1();
      db.seedUser({ id: 'u1', username: 'kishor', displayName: 'Kishor' });
      const cookie = await createAuthCookie(db);

      const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
      vi.stubGlobal('fetch', fetchMock);

      const res = await handleFeedbackRequest(
        new Request('https://example.workers.dev/api/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: cookie },
          body: JSON.stringify({ category: 'bug', message: 'Check webhook guard' }),
        }),
        {
          DB: db,
          AUTH_SECRET: TEST_SECRET,
          DISCORD_FEEDBACK_WEBHOOK: badUrl,
        }
      );

      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({ ok: true, discordNotified: false });
      expect(fetchMock).not.toHaveBeenCalled();
    }
  });

  it('still succeeds with 201 if the Discord webhook fails', async () => {
    const db = createMockFeedbackD1();
    db.seedUser({ id: 'u1', username: 'kishor', displayName: 'Kishor' });
    const cookie = await createAuthCookie(db);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('rate limited', { status: 429 }))
    );

    const res = await handleFeedbackRequest(
      new Request('https://example.workers.dev/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: JSON.stringify({ category: 'bug', message: 'Timeline scroll jumped' }),
      }),
      {
        DB: db,
        AUTH_SECRET: TEST_SECRET,
        DISCORD_FEEDBACK_WEBHOOK: 'https://discord.com/api/webhooks/123/abc',
      }
    );

    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ ok: true, discordNotified: false });
    expect(db.feedbackRows).toHaveLength(1);
  });

  it('enforces a limit of 5 submissions per 24 hours per account', async () => {
    const db = createMockFeedbackD1();
    db.seedUser({ id: 'u1', username: 'kishor', displayName: 'Kishor' });
    const cookie = await createAuthCookie(db);

    for (let i = 1; i <= FEEDBACK_RATE_LIMIT_USER_MAX; i += 1) {
      const res = await handleFeedbackRequest(
        new Request('https://example.workers.dev/api/feedback', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Cookie: cookie,
            'CF-Connecting-IP': '203.0.113.10',
          },
          body: JSON.stringify({ category: 'other', message: `Feedback message #${i}` }),
        }),
        { DB: db, AUTH_SECRET: TEST_SECRET }
      );
      expect(res.status).toBe(201);
    }

    const sixthRes = await handleFeedbackRequest(
      new Request('https://example.workers.dev/api/feedback', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie,
          'CF-Connecting-IP': '203.0.113.10',
        },
        body: JSON.stringify({ category: 'other', message: 'Feedback message #6' }),
      }),
      { DB: db, AUTH_SECRET: TEST_SECRET }
    );
    expect(sixthRes.status).toBe(429);
    expect(Number(sixthRes.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(db.feedbackRows).toHaveLength(FEEDBACK_RATE_LIMIT_USER_MAX);
  });
});

