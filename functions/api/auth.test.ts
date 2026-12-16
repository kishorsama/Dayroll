import { webcrypto } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  handleAuthRequest,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from './auth';

beforeAll(() => {
  if (!globalThis.crypto?.subtle) {
    Object.defineProperty(globalThis, 'crypto', {
      value: webcrypto,
      configurable: true,
    });
  }
});

interface MockUserRow {
  id: string;
  username: string;
  email: string | null;
  google_sub: string | null;
  display_name: string;
  password_hash: string | null;
  created_at: string;
}

function createMockAuthD1(): D1DatabaseLike {
  let usersTable = false;
  let attendanceTable = false;
  const users = new Map<string, MockUserRow>();
  const attendance = new Map<
    string,
    { user_id: string; payload: string; updated_at: string }
  >();

  const makeStatement = (
    query: string,
    bound: unknown[] = []
  ): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return makeStatement(query, values);
    },
    async first<T>() {
      if (query.includes('FROM users')) {
        if (!usersTable) throw new Error('no such table: users');
        if (query.includes('WHERE username = ? OR email = ?')) {
          const [u, e] = bound as [string, string];
          for (const row of users.values()) {
            if (row.username === u || (row.email !== null && row.email === e)) {
              return row as unknown as T;
            }
          }
          return null;
        }
      }
      if (query.includes('FROM user_attendance')) {
        if (!attendanceTable) throw new Error('no such table: user_attendance');
        const userId = String(bound[0] ?? '');
        const row = attendance.get(userId);
        return (row
          ? { payload: row.payload, updated_at: row.updated_at }
          : null) as T | null;
      }
      return null;
    },
    async run() {
      if (query.includes('CREATE TABLE IF NOT EXISTS users')) {
        usersTable = true;
        return { success: true };
      }
      if (query.includes('CREATE TABLE IF NOT EXISTS user_attendance')) {
        attendanceTable = true;
        return { success: true };
      }
      if (query.includes('INSERT INTO users')) {
        if (!usersTable) throw new Error('no such table: users');
        const [id, username, email, displayName, passwordHash, createdAt] = bound as [
          string,
          string,
          string | null,
          string,
          string | null,
          string,
        ];
        users.set(id, {
          id,
          username,
          email,
          google_sub: null,
          display_name: displayName,
          password_hash: passwordHash,
          created_at: createdAt,
        });
        return { success: true };
      }
      if (query.includes('INSERT INTO user_attendance')) {
        if (!attendanceTable) throw new Error('no such table: user_attendance');
        const [userId, payload, updatedAt] = bound as [string, string, string];
        attendance.set(userId, { user_id: userId, payload, updated_at: updatedAt });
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

function extractCookiePair(setCookieHeader: string | null): string {
  if (!setCookieHeader) return '';
  return setCookieHeader.split(';')[0];
}

describe('Cloudflare D1 multi-user auth endpoints', () => {
  it('supports signup, duplicate rejection, login, /api/auth/me, and logout', async () => {
    const db = createMockAuthD1();
    const env = { DB: db, AUTH_SECRET: 'super-secret-signing-key' };

    const signupRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'Kishor',
          password: 'password123',
          displayName: 'Kishor Jawale',
        }),
      }),
      env
    );
    expect(signupRes.status).toBe(201);
    const setCookie = signupRes.headers.get('set-cookie');
    expect(setCookie).toContain('att_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');

    const signupJson = (await signupRes.json()) as {
      user: { id: string; username: string; displayName: string };
    };
    expect(signupJson.user.username).toBe('kishor');
    expect(signupJson.user.displayName).toBe('Kishor Jawale');

    // Duplicate signup rejected
    const dupRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'kishor', password: 'password123' }),
      }),
      env
    );
    expect(dupRes.status).toBe(409);

    // /api/auth/me verifies signed session cookie
    const cookieHeader = extractCookiePair(setCookie);
    const meRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: cookieHeader },
      }),
      env
    );
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toMatchObject({
      authenticated: true,
      googleEnabled: false,
      user: { username: 'kishor', displayName: 'Kishor Jawale' },
    });

    // Tampered cookie is rejected
    const tamperedMe = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: `${cookieHeader}tampered` },
      }),
      env
    );
    expect(await tamperedMe.json()).toMatchObject({
      authenticated: false,
      user: null,
    });

    // Wrong password rejected; valid password issues cookie
    const badLogin = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'kishor', password: 'wrong' }),
      }),
      env
    );
    expect(badLogin.status).toBe(401);

    const goodLogin = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'kishor', password: 'password123' }),
      }),
      env
    );
    expect(goodLogin.status).toBe(200);

    // Logout clears cookie
    const logoutRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/logout', {
        method: 'POST',
      }),
      env
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');
  });
});
