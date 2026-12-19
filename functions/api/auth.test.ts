import { webcrypto } from 'node:crypto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  consumeAuthEventCookie,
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

const TEST_SECRET = 'test-signing-secret-with-at-least-32-bytes';
const SAME_ORIGIN_HEADERS = {
  'Content-Type': 'application/json',
  Origin: 'https://example.workers.dev',
};

interface MockUserRow {
  id: string;
  username: string;
  email: string | null;
  google_sub: string | null;
  display_name: string;
  password_hash: string | null;
  created_at: string;
  referral_code: string | null;
  referred_by_user_id: string | null;
  referred_by_code: string | null;
  referred_at: string | null;
}

function createMockAuthD1(): D1DatabaseLike {
  let usersTable = false;
  let recoveryTable = false;
  let sessionsTable = false;
  let rateLimitsTable = false;
  let attendanceTable = false;
  let avatarsTable = false;
  const users = new Map<string, MockUserRow>();
  const userAvatars = new Map<
    string,
    { user_id: string; mime_type: string; data_base64: string; updated_at: string }
  >();
  const recovery = new Map<
    string,
    { user_id: string; salt: string; hashes_json: string; updated_at: string }
  >();
  const sessions = new Map<
    string,
    { id: string; user_id: string; expires_at: number; created_at: string }
  >();
  const rateLimits = new Map<
    string,
    { key: string; attempts: number; window_start: number; blocked_until: number }
  >();
  const attendance = new Map<
    string,
    { user_id: string; payload: string; updated_at: string }
  >();
  const rooms = new Map<string, { id: string; creator_id: string }>();
  const roomMembers: Array<{
    room_id: string;
    user_id: string;
    role: 'creator' | 'member';
    status: 'accepted' | 'pending' | 'rejected' | 'blocked';
  }> = [];

  const makeStatement = (
    query: string,
    bound: unknown[] = []
  ): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return makeStatement(query, values);
    },
    async first<T>() {
      if (query.includes('FROM auth_sessions s') && query.includes('JOIN users u')) {
        if (!sessionsTable || !usersTable) throw new Error('missing tables');
        const [sid, uid] = bound as [string, string];
        const sess = sessions.get(sid);
        if (!sess || sess.user_id !== uid) return null;
        const user = users.get(uid);
        if (!user) return null;
        const avatar = userAvatars.get(uid);
        return {
          id: user.id,
          username: user.username,
          email: user.email,
          display_name: user.display_name,
          password_hash: user.password_hash,
          avatar_updated_at: avatar?.updated_at ?? null,
          referral_code: user.referral_code,
          expires_at: sess.expires_at,
        } as unknown as T;
      }
      if (query.includes('FROM auth_rate_limits')) {
        if (!rateLimitsTable) throw new Error('no such table: auth_rate_limits');
        const key = String(bound[0] ?? '');
        return (rateLimits.get(key) ?? null) as T | null;
      }
      if (query.includes('FROM users')) {
        if (!usersTable) throw new Error('no such table: users');
        if (query.includes('WHERE username = ? OR email = ?')) {
          const u = String(bound[0] ?? '');
          const e = String(bound[1] ?? '');
          const matches: MockUserRow[] = [];
          for (const row of users.values()) {
            if (row.username === u || (row.email !== null && row.email === e)) {
              matches.push(row);
            }
          }
          if (matches.length === 0) return null;
          matches.sort((a, b) => {
            const aUser = a.username === u ? 0 : 1;
            const bUser = b.username === u ? 0 : 1;
            if (aUser !== bUser) return aUser - bUser;
            const aHasPwd = a.password_hash ? 0 : 1;
            const bHasPwd = b.password_hash ? 0 : 1;
            return aHasPwd - bHasPwd;
          });
          return matches[0] as unknown as T;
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
        if (query.includes('WHERE referral_code = ?')) {
          const code = String(bound[0] ?? '');
          for (const row of users.values()) {
            if (row.referral_code === code) {
              return { id: row.id, referral_code: row.referral_code } as unknown as T;
            }
          }
          return null;
        }
        if (query.includes('WHERE id = ?')) {
          const id = String(bound[0] ?? '');
          return (users.get(id) ?? null) as T | null;
        }
      }
      if (query.includes('FROM user_avatars')) {
        if (!avatarsTable) throw new Error('no such table: user_avatars');
        const userId = String(bound[0] ?? '');
        const avatar = userAvatars.get(userId);
        if (!avatar) return null;
        if (query.includes('SELECT updated_at')) {
          return { updated_at: avatar.updated_at } as unknown as T;
        }
        return {
          mime_type: avatar.mime_type,
          data_base64: avatar.data_base64,
          updated_at: avatar.updated_at,
        } as unknown as T;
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
      if (
        query.includes('FROM room_members viewer') &&
        query.includes('JOIN room_members target')
      ) {
        const [viewerUserId, targetUserId] = bound as [string, string];
        for (const viewer of roomMembers) {
          if (viewer.user_id !== viewerUserId || viewer.status !== 'accepted') continue;
          const room = rooms.get(viewer.room_id);
          const target = roomMembers.find(
            (m) =>
              m.room_id === viewer.room_id &&
              m.user_id === targetUserId &&
              (m.status === 'accepted' ||
                (m.status === 'pending' && room?.creator_id === viewer.user_id))
          );
          if (target) {
            return { room_id: viewer.room_id } as unknown as T;
          }
        }
        return null;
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
      if (query.includes('CREATE TABLE IF NOT EXISTS auth_sessions')) {
        sessionsTable = true;
        return { success: true };
      }
      if (query.includes('CREATE TABLE IF NOT EXISTS auth_rate_limits')) {
        rateLimitsTable = true;
        return { success: true };
      }
      if (query.includes('CREATE TABLE IF NOT EXISTS user_avatars')) {
        avatarsTable = true;
        return { success: true };
      }
      if (query.includes('INSERT INTO user_avatars')) {
        if (!avatarsTable) throw new Error('no such table: user_avatars');
        const [userId, mimeType, dataBase64, updatedAt] = bound as [
          string,
          string,
          string,
          string,
        ];
        userAvatars.set(userId, {
          user_id: userId,
          mime_type: mimeType,
          data_base64: dataBase64,
          updated_at: updatedAt,
        });
        return { success: true };
      }
      if (query.includes('CREATE TABLE IF NOT EXISTS user_attendance')) {
        attendanceTable = true;
        return { success: true };
      }
      if (query.includes('DELETE FROM auth_sessions WHERE expires_at <= ?')) {
        const [cutoff] = bound as [number];
        for (const [sid, s] of sessions.entries()) {
          if (s.expires_at <= cutoff) sessions.delete(sid);
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM auth_sessions WHERE user_id = ? AND expires_at <=')) {
        const [uid, cutoff] = bound as [string, number];
        for (const [sid, s] of sessions.entries()) {
          if (s.user_id === uid && s.expires_at <= cutoff) sessions.delete(sid);
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM auth_sessions WHERE id = ?')) {
        const [sid] = bound as [string];
        sessions.delete(sid);
        return { success: true };
      }
      if (query.includes('DELETE FROM auth_sessions WHERE user_id = ?')) {
        const [uid] = bound as [string];
        for (const [sid, s] of sessions.entries()) {
          if (s.user_id === uid) sessions.delete(sid);
        }
        return { success: true };
      }
      if (query.includes('INSERT INTO auth_sessions')) {
        const [id, userId, expiresAt, createdAt] = bound as [
          string,
          string,
          number,
          string,
        ];
        sessions.set(id, { id, user_id: userId, expires_at: expiresAt, created_at: createdAt });
        return { success: true };
      }
      if (query.includes('INSERT INTO auth_rate_limits')) {
        if (query.includes('ON CONFLICT(key) DO NOTHING')) {
          const [key, nowSec, blockedUntil] = bound as [string, number, number];
          if (rateLimits.has(key)) {
            return { success: true, meta: { changes: 0 } };
          }
          rateLimits.set(key, {
            key,
            attempts: 1,
            window_start: nowSec,
            blocked_until: blockedUntil,
          });
          return { success: true, meta: { changes: 1 } };
        }
        const [
          key,
          nowSec,
          immediateBlock,
          ,
          windowSeconds,
          ,
          ,
          ,
          ,
          ,
          ,
          maxAttempts,
          blockUntilOnTrigger,
        ] = bound as [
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
        let attempts = 1;
        let windowStart = nowSec;
        let blockedUntil = immediateBlock;
        if (existing && nowSec - existing.window_start < windowSeconds) {
          attempts = existing.attempts + 1;
          windowStart = existing.window_start;
          blockedUntil =
            attempts >= maxAttempts
              ? Math.max(existing.blocked_until, blockUntilOnTrigger)
              : existing.blocked_until;
        }
        rateLimits.set(key, {
          key,
          attempts,
          window_start: windowStart,
          blocked_until: blockedUntil,
        });
        return { success: true };
      }
      if (
        query.includes('DELETE FROM auth_rate_limits WHERE blocked_until <= ? AND window_start <= ?')
      ) {
        const [blockedCutoff, windowCutoff] = bound as [number, number];
        for (const [k, row] of rateLimits.entries()) {
          if (row.blocked_until <= blockedCutoff && row.window_start <= windowCutoff) {
            rateLimits.delete(k);
          }
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM auth_rate_limits WHERE key = ?')) {
        rateLimits.delete(String(bound[0] ?? ''));
        return { success: true };
      }
      if (query.includes('UPDATE recovery_codes') && query.includes('AND hashes_json = ?')) {
        if (!recoveryTable) throw new Error('no such table: recovery_codes');
        const [nextJson, updatedAt, userId, expectedJson] = bound as [
          string,
          string,
          string,
          string,
        ];
        const existing = recovery.get(userId);
        if (!existing || existing.hashes_json !== expectedJson) {
          return { success: true, meta: { changes: 0 } };
        }
        recovery.set(userId, {
          ...existing,
          hashes_json: nextJson,
          updated_at: updatedAt,
        });
        return { success: true, meta: { changes: 1 } };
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
      if (query.includes('UPDATE users SET referral_code = ? WHERE id = ? AND referral_code IS NULL')) {
        const [code, id] = bound as [string, string];
        const existing = users.get(id);
        if (existing && existing.referral_code === null) {
          users.set(id, { ...existing, referral_code: code });
          return { success: true, meta: { changes: 1 } };
        }
        return { success: true, meta: { changes: 0 } };
      }
      if (query.includes('UPDATE users SET referred_by_user_id = NULL WHERE referred_by_user_id = ?')) {
        const targetId = String(bound[0] ?? '');
        let changes = 0;
        for (const [id, row] of users.entries()) {
          if (row.referred_by_user_id === targetId) {
            users.set(id, { ...row, referred_by_user_id: null });
            changes += 1;
          }
        }
        return { success: true, meta: { changes } };
      }
      if (query.includes('UPDATE users SET email = ? WHERE id = ?')) {
        const [email, id] = bound as [string, string];
        const existing = users.get(id);
        if (existing) {
          users.set(id, { ...existing, email });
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
        if (query.includes('NULL, ?, ?, ?, ?, ?, ?, ?')) {
          const [
            id,
            username,
            email,
            displayName,
            passwordHash,
            createdAt,
            referralCode,
            referredByUserId,
            referredByCode,
            referredAt,
          ] = bound as [
            string,
            string,
            string | null,
            string,
            string | null,
            string,
            string | null,
            string | null,
            string | null,
            string | null,
          ];
          users.set(id, {
            id,
            username,
            email,
            google_sub: null,
            display_name: displayName,
            password_hash: passwordHash,
            created_at: createdAt,
            referral_code: referralCode,
            referred_by_user_id: referredByUserId,
            referred_by_code: referredByCode,
            referred_at: referredAt,
          });
          return { success: true };
        }
        const [
          id,
          username,
          email,
          googleSub,
          displayName,
          createdAt,
          referralCode,
          referredByUserId,
          referredByCode,
          referredAt,
        ] = bound as [
          string,
          string,
          string | null,
          string | null,
          string,
          string,
          string | null,
          string | null,
          string | null,
          string | null,
        ];
        users.set(id, {
          id,
          username,
          email,
          google_sub: googleSub,
          display_name: displayName,
          password_hash: null,
          created_at: createdAt,
          referral_code: referralCode,
          referred_by_user_id: referredByUserId,
          referred_by_code: referredByCode,
          referred_at: referredAt,
        });
        return { success: true };
      }
      if (query.includes('INSERT INTO user_attendance')) {
        if (!attendanceTable) throw new Error('no such table: user_attendance');
        const [userId, payload, updatedAt] = bound as [string, string, string];
        attendance.set(userId, { user_id: userId, payload, updated_at: updatedAt });
        return { success: true };
      }
      if (query.includes('DELETE FROM user_attendance WHERE user_id = ?')) {
        if (!attendanceTable) throw new Error('no such table: user_attendance');
        attendance.delete(String(bound[0] ?? ''));
        return { success: true };
      }
      if (query.includes('DELETE FROM user_avatars WHERE user_id = ?')) {
        if (!avatarsTable) throw new Error('no such table: user_avatars');
        userAvatars.delete(String(bound[0] ?? ''));
        return { success: true };
      }
      if (query.includes('DELETE FROM recovery_codes WHERE user_id = ?')) {
        if (!recoveryTable) throw new Error('no such table: recovery_codes');
        recovery.delete(String(bound[0] ?? ''));
        return { success: true };
      }
      if (query.includes('DELETE FROM users WHERE id = ?')) {
        if (!usersTable) throw new Error('no such table: users');
        users.delete(String(bound[0] ?? ''));
        return { success: true };
      }
      return { success: true };
    },
  });

  return {
    prepare(query: string) {
      return makeStatement(query);
    },
    seedRoom(roomId: string, creatorId: string) {
      rooms.set(roomId, { id: roomId, creator_id: creatorId });
    },
    seedRoomMember(
      roomId: string,
      userId: string,
      role: 'creator' | 'member',
      status: 'accepted' | 'pending' | 'rejected' | 'blocked'
    ) {
      roomMembers.push({ room_id: roomId, user_id: userId, role, status });
    },
    async batch(statements: D1PreparedStatementLike[]) {
      const results = [];
      for (const stmt of statements) {
        results.push(await stmt.run());
      }
      return results;
    },
  };
}

function extractCookiePair(setCookieHeader: string | null): string {
  if (!setCookieHeader) return '';
  return setCookieHeader.split(';')[0];
}

describe('Cloudflare D1 multi-user auth endpoints', () => {
  it('supports signup, duplicate rejection, login, /api/auth/me, and server-side logout revocation', async () => {
    const db = createMockAuthD1();
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    const signupRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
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
    expect(setCookie).toContain('__Host-att_session=');
    expect(setCookie).toContain('HttpOnly');
    expect(setCookie).toContain('Secure');

    // Session cookie payload must not leak PII (username, email, displayName)
    const rawSessionVal = extractCookiePair(setCookie).split('=')[1];
    const encodedPayload = rawSessionVal.split('.')[0];
    const decodedPayload = JSON.parse(
      Buffer.from(encodedPayload.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
    ) as Record<string, unknown>;
    expect(decodedPayload).not.toHaveProperty('u');
    expect(decodedPayload).not.toHaveProperty('e');
    expect(decodedPayload).not.toHaveProperty('n');
    expect(decodedPayload.typ).toBe('session');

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
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'kishor', password: 'password123' }),
      }),
      env
    );
    expect(dupRes.status).toBe(409);

    // /api/auth/me verifies signed + D1-backed session cookie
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

    // Wrong password rejected; valid password issues a second session cookie
    const badLogin = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'kishor', password: 'wrong' }),
      }),
      env
    );
    expect(badLogin.status).toBe(401);

    const goodLogin = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'kishor', password: 'password123' }),
      }),
      env
    );
    expect(goodLogin.status).toBe(200);
    const secondDeviceCookie = extractCookiePair(goodLogin.headers.get('set-cookie'));

    // Logout revokes ONLY the logged-out session server-side, leaving second device active
    const logoutRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/logout', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: cookieHeader },
      }),
      env
    );
    expect(logoutRes.status).toBe(200);
    expect(logoutRes.headers.get('set-cookie')).toContain('Max-Age=0');

    // Replaying the revoked first cookie fails even before 30-day exp
    const replayedMe = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: cookieHeader },
      }),
      env
    );
    expect(await replayedMe.json()).toMatchObject({
      authenticated: false,
      user: null,
    });

    // Second device session remains valid
    const secondDeviceMe = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: secondDeviceCookie },
      }),
      env
    );
    expect(await secondDeviceMe.json()).toMatchObject({
      authenticated: true,
    });
  });

  it('prevents unverified password signup from pre-hijacking Google OAuth, keeps email-username login working, and avoids enumeration', async () => {
    const db = createMockAuthD1();
    const env = {
      DB: db,
      AUTH_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
    };

    // 1. Password signup uses victim's email string as username
    const attackerSignup = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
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

    // 2. Real victim signs in via Google OAuth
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
    expect(victimMeJson.user.id).not.toBe(attackerJson.user.id);
    expect(victimMeJson.user.email).toBe('victim@gmail.com');

    // Password user with username === 'victim@gmail.com' can still log in unambiguously
    const explicitUsernameLogin = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({
          username: 'victim@gmail.com',
          password: 'attacker-password',
        }),
      }),
      env
    );
    expect(explicitUsernameLogin.status).toBe(200);

    // Password login error for Google-only account matches generic invalid credentials
    const enumCheck = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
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

  it('revokes all active sessions on password reset, prevents concurrent recovery replay, and requires password for regeneration', async () => {
    const db = createMockAuthD1();
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    const signupRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'student1', password: 'old-password' }),
      }),
      env
    );
    expect(signupRes.status).toBe(201);
    const { recoveryCodes } = (await signupRes.json()) as { recoveryCodes: string[] };
    const oldSessionCookie = extractCookiePair(signupRes.headers.get('set-cookie'));

    // Concurrent reset race: two requests submit the exact same code #1 simultaneously
    const firstCode = recoveryCodes[0].replace('-', '').toLowerCase();
    const [raceA, raceB] = await Promise.all([
      handleAuthRequest(
        new Request('https://example.workers.dev/api/auth/reset-password', {
          method: 'POST',
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            username: 'student1',
            recoveryCode: firstCode,
            newPassword: 'new-password-456',
          }),
        }),
        env
      ),
      handleAuthRequest(
        new Request('https://example.workers.dev/api/auth/reset-password', {
          method: 'POST',
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({
            username: 'student1',
            recoveryCode: firstCode,
            newPassword: 'attacker-password-789',
          }),
        }),
        env
      ),
    ]);
    const statuses = [raceA.status, raceB.status].sort();
    expect(statuses).toEqual([200, 401]);

    // Old session issued prior to password reset MUST be invalidated across all devices
    const oldMeRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: oldSessionCookie },
      }),
      env
    );
    expect(await oldMeRes.json()).toMatchObject({
      authenticated: false,
      user: null,
    });

    const winnerRes = raceA.status === 200 ? raceA : raceB;
    const winningPwd = raceA.status === 200 ? 'new-password-456' : 'attacker-password-789';
    expect(await winnerRes.json()).toMatchObject({ remainingRecoveryCodes: 9 });

    // Reusing code #1 again fails
    const reuseRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/reset-password', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({
          username: 'student1',
          recoveryCode: recoveryCodes[0],
          newPassword: 'another-password',
        }),
      }),
      env
    );
    expect(reuseRes.status).toBe(401);

    const newLogin = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'student1', password: winningPwd }),
      }),
      env
    );
    expect(newLogin.status).toBe(200);
    const activeCookie = extractCookiePair(newLogin.headers.get('set-cookie'));

    // Regenerating recovery codes fails without current password or with wrong password
    const regenNoPwd = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/recovery-codes/regenerate', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: activeCookie },
        body: JSON.stringify({}),
      }),
      env
    );
    expect(regenNoPwd.status).toBe(400);

    const regenBadPwd = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/recovery-codes/regenerate', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: activeCookie },
        body: JSON.stringify({ currentPassword: 'wrong-password' }),
      }),
      env
    );
    expect(regenBadPwd.status).toBe(401);

    // Regenerate succeeds with correct current password and invalidates old code #2
    const regenRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/recovery-codes/regenerate', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: activeCookie },
        body: JSON.stringify({ currentPassword: winningPwd }),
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
        headers: SAME_ORIGIN_HEADERS,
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

  it('enforces password policy, non-JSON 415 checks, rate limiting (429), and strong AUTH_SECRET', async () => {
    const db = createMockAuthD1();
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    // Weak AUTH_SECRET is rejected (never falls back to short secrets)
    const weakSecretRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'bob', password: 'password123' }),
      }),
      { DB: db, AUTH_SECRET: 'short-secret' }
    );
    expect(weakSecretRes.status).toBe(503);

    // Short / whitespace passwords rejected
    const shortPwd = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'bob', password: '1234567' }),
      }),
      env
    );
    expect(shortPwd.status).toBe(400);

    const blankPwd = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'bob', password: '        ' }),
      }),
      env
    );
    expect(blankPwd.status).toBe(400);

    // Non-JSON Content-Type rejected with 415
    const nonJson = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain', Origin: 'https://example.workers.dev' },
        body: JSON.stringify({ username: 'bob', password: 'password123' }),
      }),
      env
    );
    expect(nonJson.status).toBe(415);

    // Valid user created, then 10 bad logins trigger 429 rate limit
    await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'bob', password: 'password123' }),
      }),
      env
    );

    for (let i = 0; i < 10; i++) {
      const attempt = await handleAuthRequest(
        new Request('https://example.workers.dev/api/auth/login', {
          method: 'POST',
          headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '198.51.100.42' },
          body: JSON.stringify({ username: 'bob', password: 'wrong-password' }),
        }),
        env
      );
      expect(attempt.status).toBe(401);
    }

    const rateLimited = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '198.51.100.42' },
        body: JSON.stringify({ username: 'bob', password: 'password123' }),
      }),
      env
    );
    expect(rateLimited.status).toBe(429);
    expect(Number(rateLimited.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('stores validated Google profile avatar in D1 and serves it only to the authenticated user', async () => {
    const db = createMockAuthD1();
    const env = {
      DB: db,
      AUTH_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
    };

    // Unauthenticated avatar request is rejected
    const unauthRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/avatar'),
      env
    );
    expect(unauthRes.status).toBe(401);

    const startRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/google'),
      env
    );
    const location = new URL(startRes.headers.get('location')!);
    const state = location.searchParams.get('state')!;
    const stateCookie = extractCookiePair(startRes.headers.get('set-cookie'));

    const tinyPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const urlStr = String(input);
        if (urlStr.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
        }
        if (urlStr.includes('openidconnect.googleapis.com/v1/userinfo')) {
          return new Response(
            JSON.stringify({
              sub: 'google-sub-avatar',
              email: 'avatar@example.com',
              email_verified: true,
              name: 'Avatar User',
              picture: 'https://lh3.googleusercontent.com/a/test-photo=s96-c',
            }),
            { status: 200 }
          );
        }
        if (urlStr.startsWith('https://lh3.googleusercontent.com/')) {
          return new Response(tinyPng, {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          });
        }
        return new Response('not found', { status: 404 });
      })
    );

    const cbRes = await handleAuthRequest(
      new Request(
        `https://example.workers.dev/api/auth/callback?code=ok&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: stateCookie } }
      ),
      env
    );
    expect(cbRes.status).toBe(302);
    const sessionCookie = extractCookiePair(cbRes.headers.get('set-cookie'));

    const meRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: sessionCookie },
      }),
      env
    );
    expect(meRes.status).toBe(200);
    const meJson = (await meRes.json()) as {
      authenticated: boolean;
      user: { displayName: string; avatarUrl: string | null } | null;
    };
    expect(meJson.authenticated).toBe(true);
    expect(meJson.user?.avatarUrl).toMatch(/^\/api\/auth\/avatar\?v=/);

    const avatarRes = await handleAuthRequest(
      new Request(`https://example.workers.dev${meJson.user!.avatarUrl}`, {
        headers: { Cookie: sessionCookie },
      }),
      env
    );
    expect(avatarRes.status).toBe(200);
    expect(avatarRes.headers.get('content-type')).toBe('image/png');
    expect(avatarRes.headers.get('cache-control')).toBe('no-store');
    expect(avatarRes.headers.get('vary')).toBe('Cookie');
    const returnedBytes = new Uint8Array(await avatarRes.arrayBuffer());
    expect(Array.from(returnedBytes)).toEqual(Array.from(tinyPng));
  });

  it('ignores untrusted or non-raster avatar URLs without blocking Google sign-in', async () => {
    const db = createMockAuthD1();
    const env = {
      DB: db,
      AUTH_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
    };

    const startRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/google'),
      env
    );
    const location = new URL(startRes.headers.get('location')!);
    const state = location.searchParams.get('state')!;
    const stateCookie = extractCookiePair(startRes.headers.get('set-cookie'));

    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
      }
      if (urlStr.includes('openidconnect.googleapis.com/v1/userinfo')) {
        return new Response(
          JSON.stringify({
            sub: 'google-sub-untrusted',
            email: 'untrusted@example.com',
            email_verified: true,
            name: 'Safe Fallback',
            picture: 'https://evil.example/avatar.svg',
          }),
          { status: 200 }
        );
      }
      return new Response('unexpected', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const cbRes = await handleAuthRequest(
      new Request(
        `https://example.workers.dev/api/auth/callback?code=ok&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: stateCookie } }
      ),
      env
    );
    expect(cbRes.status).toBe(302);
    // Untrusted non-googleusercontent host was never fetched
    expect(fetchSpy).toHaveBeenCalledTimes(2);

    const sessionCookie = extractCookiePair(cbRes.headers.get('set-cookie'));
    const meRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: sessionCookie },
      }),
      env
    );
    const meJson = (await meRes.json()) as { user: { avatarUrl: string | null } };
    expect(meJson.user.avatarUrl).toBeNull();

    const missingAvatarRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/avatar', {
        headers: { Cookie: sessionCookie },
      }),
      env
    );
    expect(missingAvatarRes.status).toBe(404);

    // Avatar URLs containing userinfo or explicit ports are also ignored
    const startRes2 = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/google'),
      env
    );
    const state2 = new URL(startRes2.headers.get('location')!).searchParams.get('state')!;
    const stateCookie2 = extractCookiePair(startRes2.headers.get('set-cookie'));
    const fetchSpy2 = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
      }
      if (urlStr.includes('openidconnect.googleapis.com/v1/userinfo')) {
        return new Response(
          JSON.stringify({
            sub: 'google-sub-userinfo-port',
            email: 'userinfo@example.com',
            email_verified: true,
            name: 'Userinfo Port',
            picture: 'https://user@lh3.googleusercontent.com:8443/a/pic',
          }),
          { status: 200 }
        );
      }
      return new Response('unexpected', { status: 500 });
    });
    vi.stubGlobal('fetch', fetchSpy2);
    const cbRes2 = await handleAuthRequest(
      new Request(
        `https://example.workers.dev/api/auth/callback?code=ok&state=${encodeURIComponent(state2)}`,
        { headers: { Cookie: stateCookie2 } }
      ),
      env
    );
    expect(cbRes2.status).toBe(302);
    expect(fetchSpy2).toHaveBeenCalledTimes(2);
  });

  it('follows same-allowlist CDN redirects for Google avatars while blocking off-allowlist redirects', async () => {
    const db = createMockAuthD1();
    const env = {
      DB: db,
      AUTH_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
    };

    const startRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/google'),
      env
    );
    const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!;
    const stateCookie = extractCookiePair(startRes.headers.get('set-cookie'));

    const tinyJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const urlStr = String(input);
        if (urlStr.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
        }
        if (urlStr.includes('openidconnect.googleapis.com/v1/userinfo')) {
          return new Response(
            JSON.stringify({
              sub: 'google-sub-redirect',
              email: 'redirect@example.com',
              email_verified: true,
              name: 'Redirect User',
              picture: 'https://lh3.googleusercontent.com/a/old-path',
            }),
            { status: 200 }
          );
        }
        if (urlStr === 'https://lh3.googleusercontent.com/a/old-path') {
          return new Response(null, {
            status: 302,
            headers: { Location: 'https://yt3.ggpht.com/a/cdn-target=s96-c' },
          });
        }
        if (urlStr === 'https://yt3.ggpht.com/a/cdn-target=s96-c') {
          return new Response(tinyJpeg, {
            status: 200,
            headers: { 'Content-Type': 'image/jpeg' },
          });
        }
        return new Response('unexpected', { status: 404 });
      })
    );

    const cbRes = await handleAuthRequest(
      new Request(
        `https://example.workers.dev/api/auth/callback?code=ok&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: stateCookie } }
      ),
      env
    );
    expect(cbRes.status).toBe(302);
    const sessionCookie = extractCookiePair(cbRes.headers.get('set-cookie'));

    const meRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: sessionCookie },
      }),
      env
    );
    const meJson = (await meRes.json()) as { user: { avatarUrl: string | null } };
    expect(meJson.user.avatarUrl).toMatch(/^\/api\/auth\/avatar\?v=/);

    const avatarRes = await handleAuthRequest(
      new Request(`https://example.workers.dev${meJson.user.avatarUrl}`, {
        headers: { Cookie: sessionCookie },
      }),
      env
    );
    expect(avatarRes.status).toBe(200);
    expect(avatarRes.headers.get('content-type')).toBe('image/jpeg');

    // Off-allowlist redirect target is rejected safely
    const startRes2 = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/google'),
      env
    );
    const state2 = new URL(startRes2.headers.get('location')!).searchParams.get('state')!;
    const stateCookie2 = extractCookiePair(startRes2.headers.get('set-cookie'));

    const evilSpy = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('oauth2.googleapis.com/token')) {
        return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
      }
      if (urlStr.includes('openidconnect.googleapis.com/v1/userinfo')) {
        return new Response(
          JSON.stringify({
            sub: 'google-sub-evil-redir',
            email: 'evilredir@example.com',
            email_verified: true,
            name: 'Evil Redirect',
            picture: 'https://lh3.googleusercontent.com/a/redir-to-evil',
          }),
          { status: 200 }
        );
      }
      if (urlStr === 'https://lh3.googleusercontent.com/a/redir-to-evil') {
        return new Response(null, {
          status: 302,
          headers: { Location: 'https://evil.example/steal.png' },
        });
      }
      return new Response('should-not-fetch', { status: 500 });
    });
    vi.stubGlobal('fetch', evilSpy);

    const cbRes2 = await handleAuthRequest(
      new Request(
        `https://example.workers.dev/api/auth/callback?code=ok&state=${encodeURIComponent(state2)}`,
        { headers: { Cookie: stateCookie2 } }
      ),
      env
    );
    expect(cbRes2.status).toBe(302);
    expect(evilSpy).toHaveBeenCalledTimes(3); // never fetched evil.example
    const sessionCookie2 = extractCookiePair(cbRes2.headers.get('set-cookie'));
    const meRes2 = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: sessionCookie2 },
      }),
      env
    );
    const meJson2 = (await meRes2.json()) as { user: { avatarUrl: string | null } };
    expect(meJson2.user.avatarUrl).toBeNull();
  });

  it('deletes password accounts across all D1 tables, rate-limits wrong passwords, and clears session cookie', async () => {
    const db = createMockAuthD1();
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    // Create two users so we can verify deletion is strictly scoped to the caller
    const aliceSignup = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'alice', password: 'password123' }),
      }),
      env
    );
    expect(aliceSignup.status).toBe(201);
    const aliceCookie = extractCookiePair(aliceSignup.headers.get('set-cookie'));
    const aliceUser = ((await aliceSignup.json()) as { user: { id: string } }).user;

    const bobSignup = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'bob', password: 'password123' }),
      }),
      env
    );
    expect(bobSignup.status).toBe(201);
    const bobCookie = extractCookiePair(bobSignup.headers.get('set-cookie'));

    // Seed attendance snapshot for Alice even before /api/data is called
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS user_attendance (
          user_id TEXT PRIMARY KEY,
          payload TEXT NOT NULL,
          updated_at TEXT NOT NULL
        )`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO user_attendance (user_id, payload, updated_at)
         VALUES (?, ?, ?)`
      )
      .bind(aliceUser.id, '{"version":1}', '2026-12-17T00:00:00.000Z')
      .run();

    // Unauthenticated deletion fails
    const unauthRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/delete-account', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ password: 'password123' }),
      }),
      env
    );
    expect(unauthRes.status).toBe(401);

    // Missing password returns 400
    const missingPwdRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/delete-account', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: aliceCookie },
        body: JSON.stringify({}),
      }),
      env
    );
    expect(missingPwdRes.status).toBe(400);

    // Wrong password returns 401 and triggers rate limit after 5 attempts
    for (let i = 0; i < 5; i += 1) {
      const badPwdRes = await handleAuthRequest(
        new Request('https://example.workers.dev/api/auth/delete-account', {
          method: 'POST',
          headers: { ...SAME_ORIGIN_HEADERS, Cookie: aliceCookie },
          body: JSON.stringify({ password: 'wrong-password' }),
        }),
        env
      );
      expect(badPwdRes.status).toBe(401);
    }
    const throttledRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/delete-account', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: aliceCookie },
        body: JSON.stringify({ password: 'password123' }),
      }),
      env
    );
    expect(throttledRes.status).toBe(429);

    // Clear rate limit key to test successful deletion flow
    await db
      .prepare('DELETE FROM auth_rate_limits WHERE key = ?')
      .bind(`delete:u:${aliceUser.id}`)
      .run();

    // Seed a failed login attempt to verify scoped login rate-limit cleanup on deletion
    await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '198.51.100.42' },
        body: JSON.stringify({ username: 'alice', password: 'wrong-password' }),
      }),
      env
    );
    expect(
      await db
        .prepare('SELECT key FROM auth_rate_limits WHERE key = ?')
        .bind('login:ip:198.51.100.42:u:alice')
        .first()
    ).not.toBeNull();

    const deleteRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/delete-account', {
        method: 'POST',
        headers: {
          ...SAME_ORIGIN_HEADERS,
          'CF-Connecting-IP': '198.51.100.42',
          Cookie: aliceCookie,
        },
        body: JSON.stringify({ password: 'password123' }),
      }),
      env
    );
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({ ok: true });
    expect(deleteRes.headers.get('set-cookie')).toContain('att_session=;');
    expect(deleteRes.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(
      await db
        .prepare('SELECT key FROM auth_rate_limits WHERE key = ?')
        .bind('login:ip:198.51.100.42:u:alice')
        .first()
    ).toBeNull();

    // Old cookie and login no longer work
    const meAfter = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: aliceCookie },
      }),
      env
    );
    expect(await meAfter.json()).toMatchObject({ authenticated: false, user: null });

    const loginAfter = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'alice', password: 'password123' }),
      }),
      env
    );
    expect(loginAfter.status).toBe(401);

    // All D1 rows for Alice are gone
    expect(
      await db.prepare('SELECT user_id FROM user_attendance WHERE user_id = ?').bind(aliceUser.id).first()
    ).toBeNull();
    expect(
      await db.prepare('SELECT user_id FROM recovery_codes WHERE user_id = ?').bind(aliceUser.id).first()
    ).toBeNull();
    expect(
      await db.prepare('SELECT id FROM users WHERE id = ?').bind(aliceUser.id).first()
    ).toBeNull();

    // Bob's account remains completely untouched
    const bobMe = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: bobCookie },
      }),
      env
    );
    expect(await bobMe.json()).toMatchObject({
      authenticated: true,
      user: { username: 'bob' },
    });
  });

  it('deletes Google-only accounts across D1 including cached avatars upon DELETE confirmation', async () => {
    const db = createMockAuthD1();
    const env = {
      DB: db,
      AUTH_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
    };

    const startRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/google'),
      env
    );
    const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!;
    const stateCookie = extractCookiePair(startRes.headers.get('set-cookie'));

    const tinyPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const urlStr = String(input);
        if (urlStr.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
        }
        if (urlStr.includes('openidconnect.googleapis.com/v1/userinfo')) {
          return new Response(
            JSON.stringify({
              sub: 'google-sub-del',
              email: 'del@example.com',
              email_verified: true,
              name: 'Delete Me',
              picture: 'https://lh3.googleusercontent.com/a/del=s96-c',
            }),
            { status: 200 }
          );
        }
        if (urlStr.includes('lh3.googleusercontent.com')) {
          return new Response(tinyPng, {
            status: 200,
            headers: { 'Content-Type': 'image/png' },
          });
        }
        return new Response('unexpected', { status: 500 });
      })
    );

    const cbRes = await handleAuthRequest(
      new Request(
        `https://example.workers.dev/api/auth/callback?code=ok&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: stateCookie } }
      ),
      env
    );
    expect(cbRes.status).toBe(302);
    const sessionCookie = extractCookiePair(cbRes.headers.get('set-cookie'));

    const meRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: sessionCookie },
      }),
      env
    );
    const meJson = (await meRes.json()) as {
      user: { id: string; hasPassword: boolean; avatarUrl: string | null };
    };
    expect(meJson.user.hasPassword).toBe(false);
    expect(meJson.user.avatarUrl).toMatch(/^\/api\/auth\/avatar\?v=/);

    // Rejects wrong or missing typed confirmation
    const badConfirm = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/delete-account', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: sessionCookie },
        body: JSON.stringify({ confirmation: 'delete' }),
      }),
      env
    );
    expect(badConfirm.status).toBe(400);

    // Works even if /api/data was never called before (ensureAttendanceTable creates table cleanly)
    const okConfirm = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/delete-account', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: sessionCookie },
        body: JSON.stringify({ confirmation: 'DELETE' }),
      }),
      env
    );
    expect(okConfirm.status).toBe(200);
    expect(await okConfirm.json()).toEqual({ ok: true });

    expect(
      await db.prepare('SELECT updated_at FROM user_avatars WHERE user_id = ?').bind(meJson.user.id).first()
    ).toBeNull();
    expect(
      await db.prepare('SELECT id FROM users WHERE id = ?').bind(meJson.user.id).first()
    ).toBeNull();

    const avatarAfter = await handleAuthRequest(
      new Request(`https://example.workers.dev${meJson.user.avatarUrl}`, {
        headers: { Cookie: sessionCookie },
      }),
      env
    );
    expect(avatarAfter.status).toBe(401);
  });

  it('rate-limits signup 409 enumeration probes, enforces concurrent rate limits, and isolates token purposes', async () => {
    const db = createMockAuthD1();
    const env = {
      DB: db,
      AUTH_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
    };

    const first = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '198.51.100.77' },
        body: JSON.stringify({ username: 'existinguser', password: 'password123' }),
      }),
      env
    );
    expect(first.status).toBe(201);

    // 9 duplicate username probes consume remaining signup quota for this IP
    for (let i = 0; i < 9; i += 1) {
      const probe = await handleAuthRequest(
        new Request('https://example.workers.dev/api/auth/signup', {
          method: 'POST',
          headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '198.51.100.77' },
          body: JSON.stringify({ username: 'existinguser', password: 'password123' }),
        }),
        env
      );
      expect(probe.status).toBe(409);
    }

    const blockedSignup = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '198.51.100.77' },
        body: JSON.stringify({ username: 'brandnewuser', password: 'password123' }),
      }),
      env
    );
    expect(blockedSignup.status).toBe(429);

    // Concurrent bad logins must still hit the 10-attempt block atomically
    await Promise.all(
      Array.from({ length: 10 }, () =>
        handleAuthRequest(
          new Request('https://example.workers.dev/api/auth/login', {
            method: 'POST',
            headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '198.51.100.88' },
            body: JSON.stringify({ username: 'existinguser', password: 'wrong-password' }),
          }),
          env
        )
      )
    );
    const blockedAfterBurst = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '198.51.100.88' },
        body: JSON.stringify({ username: 'existinguser', password: 'password123' }),
      }),
      env
    );
    expect(blockedAfterBurst.status).toBe(429);

    // OAuth state token cannot be replayed as a session cookie
    const oauthStart = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/google'),
      env
    );
    const oauthPair = extractCookiePair(oauthStart.headers.get('set-cookie'));
    const oauthValue = oauthPair.split('=')[1];
    const forgedMe = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: `__Host-att_session=${oauthValue}` },
      }),
      env
    );
    expect(await forgedMe.json()).toMatchObject({ authenticated: false, user: null });

    // Unmatched ?error= callback does not clear an active OAuth state cookie
    const spuriousErrorCb = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/callback?error=fake_error', {
        headers: { Cookie: oauthPair },
      }),
      env
    );
    expect(spuriousErrorCb.status).toBe(302);
    expect(spuriousErrorCb.headers.get('location')).toBe(
      'https://example.workers.dev/?auth_error=oauth_error'
    );
    expect(spuriousErrorCb.headers.get('set-cookie')).toBeNull();
  });

  it('scopes login and reset rate limits by IP+identifier to prevent lockout DoS, throttles un-headered signup, and sets API security headers', async () => {
    const db = createMockAuthD1();
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    const signupRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '203.0.113.1' },
        body: JSON.stringify({ username: 'bob', password: 'password123' }),
      }),
      env
    );
    expect(signupRes.status).toBe(201);
    expect(signupRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(signupRes.headers.get('cross-origin-resource-policy')).toBe('same-origin');
    expect(signupRes.headers.get('strict-transport-security')).toBe('max-age=31536000');

    // Attacker on IP-A triggers 10 failed logins and 5 failed resets against bob
    for (let i = 0; i < 10; i += 1) {
      const badLogin = await handleAuthRequest(
        new Request('https://example.workers.dev/api/auth/login', {
          method: 'POST',
          headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '203.0.113.99' },
          body: JSON.stringify({ username: 'bob', password: 'wrong-password' }),
        }),
        env
      );
      expect(badLogin.status).toBe(401);
    }
    const attackerBlockedLogin = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '203.0.113.99' },
        body: JSON.stringify({ username: 'bob', password: 'password123' }),
      }),
      env
    );
    expect(attackerBlockedLogin.status).toBe(429);

    for (let i = 0; i < 5; i += 1) {
      const badReset = await handleAuthRequest(
        new Request('https://example.workers.dev/api/auth/reset-password', {
          method: 'POST',
          headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '203.0.113.99' },
          body: JSON.stringify({
            username: 'bob',
            recoveryCode: 'AAAAA-BBBBB',
            newPassword: 'new-password-999',
          }),
        }),
        env
      );
      expect(badReset.status).toBe(401);
    }
    const attackerBlockedReset = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/reset-password', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '203.0.113.99' },
        body: JSON.stringify({
          username: 'bob',
          recoveryCode: 'AAAAA-BBBBB',
          newPassword: 'new-password-999',
        }),
      }),
      env
    );
    expect(attackerBlockedReset.status).toBe(429);

    // Legitimate owner on IP-B is NOT locked out
    const bobValidLogin = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, 'CF-Connecting-IP': '198.51.100.25' },
        body: JSON.stringify({ username: 'bob', password: 'password123' }),
      }),
      env
    );
    expect(bobValidLogin.status).toBe(200);

    // Even when CF-Connecting-IP is missing, signup is throttled after 10 attempts
    for (let i = 0; i < 10; i += 1) {
      const attempt = await handleAuthRequest(
        new Request('https://example.workers.dev/api/auth/signup', {
          method: 'POST',
          headers: SAME_ORIGIN_HEADERS,
          body: JSON.stringify({ username: 'bob', password: 'password123' }),
        }),
        env
      );
      expect(attempt.status).toBe(409);
    }
    const blockedNoIpSignup = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'noip-user', password: 'password123' }),
      }),
      env
    );
    expect(blockedNoIpSignup.status).toBe(429);
  });

  it('serves room peer avatars by userId only to accepted peers or pending-request room creators', async () => {
    const db = createMockAuthD1();
    const env = {
      DB: db,
      AUTH_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
    };

    const startRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/google'),
      env
    );
    const state = new URL(startRes.headers.get('location')!).searchParams.get('state')!;
    const stateCookie = extractCookiePair(startRes.headers.get('set-cookie'));

    const alicePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x42]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const urlStr = String(input);
        if (urlStr.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'tok' }), { status: 200 });
        }
        if (urlStr.includes('openidconnect.googleapis.com/v1/userinfo')) {
          return new Response(
            JSON.stringify({
              sub: 'google-sub-alice-peer',
              email: 'alicepeer@example.com',
              email_verified: true,
              name: 'Alice Peer',
              picture: 'https://lh3.googleusercontent.com/a/alice-peer=s96-c',
            }),
            { status: 200 }
          );
        }
        return new Response(alicePng, {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      })
    );

    const aliceCb = await handleAuthRequest(
      new Request(
        `https://example.workers.dev/api/auth/callback?code=ok&state=${encodeURIComponent(state)}`,
        { headers: { Cookie: stateCookie } }
      ),
      env
    );
    const aliceCookie = extractCookiePair(aliceCb.headers.get('set-cookie'));
    const aliceRow = await db
      .prepare('SELECT id FROM users WHERE username = ? OR email = ?')
      .bind('alicepeer@example.com', 'alicepeer@example.com')
      .first<{ id: string }>();
    expect(aliceRow).not.toBeNull();
    const aliceId = aliceRow!.id;

    // Sign up Bob (accepted peer), Dave (pending join requester), and Charlie (outsider)
    const signupBob = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'bob', password: 'password123' }),
      }),
      env
    );
    const bobCookie = extractCookiePair(signupBob.headers.get('set-cookie'));
    const bobId = ((await signupBob.json()) as { user: { id: string } }).user.id;

    const signupDave = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'dave', password: 'password123' }),
      }),
      env
    );
    const daveCookie = extractCookiePair(signupDave.headers.get('set-cookie'));
    const daveId = ((await signupDave.json()) as { user: { id: string } }).user.id;

    const signupCharlie = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'charlie', password: 'password123' }),
      }),
      env
    );
    const charlieCookie = extractCookiePair(signupCharlie.headers.get('set-cookie'));

    // Before joining a shared room, Bob cannot read Alice's avatar
    const forbiddenBeforeJoin = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/avatar?v=1&userId=${aliceId}`, {
        headers: { Cookie: bobCookie },
      }),
      env
    );
    expect(forbiddenBeforeJoin.status).toBe(403);

    // Room has Bob (creator, accepted), Alice (accepted), and Dave (pending)
    db.seedRoom('room-1', bobId);
    db.seedRoomMember('room-1', bobId, 'creator', 'accepted');
    db.seedRoomMember('room-1', aliceId, 'member', 'accepted');
    db.seedRoomMember('room-1', daveId, 'member', 'pending');

    // Accepted peer Bob can fetch Alice's actual PNG avatar bytes
    const bobReadsAlice = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/avatar?v=1&userId=${aliceId}`, {
        headers: { Cookie: bobCookie },
      }),
      env
    );
    expect(bobReadsAlice.status).toBe(200);
    expect(Array.from(new Uint8Array(await bobReadsAlice.arrayBuffer()))).toEqual(
      Array.from(alicePng)
    );

    // Outsider Charlie still gets 403
    const charlieReadsAlice = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/avatar?v=1&userId=${aliceId}`, {
        headers: { Cookie: charlieCookie },
      }),
      env
    );
    expect(charlieReadsAlice.status).toBe(403);

    // Pending requester Dave cannot browse accepted member Alice's avatar yet
    const daveReadsAlice = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/avatar?v=1&userId=${aliceId}`, {
        headers: { Cookie: daveCookie },
      }),
      env
    );
    expect(daveReadsAlice.status).toBe(403);

    // Creator Bob can view pending requester Dave's avatar (404 since Dave has none -> passed ACL)
    const creatorReadsPending = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/avatar?v=1&userId=${daveId}`, {
        headers: { Cookie: bobCookie },
      }),
      env
    );
    expect(creatorReadsPending.status).toBe(404);

    // Declined and blocked requesters are NOT visible to creator or non-creator peers
    db.seedRoomMember('room-1', 'rejected-u', 'member', 'rejected');
    db.seedRoomMember('room-1', 'blocked-u', 'member', 'blocked');
    const creatorReadsRejected = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/avatar?v=1&userId=rejected-u`, {
        headers: { Cookie: bobCookie },
      }),
      env
    );
    expect(creatorReadsRejected.status).toBe(403);

    const creatorReadsBlocked = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/avatar?v=1&userId=blocked-u`, {
        headers: { Cookie: bobCookie },
      }),
      env
    );
    expect(creatorReadsBlocked.status).toBe(403);

    // Stale role='creator' without matching rooms.creator_id cannot read pending avatars
    db.seedRoom('room-2', bobId);
    db.seedRoomMember('room-2', aliceId, 'creator', 'accepted');
    db.seedRoomMember('room-2', 'pending-u2', 'member', 'pending');
    const staleRoleReadsPending = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/avatar?v=1&userId=pending-u2`, {
        headers: { Cookie: aliceCookie },
      }),
      env
    );
    expect(staleRoleReadsPending.status).toBe(403);

    const peerReadsPending = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/avatar?v=1&userId=${daveId}`, {
        headers: { Cookie: aliceCookie },
      }),
      env
    );
    expect(peerReadsPending.status).toBe(403);

    const peerReadsRejected = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/avatar?v=1&userId=rejected-u`, {
        headers: { Cookie: aliceCookie },
      }),
      env
    );
    expect(peerReadsRejected.status).toBe(403);
  });

  it('assigns short referral codes and tracks password, Google, and deleted-referrer attribution', async () => {
    const db = createMockAuthD1();
    const env = {
      DB: db,
      AUTH_SECRET: TEST_SECRET,
      GOOGLE_CLIENT_ID: 'gid',
      GOOGLE_CLIENT_SECRET: 'gsecret',
    };

    // Alice signs up organically and receives an 8-char short referral code
    const aliceRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({
          username: 'alice_ref',
          password: 'password123',
          displayName: 'Alice',
        }),
      }),
      env
    );
    expect(aliceRes.status).toBe(201);
    const aliceBody = (await aliceRes.json()) as {
      user: { id: string; referralCode?: string };
    };
    const aliceCode = aliceBody.user.referralCode;
    expect(aliceCode).toMatch(/^[A-Z0-9]{8}$/);
    const aliceCookie = aliceRes.headers.get('set-cookie')!.split(';')[0];

    // Bob signs up with Alice's referral code (lowercase should normalize)
    const bobRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({
          username: 'bob_ref',
          password: 'password123',
          referralCode: aliceCode!.toLowerCase(),
        }),
      }),
      env
    );
    expect(bobRes.status).toBe(201);
    const bobBody = (await bobRes.json()) as {
      user: { id: string; referralCode?: string };
      attributedReferralCode?: string | null;
    };
    expect(bobBody.user.referralCode).toMatch(/^[A-Z0-9]{8}$/);
    expect(bobBody.user.referralCode).not.toBe(aliceCode);
    expect(bobBody.attributedReferralCode).toBe(aliceCode);

    const bobRow = await db
      .prepare('SELECT id FROM users WHERE id = ?')
      .bind(bobBody.user.id)
      .first<MockUserRow>();
    expect(bobRow?.referred_by_user_id).toBe(aliceBody.user.id);
    expect(bobRow?.referred_by_code).toBe(aliceCode);
    expect(bobRow?.referred_at).toBeTruthy();

    // Charlie signs up with an unknown referral code -> signup still succeeds with null attribution
    const charlieRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({
          username: 'charlie_ref',
          password: 'password123',
          referralCode: 'ZZZZ9999',
        }),
      }),
      env
    );
    expect(charlieRes.status).toBe(201);
    const charlieBody = (await charlieRes.json()) as {
      user: { id: string };
      attributedReferralCode?: string | null;
    };
    expect(charlieBody.attributedReferralCode).toBeNull();
    const charlieRow = await db
      .prepare('SELECT id FROM users WHERE id = ?')
      .bind(charlieBody.user.id)
      .first<MockUserRow>();
    expect(charlieRow?.referred_by_user_id).toBeNull();
    expect(charlieRow?.referred_by_code).toBeNull();

    // Dave signs up via same-origin Google OAuth carrying Alice's ref code
    const gStart = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/google?ref=${aliceCode}`, {
        headers: { 'Sec-Fetch-Site': 'same-origin' },
      }),
      env
    );
    expect(gStart.status).toBe(302);
    const gState = new URL(gStart.headers.get('location')!).searchParams.get('state')!;
    const gStateCookie = gStart.headers.get('set-cookie')!.split(';')[0];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'tok' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            sub: 'google-dave-ref',
            email: 'dave.ref@example.com',
            email_verified: true,
            name: 'Dave',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    const gCb = await handleAuthRequest(
      new Request(
        `https://example.workers.dev/api/auth/callback?code=ok&state=${encodeURIComponent(gState)}`,
        { headers: { Cookie: gStateCookie } }
      ),
      env
    );
    expect(gCb.status).toBe(302);
    expect(gCb.headers.get('location')).toBe('https://example.workers.dev/');
    const gCbSetCookies =
      typeof (gCb.headers as { getSetCookie?: () => string[] }).getSetCookie === 'function'
        ? (gCb.headers as { getSetCookie: () => string[] }).getSetCookie()
        : (gCb.headers.get('set-cookie') ?? '').split(/,\s*(?=[A-Za-z0-9_-]+=)/);
    const authEventHeader = gCbSetCookies.find((c) => c.startsWith('__Host-att_auth_event='));
    expect(authEventHeader).toBeTruthy();
    expect(authEventHeader).toContain('HttpOnly');
    expect(authEventHeader).toContain('SameSite=Lax');
    expect(authEventHeader).toContain('Secure');
    const authEventCookie = authEventHeader!.split(';')[0];

    const daveRow = await db
      .prepare('SELECT id FROM users WHERE google_sub = ?')
      .bind('google-dave-ref')
      .first<MockUserRow>();
    expect(daveRow?.referred_by_user_id).toBe(aliceBody.user.id);
    expect(daveRow?.referred_by_code).toBe(aliceCode);

    // Wrong user cannot consume Dave's signed auth_event cookie, and it still emits clear headers
    const wrongUserConsume = await consumeAuthEventCookie(
      new Request('https://example.workers.dev/api/data', {
        headers: { Cookie: authEventCookie },
      }),
      env,
      aliceBody.user.id
    );
    expect(wrongUserConsume.event).toBeNull();
    expect(wrongUserConsume.clearCookies.length).toBeGreaterThan(0);

    // Dave consumes his own signed auth_event cookie cleanly once; replay is rejected
    const daveConsume = await consumeAuthEventCookie(
      new Request('https://example.workers.dev/api/data', {
        headers: { Cookie: authEventCookie },
      }),
      env,
      daveRow!.id
    );
    expect(daveConsume.event).toEqual({
      kind: 'google_signup',
      referralCode: aliceCode,
    });
    expect(daveConsume.clearCookies.length).toBeGreaterThan(0);

    const daveReplay = await consumeAuthEventCookie(
      new Request('https://example.workers.dev/api/data', {
        headers: { Cookie: authEventCookie },
      }),
      env,
      daveRow!.id
    );
    expect(daveReplay.event).toBeNull();
    expect(daveReplay.clearCookies.length).toBeGreaterThan(0);

    // Cross-site direct navigation to /api/auth/google?ref=... ignores ref in signed oauth_state
    const crossStart = await handleAuthRequest(
      new Request(`https://example.workers.dev/api/auth/google?ref=${aliceCode}`, {
        headers: { 'Sec-Fetch-Site': 'cross-site' },
      }),
      env
    );
    expect(crossStart.status).toBe(302);
    const crossState = new URL(crossStart.headers.get('location')!).searchParams.get('state')!;
    const crossStateCookie = crossStart.headers.get('set-cookie')!.split(';')[0];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const u = String(input);
        if (u.includes('oauth2.googleapis.com/token')) {
          return new Response(JSON.stringify({ access_token: 'tok-eve' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            sub: 'google-eve-cross',
            email: 'eve.cross@example.com',
            email_verified: true,
            name: 'Eve',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    const crossCb = await handleAuthRequest(
      new Request(
        `https://example.workers.dev/api/auth/callback?code=ok&state=${encodeURIComponent(crossState)}`,
        { headers: { Cookie: crossStateCookie } }
      ),
      env
    );
    expect(crossCb.status).toBe(302);
    const eveRow = await db
      .prepare('SELECT id FROM users WHERE google_sub = ?')
      .bind('google-eve-cross')
      .first<MockUserRow>();
    expect(eveRow?.referred_by_user_id).toBeNull();
    expect(eveRow?.referred_by_code).toBeNull();

    // Deleting Alice nulls referred_by_user_id on Bob while preserving Bob's account and referred_by_code
    const delRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/delete-account', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: aliceCookie },
        body: JSON.stringify({ password: 'password123' }),
      }),
      env
    );
    expect(delRes.status).toBe(200);
    const bobAfterDelete = await db
      .prepare('SELECT id FROM users WHERE id = ?')
      .bind(bobBody.user.id)
      .first<MockUserRow>();
    expect(bobAfterDelete?.referred_by_user_id).toBeNull();
    expect(bobAfterDelete?.referred_by_code).toBe(aliceCode);
  });

  it('revokes all sessions and push subscriptions for the user on /api/auth/logout-all', async () => {
    const pushRows: Array<{ id: string; user_id: string }> = [
      { id: 'ps1', user_id: '' },
      { id: 'ps2', user_id: '' },
    ];
    const baseDb = createMockAuthD1();
    const db: D1DatabaseLike = {
      prepare(query: string) {
        const stmt = baseDb.prepare(query);
        if (query.includes('DELETE FROM push_subscriptions WHERE user_id = ?')) {
          return {
            bind(uid: unknown) {
              return {
                async first<T>() {
                  return null as T | null;
                },
                async run() {
                  for (let i = pushRows.length - 1; i >= 0; i -= 1) {
                    if (pushRows[i].user_id === uid) pushRows.splice(i, 1);
                  }
                  return { success: true };
                },
              };
            },
            async first<T>() {
              return null as T | null;
            },
            async run() {
              return { success: true };
            },
          };
        }
        return stmt;
      },
    };
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    // Unauthenticated rejected
    const unauth = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/logout-all', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
      }),
      env
    );
    expect(unauth.status).toBe(401);

    // Sign up Alice and Bob; log Alice in on a second device too
    const alice1Res = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'alice_all', password: 'password123' }),
      }),
      env
    );
    const alice1Body = (await alice1Res.json()) as { user: { id: string } };
    const alice1Cookie = alice1Res.headers.get('set-cookie')!.split(';')[0];

    const alice2Res = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'alice_all', password: 'password123' }),
      }),
      env
    );
    const alice2Cookie = alice2Res.headers.get('set-cookie')!.split(';')[0];

    const bobRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'bob_all', password: 'password123' }),
      }),
      env
    );
    const bobBody = (await bobRes.json()) as { user: { id: string } };
    const bobCookie = bobRes.headers.get('set-cookie')!.split(';')[0];

    pushRows[0].user_id = alice1Body.user.id;
    pushRows[1].user_id = bobBody.user.id;

    // Alice signs out of all devices using device 1
    const logoutAllRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/logout-all', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: alice1Cookie },
      }),
      env
    );
    expect(logoutAllRes.status).toBe(200);
    expect(logoutAllRes.headers.get('set-cookie')).toContain('Max-Age=0');

    // Both Alice sessions are now invalid, while Bob's session remains active
    for (const c of [alice1Cookie, alice2Cookie]) {
      const meRes = await handleAuthRequest(
        new Request('https://example.workers.dev/api/auth/me', {
          headers: { Cookie: c },
        }),
        env
      );
      const meBody = (await meRes.json()) as { authenticated: boolean };
      expect(meBody.authenticated).toBe(false);
    }

    const bobMe = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/me', {
        headers: { Cookie: bobCookie },
      }),
      env
    );
    expect(((await bobMe.json()) as { authenticated: boolean }).authenticated).toBe(true);
    expect(pushRows).toEqual([{ id: 'ps2', user_id: bobBody.user.id }]);
  });

  it('revokes linked push subscriptions on single-device logout, all push subscriptions on password reset, and batches logout-all atomically', async () => {
    const pushRows: Array<{ id: string; user_id: string; session_id: string }> = [];
    const callOrder: string[] = [];
    let batchedCount = 0;
    const baseDb = createMockAuthD1();

    const makePushDeleteStmt = (query: string, bound: unknown[] = []) => ({
      bind: (...vals: unknown[]) => makePushDeleteStmt(query, vals),
      async first<T>() {
        return null as T | null;
      },
      async all<T>() {
        return { results: [] as T[] };
      },
      async run() {
        if (query.includes('WHERE user_id = ?')) {
          callOrder.push('delete_push_user');
          const uid = String(bound[0] ?? '');
          for (let i = pushRows.length - 1; i >= 0; i -= 1) {
            if (pushRows[i].user_id === uid) pushRows.splice(i, 1);
          }
        } else if (query.includes('WHERE session_id = ?')) {
          callOrder.push('delete_push_session');
          const sid = String(bound[0] ?? '');
          for (let i = pushRows.length - 1; i >= 0; i -= 1) {
            if (pushRows[i].session_id === sid) pushRows.splice(i, 1);
          }
        }
        return { success: true };
      },
    });

    const wrapStmt = (query: string) => {
      if (query.includes('DELETE FROM push_subscriptions')) {
        return makePushDeleteStmt(query);
      }
      const stmt = baseDb.prepare(query);
      if (query.includes('CREATE TABLE IF NOT EXISTS push_subscriptions')) {
        const origRun = stmt.run.bind(stmt);
        stmt.run = async () => {
          callOrder.push('ensure_push_table');
          return origRun();
        };
      }
      if (query.includes('DELETE FROM auth_sessions')) {
        const origBind = stmt.bind.bind(stmt);
        stmt.bind = (...vals: unknown[]) => {
          const boundStmt = origBind(...vals);
          const origRun = boundStmt.run.bind(boundStmt);
          boundStmt.run = async () => {
            callOrder.push('delete_sessions');
            return origRun();
          };
          return boundStmt;
        };
      }
      return stmt;
    };

    const db: D1DatabaseLike = {
      prepare: wrapStmt,
      async batch(statements) {
        batchedCount += 1;
        const results = [];
        for (const s of statements) {
          results.push(await s.run());
        }
        return results;
      },
    };
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    // Sign up Alice (gets recovery codes) and log in on a second device
    const signupRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'alice_life', password: 'password123' }),
      }),
      env
    );
    const signupBody = (await signupRes.json()) as {
      user: { id: string };
      recoveryCodes: string[];
    };
    const aliceCookie1 = signupRes.headers.get('set-cookie')!.split(';')[0];

    const loginRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/login', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'alice_life', password: 'password123' }),
      }),
      env
    );
    const aliceCookie2 = loginRes.headers.get('set-cookie')!.split(';')[0];

    const bobRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/signup', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({ username: 'bob_life', password: 'password123' }),
      }),
      env
    );
    const bobBody = (await bobRes.json()) as { user: { id: string } };

    // Read session IDs created in mock DB via the signed cookies' payload segments
    const extractSid = (cookiePair: string) => {
      const token = cookiePair.split('=')[1];
      const payloadPart = token.split('.')[0];
      const padded =
        payloadPart.replace(/-/g, '+').replace(/_/g, '/') +
        '='.repeat((4 - (payloadPart.length % 4)) % 4);
      return (JSON.parse(atob(padded)) as { sid: string }).sid;
    };
    const sid1 = extractSid(aliceCookie1);
    const sid2 = extractSid(aliceCookie2);

    pushRows.push(
      { id: 'p1', user_id: signupBody.user.id, session_id: sid1 },
      { id: 'p2', user_id: signupBody.user.id, session_id: sid2 },
      { id: 'p3', user_id: bobBody.user.id, session_id: 'bob-sid' }
    );

    // 1. Single-device logout deletes only session 1's push subscription
    callOrder.length = 0;
    const logout1 = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/logout', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: aliceCookie1 },
      }),
      env
    );
    expect(logout1.status).toBe(200);
    expect(pushRows.map((r) => r.id)).toEqual(['p2', 'p3']);

    // 2. Password reset deletes all remaining push subscriptions for Alice atomically
    const batchesBeforeReset = batchedCount;
    const resetRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/reset-password', {
        method: 'POST',
        headers: SAME_ORIGIN_HEADERS,
        body: JSON.stringify({
          username: 'alice_life',
          recoveryCode: signupBody.recoveryCodes[0],
          newPassword: 'new-password-456',
        }),
      }),
      env
    );
    expect(resetRes.status).toBe(200);
    expect(batchedCount).toBeGreaterThan(batchesBeforeReset);
    expect(pushRows.map((r) => r.id)).toEqual(['p3']);

    // 3. logout-all ensures push table exists before deleting sessions and batches both deletes
    const aliceCookie3 = resetRes.headers.get('set-cookie')!.split(';')[0];
    const sid3 = extractSid(aliceCookie3);
    pushRows.push({ id: 'p4', user_id: signupBody.user.id, session_id: sid3 });
    const freshBatchBefore = batchedCount;
    const logoutAllRes = await handleAuthRequest(
      new Request('https://example.workers.dev/api/auth/logout-all', {
        method: 'POST',
        headers: { ...SAME_ORIGIN_HEADERS, Cookie: aliceCookie3 },
      }),
      env
    );
    expect(logoutAllRes.status).toBe(200);
    expect(batchedCount).toBe(freshBatchBefore + 1);
    expect(pushRows.map((r) => r.id)).toEqual(['p3']);
  });
});
