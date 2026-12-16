import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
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

afterEach(() => {
  vi.unstubAllGlobals();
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
  let recoveryTable = false;
  let attendanceTable = false;
  const users = new Map<string, MockUserRow>();
  const recovery = new Map<
    string,
    { user_id: string; salt: string; hashes_json: string; updated_at: string }
  >();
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
        if (query.includes('WHERE google_sub = ?')) {
          const sub = String(bound[0] ?? '');
          for (const row of users.values()) {
            if (row.google_sub === sub) {
              return row as unknown as T;
            }
          }
          return null;
        }
        if (query.includes('WHERE id = ?')) {
          const id = String(bound[0] ?? '');
          return (users.get(id) ?? null) as T | null;
        }
      }
      if (query.includes('FROM recovery_codes')) {
        if (!recoveryTable) throw new Error('no such table: recovery_codes');
        const userId = String(bound[0] ?? '');
        return (recovery.get(userId) ?? null) as T | null;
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
      if (query.includes('CREATE TABLE IF NOT EXISTS recovery_codes')) {
        recoveryTable = true;
        return { success: true };
      }
      if (query.includes('CREATE TABLE IF NOT EXISTS user_attendance')) {
        attendanceTable = true;
        return { success: true };
      }
      if (query.includes('UPDATE users SET password_hash = ? WHERE id = ?')) {
        if (!usersTable) throw new Error('no such table: users');
        const [passwordHash, id] = bound as [string, string];
        const existing = users.get(id);
        if (existing) {
          users.set(id, { ...existing, password_hash: passwordHash });
        }
        return { success: true };
      }
      if (query.includes('INSERT INTO recovery_codes')) {
        if (!recoveryTable) throw new Error('no such table: recovery_codes');
        const [userId, salt, hashesJson, updatedAt] = bound as [
          string,
          string,
          string,
          string,
        ];
        recovery.set(userId, {
          user_id: userId,
          salt,
          hashes_json: hashesJson,
          updated_at: updatedAt,
        });
        return { success: true };
      }
      if (query.includes('INSERT INTO users')) {
        if (!usersTable) throw new Error('no such table: users');
        if (query.includes('NULL, ?, ?, ?')) {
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
        const [id, username, email, googleSub, displayName, createdAt] = bound as [
          string,
          string,
          string | null,
          string | null,
          string,
          string,
        ];
        users.set(id, {
          id,
          username,
          email,
          google_sub: googleSub,
          display_name: displayName,
          password_hash: null,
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
      user: { id: string; username: string; displayName: string; hasPassword?: boolean };
      recoveryCodes: string[];
    };
    expect(signupJson.user.username).toBe('kishor');
    expect(signupJson.user.displayName).toBe('Kishor Jawale');
    expect(signupJson.user.hasPassword).toBe(true);
    expect(signupJson.recoveryCodes).toHaveLength(10);
    expect(new Set(signupJson.recoveryCodes).size).toBe(10);
    for (const code of signupJson.recoveryCodes) {
      expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
    }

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

  it('prevents unverified password signup from pre-hijacking a Google OAuth account and avoids account enumeration', async () => {
    const db = createMockAuthD1();
    const env = {
      DB: db,
      AUTH_SECRET: 'super-secret-signing-key',
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
    };

    // 1. Attacker pre-registers with victim's email via password signup
    const attackerSignup = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'victim@gmail.com',
          password: 'attacker-password',
        }),
      }),
      env
    );
    expect(attackerSignup.status).toBe(201);
    const attackerJson = (await attackerSignup.json()) as {
      user: { id: string; email: string | null };
    };
    expect(attackerJson.user.email).toBeNull();

    // 2. Victim signs in via Google OAuth
    const startRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/google'),
      env
    );
    expect(startRes.status).toBe(302);
    const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!;
    const stateCookie = extractCookiePair(startRes.headers.get('set-cookie'));

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const urlStr = String(input);
        if (urlStr.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
        }
        return new Response(
          JSON.stringify({
            sub: 'google-sub-victim',
            email: 'victim@gmail.com',
            email_verified: true,
            name: 'Real Victim',
          }),
          { status: 200 }
        );
      })
    );

    const cbRes = await handleAuthRequest(
      new Request(
        `https://example.workers.dev/api/auth/callback?code=abc&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: stateCookie } }
      ),
      env
    );
    expect(cbRes.status).toBe(302);
    const victimCookie = extractCookiePair(cbRes.headers.get('set-cookie'));

    const victimMe = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: victimCookie },
      }),
      env
    );
    const victimMeJson = (await victimMe.json()) as {
      user: { id: string; email: string | null };
    };
    // Victim got their own isolated account distinct from attacker's pre-created row
    expect(victimMeJson.user.id).not.toBe(attackerJson.user.id);
    expect(victimMeJson.user.email).toBe('victim@gmail.com');

    // Password login error for Google-only account matches generic invalid credentials
    const enumCheck = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'victim',
          password: 'wrong-password',
        }),
      }),
      env
    );
    expect(enumCheck.status).toBe(401);
    expect(await enumCheck.json()).toEqual({
      error: 'Invalid username/email or password.',
    });
  });

  it('supports single-use recovery codes for password reset and regeneration', async () => {
    const db = createMockAuthD1();
    const env = { DB: db, AUTH_SECRET: 'super-secret-signing-key' };

    const signupRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'student1', password: 'old-password' }),
      }),
      env
    );
    expect(signupRes.status).toBe(201);
    const { recoveryCodes } = (await signupRes.json()) as { recoveryCodes: string[] };
    const sessionCookie = extractCookiePair(signupRes.headers.get('set-cookie'));

    // Initial count is 10
    const countRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/recovery-codes', {
        headers: { Cookie: sessionCookie },
      }),
      env
    );
    expect(countRes.status).toBe(200);
    expect(await countRes.json()).toEqual({ remainingCount: 10 });

    // Reset password using code #1 (case/dash insensitive)
    const firstCode = recoveryCodes[0].replace('-', '').toLowerCase();
    const resetRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'student1',
          recoveryCode: firstCode,
          newPassword: 'new-password-456',
        }),
      }),
      env
    );
    expect(resetRes.status).toBe(200);
    expect(await resetRes.json()).toMatchObject({ remainingRecoveryCodes: 9 });

    // Reusing the burned code #1 fails
    const reuseRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'student1',
          recoveryCode: recoveryCodes[0],
          newPassword: 'another-password',
        }),
      }),
      env
    );
    expect(reuseRes.status).toBe(401);

    // Old password no longer works; new password works
    const oldLogin = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'student1', password: 'old-password' }),
      }),
      env
    );
    expect(oldLogin.status).toBe(401);

    const newLogin = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'student1', password: 'new-password-456' }),
      }),
      env
    );
    expect(newLogin.status).toBe(200);

    // Regenerate 10 fresh codes; old unused code #2 stops working
    const regenRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/recovery-codes/regenerate', {
        method: 'POST',
        headers: { Cookie: extractCookiePair(newLogin.headers.get('set-cookie')) },
      }),
      env
    );
    expect(regenRes.status).toBe(200);
    const regenJson = (await regenRes.json()) as {
      recoveryCodes: string[];
      remainingCount: number;
    };
    expect(regenJson.recoveryCodes).toHaveLength(10);
    expect(regenJson.remainingCount).toBe(10);

    const oldCode2Res = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          username: 'student1',
          recoveryCode: recoveryCodes[1],
          newPassword: 'stolen-password',
        }),
      }),
      env
    );
    expect(oldCode2Res.status).toBe(401);
  });
});
