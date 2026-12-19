import { webcrypto } from 'node:crypto';
import { promises as fs } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import { MAX_BACKUP_BYTES } from '../shared/backupPayload.mjs';
import { isAllowedHostHeader } from '../shared/hostHeader.mjs';

if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', {
    value: webcrypto,
    configurable: true,
  });
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const WRANGLER_DIR = path.resolve(ROOT_DIR, '.wrangler');
const DEFAULT_DB_FILE = path.resolve(WRANGLER_DIR, 'local-cloud-db.json');
const PORT = Number(process.env.CLOUD_PREVIEW_PORT || process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';

class PreviewPayloadTooLargeError extends Error {
  constructor() {
    super('Payload too large');
  }
}

export function isAllowedPreviewHostHeader(hostHeader, boundHost = HOST) {
  return isAllowedHostHeader(hostHeader, boundHost);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function createEmptyDbData() {
  return {
    users: [],
    user_avatars: [],
    recovery_codes: [],
    auth_sessions: [],
    auth_rate_limits: [],
    user_attendance: [],
    user_feedback: [],
    rooms: [],
    room_members: [],
    room_member_preferences: [],
    room_subject_inheritances: [],
    room_status_inheritances: [],
    room_suggestion_states: [],
    setup_shares: [],
    push_subscriptions: [],
  };
}

/**
 * Local JSON-persisted D1DatabaseLike shim covering auth, attendance, and rooms tables
 * so worker/index.ts can run end-to-end on Node 18 without Wrangler v4.
 */
export function createLocalFileD1(dbFilePath = DEFAULT_DB_FILE) {
  let state = createEmptyDbData();
  let loaded = false;
  let writeChain = Promise.resolve();

  const ensureLoaded = async () => {
    if (loaded) return;
    loaded = true;
    try {
      const raw = await fs.readFile(dbFilePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const base = createEmptyDbData();
        for (const key of Object.keys(base)) {
          if (Array.isArray(parsed[key])) {
            base[key] = parsed[key];
          }
        }
        state = base;
      }
    } catch {
      state = createEmptyDbData();
    }
  };

  const persist = () => {
    const snapshot = JSON.stringify(state, null, 2);
    const task = writeChain.then(async () => {
      await fs.mkdir(path.dirname(dbFilePath), { recursive: true });
      const tmp = `${dbFilePath}.tmp.${process.pid}.${Date.now()}`;
      await fs.writeFile(tmp, snapshot, 'utf8');
      await fs.rename(tmp, dbFilePath);
    });
    writeChain = task.catch(() => {});
    return task;
  };

  const normalizeSql = (q) => q.replace(/\s+/g, ' ').trim();

  const findUserByIdentifier = (u, e) => {
    const matches = state.users.filter(
      (row) => row.username === u || (row.email !== null && row.email === e)
    );
    if (matches.length === 0) return null;
    matches.sort((a, b) => {
      const aUser = a.username === u ? 0 : 1;
      const bUser = b.username === u ? 0 : 1;
      if (aUser !== bUser) return aUser - bUser;
      const aPwd = a.password_hash ? 0 : 1;
      const bPwd = b.password_hash ? 0 : 1;
      return aPwd - bPwd;
    });
    return matches[0];
  };

  const execFirst = async (rawSql, bound) => {
    await ensureLoaded();
    const sql = normalizeSql(rawSql);

    if (sql.includes('FROM auth_sessions s') && sql.includes('JOIN users u')) {
      const [sid, uid] = bound;
      const sess = state.auth_sessions.find((s) => s.id === sid && s.user_id === uid);
      if (!sess) return null;
      const user = state.users.find((u) => u.id === uid);
      if (!user) return null;
      const avatar = state.user_avatars.find((a) => a.user_id === uid);
      return {
        id: user.id,
        username: user.username,
        email: user.email,
        display_name: user.display_name,
        password_hash: user.password_hash,
        referral_code: user.referral_code ?? null,
        avatar_updated_at: avatar?.updated_at ?? null,
        expires_at: sess.expires_at,
      };
    }

    if (sql.includes('FROM auth_sessions WHERE id = ? AND user_id = ?')) {
      const [sid, uid] = bound;
      const sess = state.auth_sessions.find((s) => s.id === sid && s.user_id === uid);
      return sess ? { id: sess.id, expires_at: sess.expires_at } : null;
    }

    if (sql.includes('FROM push_subscriptions WHERE endpoint = ?')) {
      const endpoint = bound[0];
      const sub = state.push_subscriptions.find((p) => p.endpoint === endpoint);
      return sub
        ? {
            id: sub.id,
            user_id: sub.user_id,
            p256dh: sub.p256dh,
            auth: sub.auth,
          }
        : null;
    }

    if (sql.includes('FROM auth_rate_limits')) {
      return state.auth_rate_limits.find((r) => r.key === bound[0]) ?? null;
    }

    if (sql.includes('FROM users u') && sql.includes('WHERE u.id = ?')) {
      const uid = bound[0];
      const u = state.users.find((row) => row.id === uid);
      if (!u) return null;
      const avatar = state.user_avatars.find((a) => a.user_id === uid);
      const att = state.user_attendance.find((a) => a.user_id === uid);
      return {
        id: u.id,
        username: u.username,
        display_name: u.display_name,
        avatar_updated_at: avatar?.updated_at ?? null,
        attendance_payload: att?.payload ?? null,
      };
    }

    if (sql.includes('FROM users')) {
      if (sql.includes('WHERE username = ? OR email = ?')) {
        const match = findUserByIdentifier(bound[0], bound[1]);
        return match ? { ...match } : null;
      }
      if (sql.includes('WHERE referral_code = ?')) {
        const code = String(bound[0] ?? '');
        const match = state.users.find((u) => u.referral_code === code);
        return match ? { id: match.id, referral_code: match.referral_code } : null;
      }
      if (sql.includes('WHERE google_sub = ?')) {
        return state.users.find((u) => u.google_sub === bound[0]) ?? null;
      }
      if (sql.includes('WHERE id = ?')) {
        return state.users.find((u) => u.id === bound[0]) ?? null;
      }
    }

    if (sql.includes('FROM user_avatars')) {
      const avatar = state.user_avatars.find((a) => a.user_id === bound[0]);
      if (!avatar) return null;
      return { ...avatar };
    }

    if (
      sql.includes('FROM room_members viewer') &&
      sql.includes('JOIN room_members target')
    ) {
      const [viewerUserId, targetUserId] = bound;
      for (const viewer of state.room_members) {
        if (viewer.user_id !== viewerUserId || viewer.status !== 'accepted') continue;
        const room = state.rooms.find((r) => r.id === viewer.room_id);
        const target = state.room_members.find(
          (m) =>
            m.room_id === viewer.room_id &&
            m.user_id === targetUserId &&
            (m.status === 'accepted' ||
              (m.status === 'pending' && room?.creator_id === viewer.user_id))
        );
        if (target) {
          return { room_id: viewer.room_id };
        }
      }
      return null;
    }

    if (sql.includes('FROM recovery_codes')) {
      const row = state.recovery_codes.find((r) => r.user_id === bound[0]);
      return row ? { ...row } : null;
    }

    if (sql.includes('FROM user_attendance')) {
      const row = state.user_attendance.find((r) => r.user_id === bound[0]);
      return row ? { payload: row.payload, updated_at: row.updated_at } : null;
    }

    if (sql.includes('FROM setup_shares s') && sql.includes('WHERE s.code = ?')) {
      const s = state.setup_shares.find((row) => row.code === bound[0]);
      if (!s) return null;
      const u = state.users.find((usr) => usr.id === s.user_id);
      if (!u) return null;
      const avatar = state.user_avatars.find((av) => av.user_id === s.user_id);
      return {
        ...s,
        username: u.username,
        display_name: u.display_name,
        avatar_updated_at: avatar?.updated_at ?? null,
      };
    }

    if (sql.includes('FROM setup_shares WHERE user_id = ?')) {
      const s = state.setup_shares.find((row) => row.user_id === bound[0]);
      return s ? { ...s } : null;
    }

    if (sql.includes('FROM rooms WHERE code = ?')) {
      return state.rooms.find((r) => r.code === bound[0]) ?? null;
    }

    if (sql.includes('FROM rooms WHERE id = ?')) {
      return state.rooms.find((r) => r.id === bound[0]) ?? null;
    }

    if (sql.includes('SELECT COUNT(*) AS cnt FROM room_members')) {
      const roomId = bound[0];
      const wantStatus = sql.includes("status = 'pending'") ? 'pending' : 'accepted';
      const cnt = state.room_members.filter(
        (m) => m.room_id === roomId && m.status === wantStatus
      ).length;
      return { cnt };
    }

    if (sql.includes('SELECT COUNT(*) AS cnt FROM room_subject_inheritances')) {
      const [roomId, viewerId] = bound;
      const cnt = state.room_subject_inheritances.filter(
        (i) => i.room_id === roomId && i.viewer_user_id === viewerId
      ).length;
      return { cnt };
    }

    if (
      sql.includes('FROM room_members') &&
      sql.includes('user_id != ?') &&
      sql.includes("status = 'accepted'")
    ) {
      const [roomId, excludeId] = bound;
      const candidates = state.room_members
        .filter(
          (m) =>
            m.room_id === roomId &&
            m.user_id !== excludeId &&
            m.status === 'accepted'
        )
        .sort((a, b) =>
          String(a.accepted_at || a.joined_at).localeCompare(
            String(b.accepted_at || b.joined_at)
          )
        );
      return candidates[0] ? { user_id: candidates[0].user_id } : null;
    }

    if (sql.includes('FROM room_members WHERE room_id = ? AND user_id = ?')) {
      const [roomId, userId] = bound;
      const found = state.room_members.find(
        (m) =>
          m.room_id === roomId &&
          m.user_id === userId &&
          (!sql.includes("status = 'accepted'") || m.status === 'accepted')
      );
      return found ? { ...found } : null;
    }

    if (sql.includes('FROM room_member_preferences')) {
      const [roomId, viewerId, targetId] = bound;
      const found = state.room_member_preferences.find(
        (p) =>
          p.room_id === roomId &&
          p.viewer_user_id === viewerId &&
          p.target_user_id === targetId
      );
      return found ? { ...found } : null;
    }

    return null;
  };

  const execAll = async (rawSql, bound) => {
    await ensureLoaded();
    const sql = normalizeSql(rawSql);

    if (sql.includes('SELECT id FROM rooms WHERE creator_id = ?')) {
      return {
        results: state.rooms
          .filter((r) => r.creator_id === bound[0])
          .map((r) => ({ id: r.id })),
      };
    }

    if (sql.includes('FROM room_members m') && sql.includes('JOIN rooms r')) {
      const userId = bound[0];
      const allowed = sql.includes("IN ('accepted', 'pending')")
        ? new Set(['accepted', 'pending'])
        : new Set(['accepted']);
      const results = state.room_members
        .filter((m) => m.user_id === userId && allowed.has(m.status))
        .map((m) => {
          const r = state.rooms.find((rm) => rm.id === m.room_id);
          if (!r) return null;
          return {
            ...r,
            role: m.role,
            membership_status: m.status,
            onboarding_completed: m.onboarding_completed,
            joined_at: m.joined_at,
          };
        })
        .filter(Boolean)
        .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
      return { results };
    }

    if (
      sql.includes('FROM room_members m') &&
      sql.includes('JOIN users u') &&
      sql.includes("m.status = 'rejected'")
    ) {
      const roomId = bound[0];
      const limit = Number.isFinite(Number(bound[1])) ? Math.max(0, Number(bound[1])) : 101;
      const results = state.room_members
        .filter((m) => m.room_id === roomId && m.status === 'rejected')
        .sort((a, b) => String(b.joined_at).localeCompare(String(a.joined_at)))
        .slice(0, limit)
        .map((m) => {
          const u = state.users.find((usr) => usr.id === m.user_id);
          if (!u) return null;
          return {
            user_id: m.user_id,
            joined_at: m.joined_at,
            username: u.username,
            display_name: u.display_name,
          };
        })
        .filter(Boolean);
      return { results };
    }

    if (sql.includes('FROM room_members m') && sql.includes('JOIN users u')) {
      const roomId = bound[0];
      const includePending =
        sql.includes('? = 1') && Number(bound[1]) === 1;
      const results = state.room_members
        .filter(
          (m) =>
            m.room_id === roomId &&
            (m.status === 'accepted' || (includePending && m.status === 'pending'))
        )
        .sort((a, b) => {
          const roleDiff = (a.role === 'creator' ? 0 : 1) - (b.role === 'creator' ? 0 : 1);
          return roleDiff || String(a.joined_at).localeCompare(String(b.joined_at));
        })
        .map((m) => {
          const u = state.users.find((usr) => usr.id === m.user_id);
          if (!u) return null;
          const avatar = state.user_avatars.find((av) => av.user_id === m.user_id);
          const att =
            m.status === 'accepted'
              ? state.user_attendance.find((at) => at.user_id === m.user_id)
              : null;
          return {
            user_id: m.user_id,
            role: m.role,
            status: m.status,
            onboarding_completed: m.onboarding_completed,
            joined_at: m.joined_at,
            accepted_at: m.accepted_at,
            username: u.username,
            display_name: u.display_name,
            avatar_updated_at: avatar?.updated_at ?? null,
            attendance_payload: att?.payload ?? null,
          };
        })
        .filter(Boolean);
      return { results };
    }

    if (sql.includes('SELECT user_id FROM room_members')) {
      return {
        results: state.room_members
          .filter((m) => m.room_id === bound[0] && m.status === 'accepted')
          .map((m) => ({ user_id: m.user_id })),
      };
    }

    if (sql.includes('SELECT room_id FROM room_members')) {
      return {
        results: state.room_members
          .filter((m) => m.user_id === bound[0] && m.status === 'accepted')
          .map((m) => ({ room_id: m.room_id })),
      };
    }

    if (sql.includes('FROM room_member_preferences')) {
      if (sql.includes('WHERE room_id = ? AND viewer_user_id = ?')) {
        return {
          results: state.room_member_preferences.filter(
            (p) => p.room_id === bound[0] && p.viewer_user_id === bound[1]
          ),
        };
      }
      return {
        results: state.room_member_preferences.filter(
          (p) => p.viewer_user_id === bound[0]
        ),
      };
    }

    if (sql.includes('FROM room_subject_inheritances')) {
      if (sql.includes('WHERE room_id = ? AND viewer_user_id = ?')) {
        return {
          results: state.room_subject_inheritances.filter(
            (i) => i.room_id === bound[0] && i.viewer_user_id === bound[1]
          ),
        };
      }
      return {
        results: state.room_subject_inheritances.filter(
          (i) => i.viewer_user_id === bound[0]
        ),
      };
    }

    if (sql.includes('FROM room_status_inheritances')) {
      if (sql.includes('WHERE room_id = ? AND viewer_user_id = ?')) {
        return {
          results: state.room_status_inheritances.filter(
            (i) => i.room_id === bound[0] && i.viewer_user_id === bound[1]
          ),
        };
      }
      return {
        results: state.room_status_inheritances.filter(
          (i) => i.viewer_user_id === bound[0]
        ),
      };
    }

    if (sql.includes('FROM room_suggestion_states')) {
      return {
        results: state.room_suggestion_states.filter(
          (s) => s.viewer_user_id === bound[0]
        ),
      };
    }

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
        ],
      };
    }

    if (sql.includes('FROM push_subscriptions')) {
      const userId = bound[0];
      const rows = state.push_subscriptions
        .filter((p) => p.user_id === userId)
        .sort(
          (a, b) =>
            String(b.updated_at).localeCompare(String(a.updated_at)) ||
            String(b.created_at).localeCompare(String(a.created_at)) ||
            String(b.id).localeCompare(String(a.id))
        );
      return {
        results: rows.map((r) => ({ ...r, session_id: r.session_id ?? null })),
      };
    }

    return { results: [] };
  };

  const applyMutation = (rawSql, bound) => {
    const sql = normalizeSql(rawSql);

    if (
      sql.startsWith('CREATE TABLE') ||
      sql.startsWith('CREATE INDEX') ||
      sql.startsWith('CREATE UNIQUE INDEX') ||
      sql.startsWith('ALTER TABLE push_subscriptions ADD COLUMN session_id')
    ) {
      return { success: true, mutated: false };
    }

    if (sql.startsWith('DELETE FROM auth_sessions WHERE user_id = ? AND expires_at <= ?')) {
      const [uid, cutoff] = bound;
      state.auth_sessions = state.auth_sessions.filter(
        (s) => !(s.user_id === uid && s.expires_at <= cutoff)
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM auth_sessions WHERE expires_at <= ?')) {
      const [cutoff] = bound;
      state.auth_sessions = state.auth_sessions.filter((s) => !(s.expires_at <= cutoff));
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM auth_sessions WHERE id = ?')) {
      state.auth_sessions = state.auth_sessions.filter((s) => s.id !== bound[0]);
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM auth_sessions WHERE user_id = ?')) {
      state.auth_sessions = state.auth_sessions.filter((s) => s.user_id !== bound[0]);
      return { success: true, mutated: true };
    }
    if (sql.startsWith('INSERT INTO auth_sessions')) {
      const [id, user_id, expires_at, created_at] = bound;
      state.auth_sessions.push({ id, user_id, expires_at, created_at });
      return { success: true, mutated: true };
    }

    if (sql.startsWith('INSERT INTO auth_rate_limits')) {
      if (sql.includes('ON CONFLICT(key) DO NOTHING')) {
        const [key, nowSec, blockedUntil] = bound;
        const existing = state.auth_rate_limits.find((r) => r.key === key);
        if (existing) {
          return { success: true, meta: { changes: 0 }, mutated: false };
        }
        state.auth_rate_limits.push({
          key,
          attempts: 1,
          window_start: nowSec,
          blocked_until: blockedUntil,
        });
        return { success: true, meta: { changes: 1 }, mutated: true };
      }
      const [key, nowSec, immediateBlock, , windowSeconds, , , , , , , maxAttempts, blockUntil] =
        bound;
      const existing = state.auth_rate_limits.find((r) => r.key === key);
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
        state.auth_rate_limits.push({
          key,
          attempts: 1,
          window_start: nowSec,
          blocked_until: immediateBlock,
        });
      }
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM auth_rate_limits WHERE blocked_until <= ?')) {
      const [blockedCut, winCut] = bound;
      state.auth_rate_limits = state.auth_rate_limits.filter(
        (r) => !(r.blocked_until <= blockedCut && r.window_start <= winCut)
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM auth_rate_limits WHERE key = ?')) {
      state.auth_rate_limits = state.auth_rate_limits.filter((r) => r.key !== bound[0]);
      return { success: true, mutated: true };
    }

    if (sql.startsWith('INSERT INTO users')) {
      if (sql.includes('NULL, ?, ?, ?, ?, ?, ?, ?')) {
        const [
          id,
          username,
          email,
          display_name,
          password_hash,
          created_at,
          referral_code,
          referred_by_user_id,
          referred_by_code,
          referred_at,
        ] = bound;
        if (
          state.users.some(
            (u) =>
              u.username === username ||
              (email !== null && u.email === email) ||
              (referral_code !== null && u.referral_code === referral_code)
          )
        ) {
          const errCode = state.users.some(
            (u) => referral_code !== null && u.referral_code === referral_code
          )
            ? 'users.referral_code'
            : 'users';
          throw new Error(`UNIQUE constraint failed: ${errCode}`);
        }
        state.users.push({
          id,
          username,
          email,
          google_sub: null,
          display_name,
          password_hash,
          created_at,
          referral_code: referral_code ?? null,
          referred_by_user_id: referred_by_user_id ?? null,
          referred_by_code: referred_by_code ?? null,
          referred_at: referred_at ?? null,
        });
      } else if (sql.includes('NULL, ?, ?, ?')) {
        const [id, username, email, display_name, password_hash, created_at] = bound;
        if (
          state.users.some(
            (u) => u.username === username || (email !== null && u.email === email)
          )
        ) {
          throw new Error('UNIQUE constraint failed: users');
        }
        state.users.push({
          id,
          username,
          email,
          google_sub: null,
          display_name,
          password_hash,
          created_at,
          referral_code: null,
          referred_by_user_id: null,
          referred_by_code: null,
          referred_at: null,
        });
      } else {
        const [
          id,
          username,
          email,
          google_sub,
          display_name,
          created_at,
          referral_code,
          referred_by_user_id,
          referred_by_code,
          referred_at,
        ] = bound;
        if (
          state.users.some(
            (u) =>
              u.username === username ||
              (email !== null && u.email === email) ||
              (google_sub !== null && u.google_sub === google_sub) ||
              (referral_code !== null && u.referral_code === referral_code)
          )
        ) {
          const errCode = state.users.some(
            (u) => referral_code !== null && u.referral_code === referral_code
          )
            ? 'users.referral_code'
            : 'users';
          throw new Error(`UNIQUE constraint failed: ${errCode}`);
        }
        state.users.push({
          id,
          username,
          email,
          google_sub,
          display_name,
          password_hash: null,
          created_at,
          referral_code: referral_code ?? null,
          referred_by_user_id: referred_by_user_id ?? null,
          referred_by_code: referred_by_code ?? null,
          referred_at: referred_at ?? null,
        });
      }
      return { success: true, mutated: true };
    }
    if (
      sql.startsWith('UPDATE users SET referral_code = ? WHERE id = ? AND referral_code IS NULL')
    ) {
      const [code, targetId] = bound;
      if (state.users.some((row) => row.id !== targetId && row.referral_code === code)) {
        throw new Error('UNIQUE constraint failed: users.referral_code');
      }
      const u = state.users.find((row) => row.id === targetId);
      if (!u || (u.referral_code !== null && u.referral_code !== undefined)) {
        return { success: true, meta: { changes: 0 }, mutated: false };
      }
      u.referral_code = code;
      return { success: true, meta: { changes: 1 }, mutated: true };
    }
    if (
      sql.startsWith(
        'UPDATE users SET referred_by_user_id = NULL WHERE referred_by_user_id = ?'
      )
    ) {
      const targetId = bound[0];
      let changes = 0;
      for (const row of state.users) {
        if (row.referred_by_user_id === targetId) {
          row.referred_by_user_id = null;
          changes += 1;
        }
      }
      return { success: true, meta: { changes }, mutated: changes > 0 };
    }
    if (sql.startsWith('UPDATE users SET password_hash = ? WHERE id = ?')) {
      const u = state.users.find((row) => row.id === bound[1]);
      if (u) u.password_hash = bound[0];
      return { success: true, mutated: true };
    }
    if (sql.startsWith('UPDATE users SET email = ? WHERE id = ?')) {
      const [nextEmail, targetId] = bound;
      if (
        nextEmail !== null &&
        state.users.some((row) => row.id !== targetId && row.email === nextEmail)
      ) {
        throw new Error('UNIQUE constraint failed: users.email');
      }
      const u = state.users.find((row) => row.id === targetId);
      if (u) u.email = nextEmail;
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM users WHERE id = ?')) {
      state.users = state.users.filter((u) => u.id !== bound[0]);
      return { success: true, mutated: true };
    }

    if (sql.startsWith('INSERT INTO recovery_codes')) {
      const [user_id, salt, hashes_json, updated_at] = bound;
      const existing = state.recovery_codes.find((r) => r.user_id === user_id);
      if (existing) {
        existing.salt = salt;
        existing.hashes_json = hashes_json;
        existing.updated_at = updated_at;
      } else {
        state.recovery_codes.push({ user_id, salt, hashes_json, updated_at });
      }
      return { success: true, mutated: true };
    }
    if (sql.startsWith('UPDATE recovery_codes SET hashes_json = ?')) {
      const [nextJson, updatedAt, userId, expectedJson] = bound;
      const existing = state.recovery_codes.find((r) => r.user_id === userId);
      if (!existing || existing.hashes_json !== expectedJson) {
        return { success: true, meta: { changes: 0 }, mutated: false };
      }
      existing.hashes_json = nextJson;
      existing.updated_at = updatedAt;
      return { success: true, meta: { changes: 1 }, mutated: true };
    }
    if (sql.startsWith('DELETE FROM recovery_codes WHERE user_id = ?')) {
      state.recovery_codes = state.recovery_codes.filter((r) => r.user_id !== bound[0]);
      return { success: true, mutated: true };
    }

    if (sql.startsWith('INSERT INTO user_avatars')) {
      const [user_id, mime_type, data_base64, updated_at] = bound;
      const existing = state.user_avatars.find((a) => a.user_id === user_id);
      if (existing) {
        existing.mime_type = mime_type;
        existing.data_base64 = data_base64;
        existing.updated_at = updated_at;
      } else {
        state.user_avatars.push({ user_id, mime_type, data_base64, updated_at });
      }
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM user_avatars WHERE user_id = ?')) {
      state.user_avatars = state.user_avatars.filter((a) => a.user_id !== bound[0]);
      return { success: true, mutated: true };
    }

    if (sql.startsWith('INSERT INTO user_attendance')) {
      const [user_id, payload, updated_at] = bound;
      const existing = state.user_attendance.find((a) => a.user_id === user_id);
      if (sql.includes('DO NOTHING')) {
        if (existing) {
          return { success: true, meta: { changes: 0 }, mutated: false };
        }
        state.user_attendance.push({ user_id, payload, updated_at });
        return { success: true, meta: { changes: 1 }, mutated: true };
      }
      if (existing) {
        existing.payload = payload;
        existing.updated_at = updated_at;
      } else {
        state.user_attendance.push({ user_id, payload, updated_at });
      }
      return { success: true, meta: { changes: 1 }, mutated: true };
    }
    if (sql.startsWith('UPDATE user_attendance SET payload = ?, updated_at = ?')) {
      const [payload, updated_at, user_id, expected_updated_at] = bound;
      const existing = state.user_attendance.find((a) => a.user_id === user_id);
      if (!existing || existing.updated_at !== expected_updated_at) {
        return { success: true, meta: { changes: 0 }, mutated: false };
      }
      existing.payload = payload;
      existing.updated_at = updated_at;
      return { success: true, meta: { changes: 1 }, mutated: true };
    }
    if (sql.startsWith('DELETE FROM user_attendance WHERE user_id = ?')) {
      state.user_attendance = state.user_attendance.filter((a) => a.user_id !== bound[0]);
      return { success: true, mutated: true };
    }

    if (sql.startsWith('INSERT INTO user_feedback')) {
      const [id, user_id, username, category, message, app_context, created_at] = bound;
      state.user_feedback.push({
        id,
        user_id,
        username,
        category,
        message,
        app_context,
        status: 'new',
        created_at,
      });
      return { success: true, meta: { changes: 1 }, mutated: true };
    }
    if (sql.startsWith('DELETE FROM user_feedback WHERE user_id = ?')) {
      state.user_feedback = state.user_feedback.filter((f) => f.user_id !== bound[0]);
      return { success: true, mutated: true };
    }

    if (sql.startsWith('DELETE FROM setup_shares WHERE expires_at <= ?')) {
      const [cutoff] = bound;
      state.setup_shares = state.setup_shares.filter((s) => !(s.expires_at <= cutoff));
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM setup_shares WHERE user_id = ? AND expires_at <= ?')) {
      const [uid, cutoff] = bound;
      state.setup_shares = state.setup_shares.filter(
        (s) => !(s.user_id === uid && s.expires_at <= cutoff)
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM setup_shares WHERE code = ? AND expires_at <= ?')) {
      const [code, cutoff] = bound;
      state.setup_shares = state.setup_shares.filter(
        (s) => !(s.code === code && s.expires_at <= cutoff)
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM setup_shares WHERE user_id = ?')) {
      state.setup_shares = state.setup_shares.filter((s) => s.user_id !== bound[0]);
      return { success: true, mutated: true };
    }
    if (sql.startsWith('INSERT INTO setup_shares')) {
      const [user_id, code, title, description, payload, created_at, expires_at] = bound;
      if (state.setup_shares.some((s) => s.code === code && s.user_id !== user_id)) {
        throw new Error('UNIQUE constraint failed: setup_shares.code');
      }
      const existing = state.setup_shares.find((s) => s.user_id === user_id);
      if (existing) {
        existing.code = code;
        existing.title = title;
        existing.description = description;
        existing.payload = payload;
        existing.created_at = created_at;
        existing.expires_at = expires_at;
      } else {
        state.setup_shares.push({
          user_id,
          code,
          title,
          description,
          payload,
          created_at,
          expires_at,
        });
      }
      return { success: true, mutated: true };
    }

    if (sql.startsWith('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?')) {
      const [userId, endpoint] = bound;
      const before = state.push_subscriptions.length;
      state.push_subscriptions = state.push_subscriptions.filter(
        (p) => !(p.user_id === userId && p.endpoint === endpoint)
      );
      const changes = before - state.push_subscriptions.length;
      return { success: true, meta: { changes }, mutated: changes > 0 };
    }
    if (sql.startsWith('DELETE FROM push_subscriptions WHERE session_id = ?')) {
      const sessionId = bound[0];
      const before = state.push_subscriptions.length;
      state.push_subscriptions = state.push_subscriptions.filter(
        (p) => p.session_id !== sessionId
      );
      const changes = before - state.push_subscriptions.length;
      return { success: true, meta: { changes }, mutated: changes > 0 };
    }
    if (sql.startsWith('DELETE FROM push_subscriptions WHERE user_id = ?')) {
      const userId = bound[0];
      const before = state.push_subscriptions.length;
      state.push_subscriptions = state.push_subscriptions.filter((p) => p.user_id !== userId);
      const changes = before - state.push_subscriptions.length;
      return { success: true, meta: { changes }, mutated: changes > 0 };
    }
    if (sql.startsWith('DELETE FROM push_subscriptions WHERE id = ? AND user_id = ?')) {
      const [id, userId] = bound;
      const before = state.push_subscriptions.length;
      state.push_subscriptions = state.push_subscriptions.filter(
        (p) => !(p.id === id && p.user_id === userId)
      );
      const changes = before - state.push_subscriptions.length;
      return { success: true, meta: { changes }, mutated: changes > 0 };
    }
    if (sql.startsWith('DELETE FROM push_subscriptions WHERE id = ?')) {
      const id = bound[0];
      const before = state.push_subscriptions.length;
      state.push_subscriptions = state.push_subscriptions.filter((p) => p.id !== id);
      const changes = before - state.push_subscriptions.length;
      return { success: true, meta: { changes }, mutated: changes > 0 };
    }
    if (sql.startsWith('UPDATE push_subscriptions SET p256dh = ?')) {
      const [p256dh, auth, session_id, updated_at, id, user_id] = bound;
      const existing = state.push_subscriptions.find(
        (p) => p.id === id && p.user_id === user_id
      );
      if (!existing) {
        return { success: true, meta: { changes: 0 }, mutated: false };
      }
      existing.p256dh = p256dh;
      existing.auth = auth;
      existing.session_id = session_id;
      existing.updated_at = updated_at;
      return { success: true, meta: { changes: 1 }, mutated: true };
    }
    if (sql.startsWith('UPDATE push_subscriptions SET id = ?')) {
      const [nextId, nextUserId, session_id, updated_at, oldId, oldUserId, p256dh, auth] =
        bound;
      const existing = state.push_subscriptions.find(
        (p) =>
          p.id === oldId &&
          p.user_id === oldUserId &&
          p.p256dh === p256dh &&
          p.auth === auth
      );
      if (!existing) {
        return { success: true, meta: { changes: 0 }, mutated: false };
      }
      existing.id = nextId;
      existing.user_id = nextUserId;
      existing.session_id = session_id;
      existing.updated_at = updated_at;
      return { success: true, meta: { changes: 1 }, mutated: true };
    }
    if (sql.startsWith('INSERT INTO push_subscriptions')) {
      const [id, user_id, session_id, endpoint, p256dh, auth, created_at, updated_at] = bound;
      const existing = state.push_subscriptions.find((p) => p.endpoint === endpoint);
      if (existing) {
        if (sql.includes('DO NOTHING')) {
          return { success: true, meta: { changes: 0 }, mutated: false };
        }
        existing.user_id = user_id;
        existing.session_id = session_id;
        existing.p256dh = p256dh;
        existing.auth = auth;
        existing.updated_at = updated_at;
        return { success: true, meta: { changes: 1 }, mutated: true };
      }
      state.push_subscriptions.push({
        id,
        user_id,
        session_id,
        endpoint,
        p256dh,
        auth,
        created_at,
        updated_at,
      });
      return { success: true, meta: { changes: 1 }, mutated: true };
    }

    if (sql.startsWith('INSERT INTO rooms')) {
      const [
        id,
        name,
        description,
        icon,
        icon_color,
        code,
        creator_id,
        created_at,
        updated_at,
      ] = bound;
      if (state.rooms.some((r) => r.code === code)) {
        throw new Error('UNIQUE constraint failed: rooms.code');
      }
      state.rooms.push({
        id,
        name,
        description,
        icon: icon ?? null,
        icon_color: icon_color ?? null,
        code,
        creator_id,
        created_at,
        updated_at,
      });
      return { success: true, mutated: true };
    }
    if (sql.startsWith('UPDATE rooms SET icon = ?')) {
      const [icon, icon_color, updated_at, roomId] = bound;
      const r = state.rooms.find((rm) => rm.id === roomId);
      if (r) {
        r.icon = icon ?? null;
        r.icon_color = icon_color ?? null;
        r.updated_at = updated_at;
      }
      return { success: true, mutated: true };
    }
    if (sql.startsWith('UPDATE rooms SET code = ?')) {
      const [code, updated_at, roomId] = bound;
      if (state.rooms.some((r) => r.code === code && r.id !== roomId)) {
        throw new Error('UNIQUE constraint failed: rooms.code');
      }
      const r = state.rooms.find((rm) => rm.id === roomId);
      if (r) {
        r.code = code;
        r.updated_at = updated_at;
      }
      return { success: true, mutated: true };
    }
    if (sql.startsWith('UPDATE rooms SET creator_id = ?')) {
      const [creator_id, updated_at, roomId] = bound;
      const r = state.rooms.find((rm) => rm.id === roomId);
      if (r) {
        r.creator_id = creator_id;
        r.updated_at = updated_at;
      }
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM rooms WHERE id = ?')) {
      state.rooms = state.rooms.filter((r) => r.id !== bound[0]);
      return { success: true, mutated: true };
    }

    if (sql.startsWith('INSERT INTO room_members')) {
      if (sql.includes("'creator', 'accepted'")) {
        const [room_id, user_id, joined_at, accepted_at] = bound;
        state.room_members.push({
          room_id,
          user_id,
          role: 'creator',
          status: 'accepted',
          onboarding_completed: 1,
          joined_at,
          accepted_at,
        });
      } else {
        const [room_id, user_id, joined_at] = bound;
        state.room_members.push({
          room_id,
          user_id,
          role: 'member',
          status: 'pending',
          onboarding_completed: 0,
          joined_at,
          accepted_at: null,
        });
      }
      return { success: true, mutated: true };
    }
    if (sql.startsWith('UPDATE room_members SET status = ')) {
      const requirePending = sql.includes("AND status = 'pending'");
      const requireStatusParam = sql.includes('AND status = ?');
      if (sql.includes("SET status = 'accepted'")) {
        const [accepted_at, room_id, user_id, expectedStatus] = bound;
        const m = state.room_members.find(
          (row) =>
            row.room_id === room_id &&
            row.user_id === user_id &&
            (!requirePending || row.status === 'pending') &&
            (!requireStatusParam || row.status === expectedStatus)
        );
        if (!m) {
          return { success: true, meta: { changes: 0 }, mutated: false };
        }
        m.status = 'accepted';
        m.accepted_at = accepted_at;
        m.onboarding_completed = 0;
        return { success: true, meta: { changes: 1 }, mutated: true };
      } else if (sql.includes("SET status = 'rejected'")) {
        const [room_id, user_id] = bound;
        const m = state.room_members.find(
          (row) =>
            row.room_id === room_id &&
            row.user_id === user_id &&
            (!requirePending || row.status === 'pending')
        );
        if (!m) {
          return { success: true, meta: { changes: 0 }, mutated: false };
        }
        m.status = 'rejected';
        m.accepted_at = null;
        return { success: true, meta: { changes: 1 }, mutated: true };
      } else if (sql.includes("SET status = 'blocked'")) {
        const [room_id, user_id] = bound;
        const requireRejected = sql.includes("AND status = 'rejected'");
        const m = state.room_members.find(
          (row) =>
            row.room_id === room_id &&
            row.user_id === user_id &&
            (!requireRejected || row.status === 'rejected')
        );
        if (!m) {
          return { success: true, meta: { changes: 0 }, mutated: false };
        }
        m.status = 'blocked';
        m.accepted_at = null;
        return { success: true, meta: { changes: 1 }, mutated: true };
      } else if (sql.includes("SET status = 'pending'")) {
        const [joined_at, room_id, user_id] = bound;
        const m = state.room_members.find(
          (row) => row.room_id === room_id && row.user_id === user_id
        );
        if (m) {
          m.status = 'pending';
          m.role = 'member';
          m.onboarding_completed = 0;
          m.joined_at = joined_at;
          m.accepted_at = null;
        }
      }
      return { success: true, meta: { changes: 1 }, mutated: true };
    }
    if (sql.startsWith('UPDATE room_members SET onboarding_completed = 1')) {
      const [room_id, user_id] = bound;
      const m = state.room_members.find(
        (row) => row.room_id === room_id && row.user_id === user_id
      );
      if (m) m.onboarding_completed = 1;
      return { success: true, mutated: true };
    }
    if (sql.startsWith("UPDATE room_members SET role = 'creator'")) {
      const [room_id, user_id] = bound;
      const m = state.room_members.find(
        (row) => row.room_id === room_id && row.user_id === user_id
      );
      if (m) m.role = 'creator';
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_members WHERE room_id = ? AND user_id = ?')) {
      const requireStatus = sql.includes('AND status = ?');
      const before = state.room_members.length;
      state.room_members = state.room_members.filter(
        (m) =>
          !(
            m.room_id === bound[0] &&
            m.user_id === bound[1] &&
            (!requireStatus || m.status === bound[2])
          )
      );
      const changes = before - state.room_members.length;
      return { success: true, meta: { changes }, mutated: changes > 0 };
    }
    if (sql.startsWith('DELETE FROM room_members WHERE room_id = ?')) {
      state.room_members = state.room_members.filter((m) => m.room_id !== bound[0]);
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_members WHERE user_id = ?')) {
      state.room_members = state.room_members.filter((m) => m.user_id !== bound[0]);
      return { success: true, mutated: true };
    }

    if (sql.startsWith('DELETE FROM room_subject_inheritances WHERE room_id = ? AND viewer_user_id = ?')) {
      state.room_subject_inheritances = state.room_subject_inheritances.filter(
        (i) => !(i.room_id === bound[0] && i.viewer_user_id === bound[1])
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_subject_inheritances WHERE room_id = ? AND')) {
      if (
        sql.includes('AND EXISTS') &&
        !state.room_members.some(
          (m) => m.room_id === bound[3] && m.user_id === bound[4] && m.status === bound[5]
        )
      ) {
        return { success: true, mutated: false };
      }
      state.room_subject_inheritances = state.room_subject_inheritances.filter(
        (i) =>
          !(
            i.room_id === bound[0] &&
            (i.viewer_user_id === bound[1] || i.source_user_id === bound[2])
          )
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_subject_inheritances WHERE room_id = ?')) {
      state.room_subject_inheritances = state.room_subject_inheritances.filter(
        (i) => i.room_id !== bound[0]
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_subject_inheritances WHERE viewer_user_id = ?')) {
      state.room_subject_inheritances = state.room_subject_inheritances.filter(
        (i) => !(i.viewer_user_id === bound[0] || i.source_user_id === bound[1])
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('INSERT INTO room_subject_inheritances')) {
      const [
        id,
        room_id,
        viewer_user_id,
        source_user_id,
        source_subject_id,
        source_subject_name,
        local_subject_id,
        sessions_since_ms,
        created_at,
      ] = bound;
      state.room_subject_inheritances.push({
        id,
        room_id,
        viewer_user_id,
        source_user_id,
        source_subject_id,
        source_subject_name,
        local_subject_id,
        sessions_since_ms: sessions_since_ms ?? null,
        created_at,
      });
      return { success: true, mutated: true };
    }

    if (sql.startsWith('DELETE FROM room_status_inheritances WHERE room_id = ? AND viewer_user_id = ?')) {
      state.room_status_inheritances = state.room_status_inheritances.filter(
        (i) => !(i.room_id === bound[0] && i.viewer_user_id === bound[1])
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_status_inheritances WHERE room_id = ? AND')) {
      if (
        sql.includes('AND EXISTS') &&
        !state.room_members.some(
          (m) => m.room_id === bound[3] && m.user_id === bound[4] && m.status === bound[5]
        )
      ) {
        return { success: true, mutated: false };
      }
      state.room_status_inheritances = state.room_status_inheritances.filter(
        (i) =>
          !(
            i.room_id === bound[0] &&
            (i.viewer_user_id === bound[1] || i.source_user_id === bound[2])
          )
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_status_inheritances WHERE room_id = ?')) {
      state.room_status_inheritances = state.room_status_inheritances.filter(
        (i) => i.room_id !== bound[0]
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_status_inheritances WHERE viewer_user_id = ?')) {
      state.room_status_inheritances = state.room_status_inheritances.filter(
        (i) => !(i.viewer_user_id === bound[0] || i.source_user_id === bound[1])
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('INSERT INTO room_status_inheritances')) {
      const [
        id,
        room_id,
        viewer_user_id,
        source_user_id,
        source_status_id,
        source_status_label,
        local_status_id,
        created_at,
      ] = bound;
      state.room_status_inheritances.push({
        id,
        room_id,
        viewer_user_id,
        source_user_id,
        source_status_id,
        source_status_label,
        local_status_id,
        created_at,
      });
      return { success: true, mutated: true };
    }

    if (sql.startsWith('INSERT INTO room_member_preferences')) {
      const [
        room_id,
        viewer_user_id,
        target_user_id,
        is_muted,
        is_trusted,
        trust_pattern_json,
        sessions_since_ms,
        updated_at,
      ] = bound;
      const existing = state.room_member_preferences.find(
        (p) =>
          p.room_id === room_id &&
          p.viewer_user_id === viewer_user_id &&
          p.target_user_id === target_user_id
      );
      if (existing) {
        existing.is_muted = is_muted;
        existing.is_trusted = is_trusted;
        existing.trust_pattern_json = trust_pattern_json;
        existing.sessions_since_ms = sessions_since_ms ?? null;
        existing.updated_at = updated_at;
      } else {
        state.room_member_preferences.push({
          room_id,
          viewer_user_id,
          target_user_id,
          is_muted,
          is_trusted,
          trust_pattern_json,
          sessions_since_ms: sessions_since_ms ?? null,
          updated_at,
        });
      }
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_member_preferences WHERE room_id = ? AND')) {
      if (
        sql.includes('AND EXISTS') &&
        !state.room_members.some(
          (m) => m.room_id === bound[3] && m.user_id === bound[4] && m.status === bound[5]
        )
      ) {
        return { success: true, mutated: false };
      }
      state.room_member_preferences = state.room_member_preferences.filter(
        (p) =>
          !(
            p.room_id === bound[0] &&
            (p.viewer_user_id === bound[1] || p.target_user_id === bound[2])
          )
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_member_preferences WHERE room_id = ?')) {
      state.room_member_preferences = state.room_member_preferences.filter(
        (p) => p.room_id !== bound[0]
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_member_preferences WHERE viewer_user_id = ?')) {
      state.room_member_preferences = state.room_member_preferences.filter(
        (p) => !(p.viewer_user_id === bound[0] || p.target_user_id === bound[1])
      );
      return { success: true, mutated: true };
    }

    if (sql.startsWith('DELETE FROM room_suggestion_states WHERE room_id = ? AND viewer_user_id = ?')) {
      const [room_id, viewer_user_id, source_user_id, source_session_id] = bound;
      state.room_suggestion_states = state.room_suggestion_states.filter(
        (s) =>
          !(
            s.room_id === room_id &&
            s.viewer_user_id === viewer_user_id &&
            s.source_user_id === source_user_id &&
            s.source_session_id === source_session_id
          )
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_suggestion_states WHERE room_id = ? AND')) {
      if (
        sql.includes('AND EXISTS') &&
        !state.room_members.some(
          (m) => m.room_id === bound[3] && m.user_id === bound[4] && m.status === bound[5]
        )
      ) {
        return { success: true, mutated: false };
      }
      state.room_suggestion_states = state.room_suggestion_states.filter(
        (s) =>
          !(
            s.room_id === bound[0] &&
            (s.viewer_user_id === bound[1] || s.source_user_id === bound[2])
          )
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_suggestion_states WHERE room_id = ?')) {
      state.room_suggestion_states = state.room_suggestion_states.filter(
        (s) => s.room_id !== bound[0]
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('DELETE FROM room_suggestion_states WHERE viewer_user_id = ?')) {
      state.room_suggestion_states = state.room_suggestion_states.filter(
        (s) => !(s.viewer_user_id === bound[0] || s.source_user_id === bound[1])
      );
      return { success: true, mutated: true };
    }
    if (sql.startsWith('INSERT INTO room_suggestion_states')) {
      const [
        room_id,
        viewer_user_id,
        source_user_id,
        source_session_id,
        status,
        viewer_session_id,
        accepted_fingerprint,
        updated_at,
      ] = bound;
      const existing = state.room_suggestion_states.find(
        (s) =>
          s.room_id === room_id &&
          s.viewer_user_id === viewer_user_id &&
          s.source_user_id === source_user_id &&
          s.source_session_id === source_session_id
      );
      if (existing) {
        existing.status = status;
        if (viewer_session_id) existing.viewer_session_id = viewer_session_id;
        existing.accepted_fingerprint = accepted_fingerprint;
        existing.updated_at = updated_at;
      } else {
        state.room_suggestion_states.push({
          room_id,
          viewer_user_id,
          source_user_id,
          source_session_id,
          status,
          viewer_session_id,
          accepted_fingerprint,
          updated_at,
        });
      }
      return { success: true, mutated: true };
    }

    return { success: true, mutated: false };
  };

  const makeStmt = (sql, bound = []) => ({
    _sql: sql,
    _bound: bound,
    bind(...values) {
      return makeStmt(sql, values);
    },
    first() {
      return execFirst(sql, bound);
    },
    all() {
      return execAll(sql, bound);
    },
    async run() {
      await ensureLoaded();
      const res = applyMutation(sql, bound);
      if (res.mutated) await persist();
      return { success: res.success, meta: res.meta };
    },
  });

  return {
    prepare: (sql) => makeStmt(sql),
    async batch(statements) {
      await ensureLoaded();
      const results = [];
      let anyMutated = false;
      for (const stmt of statements) {
        const res = applyMutation(stmt._sql, stmt._bound);
        if (res.mutated) anyMutated = true;
        results.push({ success: res.success, meta: res.meta });
      }
      if (anyMutated) await persist();
      return results;
    },
  };
}

export async function loadDevVars(rootDir = ROOT_DIR) {
  const varsPath = path.resolve(rootDir, '.dev.vars');
  const vars = {};
  try {
    const raw = await fs.readFile(varsPath, 'utf8');
    for (const rawLine of raw.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      vars[key] = val;
    }
  } catch {
    // .dev.vars optional
  }
  return vars;
}

export function createDistAssetsFetcher(distDir = DIST_DIR) {
  return {
    async fetch(request) {
      const url = new URL(request.url);
      let decodedPath;
      try {
        decodedPath = decodeURIComponent(url.pathname);
      } catch {
        return new Response('Bad Request', { status: 400 });
      }

      const cleanRel = decodedPath.replace(/^\/+/, '');
      if (cleanRel === '_headers' || cleanRel.split('/').some((s) => s.startsWith('.'))) {
        return new Response('Not Found', { status: 404 });
      }

      let targetPath = path.resolve(distDir, cleanRel || 'index.html');
      if (targetPath !== distDir && !targetPath.startsWith(distDir + path.sep)) {
        return new Response('Forbidden', { status: 403 });
      }

      try {
        let stat = await fs.stat(targetPath);
        if (stat.isDirectory()) {
          targetPath = path.join(targetPath, 'index.html');
          stat = await fs.stat(targetPath);
        }
      } catch {
        targetPath = path.join(distDir, 'index.html');
      }

      try {
        const [realDistDir, realTargetPath] = await Promise.all([
          fs.realpath(distDir),
          fs.realpath(targetPath),
        ]);
        if (
          realTargetPath !== realDistDir &&
          !realTargetPath.startsWith(realDistDir + path.sep)
        ) {
          return new Response('Forbidden', { status: 403 });
        }
        const content = await fs.readFile(realTargetPath);
        const ext = path.extname(realTargetPath).toLowerCase();
        return new Response(content, {
          status: 200,
          headers: {
            'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          },
        });
      } catch {
        return new Response(
          'Frontend build not found in dist/. Run "npm run build" first.',
          { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }
        );
      }
    },
  };
}

export async function loadCompiledWorker(rootDir = ROOT_DIR) {
  const entry = path.resolve(rootDir, 'worker', 'index.ts');
  const outDir = path.resolve(rootDir, '.wrangler');
  const outFile = path.resolve(outDir, 'local-cloud-worker.mjs');
  await fs.mkdir(outDir, { recursive: true });

  await esbuild.build({
    entryPoints: [entry],
    outfile: outFile,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    target: 'es2022',
    mainFields: ['module', 'main'],
  });

  const modUrl = `${pathToFileURL(outFile).href}?t=${Date.now()}`;
  const mod = await import(modUrl);
  return mod.default;
}

function readNodeRequestBody(req, maxBytes = MAX_BACKUP_BYTES) {
  const lenHeader = req?.headers?.['content-length'];
  if (lenHeader !== undefined) {
    const declared = Number(lenHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      return Promise.reject(new PreviewPayloadTooLargeError());
    }
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        settled = true;
        req.destroy();
        reject(new PreviewPayloadTooLargeError());
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!settled) {
        settled = true;
        resolve(Buffer.concat(chunks));
      }
    });
    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

export async function createLocalCloudPreviewServer(options = {}) {
  const rootDir = options.rootDir ?? ROOT_DIR;
  const distDir = options.distDir ?? path.resolve(rootDir, 'dist');
  const dbFilePath =
    options.dbFilePath ?? path.resolve(rootDir, '.wrangler', 'local-cloud-db.json');

  const devVars = await loadDevVars(rootDir);
  const authSecret =
    options.authSecret ??
    process.env.AUTH_SECRET ??
    devVars.AUTH_SECRET ??
    '';

  const worker = options.worker ?? (await loadCompiledWorker(rootDir));
  const db = createLocalFileD1(dbFilePath);
  const assets = createDistAssetsFetcher(distDir);
  const env = {
    DB: db,
    ASSETS: assets,
    AUTH_SECRET: authSecret,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID ?? devVars.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET:
      process.env.GOOGLE_CLIENT_SECRET ?? devVars.GOOGLE_CLIENT_SECRET,
    DISCORD_FEEDBACK_WEBHOOK:
      process.env.DISCORD_FEEDBACK_WEBHOOK ?? devVars.DISCORD_FEEDBACK_WEBHOOK,
    VAPID_PUBLIC_KEY: process.env.VAPID_PUBLIC_KEY ?? devVars.VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY ?? devVars.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: process.env.VAPID_SUBJECT ?? devVars.VAPID_SUBJECT,
  };

  const boundHost = options.host ?? HOST;
  const server = http.createServer(async (req, res) => {
    try {
      if (!isAllowedPreviewHostHeader(req.headers.host, boundHost)) {
        res.statusCode = 403;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.end('Forbidden host');
        return;
      }

      const host = req.headers.host || `${boundHost}:${PORT}`;
      const rawReqUrl =
        typeof req.url === 'string' && req.url.startsWith('/') ? req.url : '/';
      const fullUrl = `http://${host}${rawReqUrl}`;
      const method = (req.method || 'GET').toUpperCase();
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (Array.isArray(v)) {
          for (const item of v) headers.append(k, item);
        } else if (typeof v === 'string') {
          headers.set(k, v);
        }
      }

      let body;
      if (method !== 'GET' && method !== 'HEAD') {
        try {
          body = await readNodeRequestBody(req);
        } catch (err) {
          if (err instanceof PreviewPayloadTooLargeError) {
            res.statusCode = 413;
            res.setHeader('Content-Type', 'text/plain; charset=utf-8');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.end('Payload too large');
            return;
          }
          throw err;
        }
      }

      const webReq = new Request(fullUrl, { method, headers, body });
      const webRes = await worker.fetch(webReq, env);

      res.statusCode = webRes.status;
      const setCookies =
        typeof webRes.headers.getSetCookie === 'function'
          ? webRes.headers.getSetCookie()
          : [];
      for (const [k, v] of webRes.headers.entries()) {
        if (k.toLowerCase() === 'set-cookie') continue;
        res.setHeader(k, v);
      }
      if (setCookies.length > 0) {
        res.setHeader('Set-Cookie', setCookies);
      }

      const arrayBuf = await webRes.arrayBuffer();
      res.end(Buffer.from(arrayBuf));
    } catch {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('X-Content-Type-Options', 'nosniff');
      }
      if (!res.writableEnded) {
        res.end('Internal Server Error');
      }
    }
  });

  return { server, env, dbFilePath };
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const { server, env, dbFilePath } = await createLocalCloudPreviewServer();
  if (!env.AUTH_SECRET || env.AUTH_SECRET.trim().length < 32) {
    console.warn(
      '[preview:cloud] Warning: AUTH_SECRET in .dev.vars is missing or shorter than 32 characters.'
    );
  }
  server.listen(PORT, HOST, () => {
    console.log(`Dayroll local cloud preview running at http://${HOST}:${PORT}`);
    console.log(`Local D1 JSON store: ${dbFilePath}`);
    console.log('Serving Worker + Auth + Cloud Sync + Rooms on Node ' + process.version);
  });
}
