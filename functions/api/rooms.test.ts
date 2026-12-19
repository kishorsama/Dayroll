import { webcrypto } from 'node:crypto';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  createSessionCookieHeader,
  ensureUsersTable,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from './auth';
import { handleRoomsRequest } from './rooms';
import { cleanupUserRoomsOnAccountDelete, ensureRoomsTables } from './roomsSchema';
import * as webPush from './webPush';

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

interface MockUser {
  id: string;
  username: string;
  display_name: string;
  email: string | null;
  password_hash: string | null;
}

interface MockRoom {
  id: string;
  name: string;
  description: string | null;
  icon: string | null;
  icon_color: string | null;
  code: string;
  creator_id: string;
  created_at: string;
  updated_at: string;
}

interface MockMember {
  room_id: string;
  user_id: string;
  role: string;
  status: string;
  onboarding_completed: number;
  joined_at: string;
  accepted_at: string | null;
}

interface MockPref {
  room_id: string;
  viewer_user_id: string;
  target_user_id: string;
  is_muted: number;
  is_trusted: number;
  trust_pattern_json: string | null;
  sessions_since_ms: number | null;
  updated_at: string;
}

interface MockInheritance {
  id: string;
  room_id: string;
  viewer_user_id: string;
  source_user_id: string;
  source_subject_id: string;
  source_subject_name: string;
  local_subject_id: string;
  sessions_since_ms: number | null;
  created_at: string;
}

interface MockStatusInheritance {
  id: string;
  room_id: string;
  viewer_user_id: string;
  source_user_id: string;
  source_status_id: string;
  source_status_label: string;
  local_status_id: string;
  created_at: string;
}

interface MockSuggestionState {
  room_id: string;
  viewer_user_id: string;
  source_user_id: string;
  source_session_id: string;
  status: string;
  viewer_session_id: string | null;
  accepted_fingerprint: string | null;
  updated_at: string;
}

function createMockRoomsD1(): D1DatabaseLike & {
  seedUser: (id: string, username: string, displayName: string) => void;
  setAttendance: (userId: string, payload: Record<string, unknown>) => void;
  setAvatarUpdatedAt: (userId: string, updatedAt: string | null) => void;
  getRoomsCount: () => number;
} {
  const users = new Map<string, MockUser>();
  const userAvatars = new Map<string, string>();
  const authSessions = new Map<
    string,
    { id: string; user_id: string; expires_at: number; created_at: string }
  >();
  const rateLimits = new Map<
    string,
    { key: string; attempts: number; window_start: number; blocked_until: number }
  >();
  const attendance = new Map<string, { payload: string; updated_at: string }>();
  const rooms = new Map<string, MockRoom>();
  const members: MockMember[] = [];
  const prefs: MockPref[] = [];
  const inheritances: MockInheritance[] = [];
  const statusInheritances: MockStatusInheritance[] = [];
  const suggestionStates: MockSuggestionState[] = [];

  const makeStmt = (
    query: string,
    bound: unknown[] = []
  ): D1PreparedStatementLike => ({
    bind(...values: unknown[]) {
      return makeStmt(query, values);
    },
    async first<T>() {
      if (query.includes('FROM auth_sessions s')) {
        const [sid, uid] = bound as [string, string];
        const sess = authSessions.get(sid);
        if (!sess || sess.user_id !== uid) return null;
        const u = users.get(uid);
        if (!u) return null;
        return {
          id: u.id,
          username: u.username,
          email: u.email,
          display_name: u.display_name,
          password_hash: u.password_hash,
          avatar_updated_at: null,
          expires_at: sess.expires_at,
        } as unknown as T;
      }
      if (query.includes('FROM auth_rate_limits')) {
        return (rateLimits.get(String(bound[0] ?? '')) ?? null) as T | null;
      }
      if (query.includes('FROM rooms WHERE code = ?')) {
        const code = String(bound[0] ?? '');
        for (const r of rooms.values()) {
          if (r.code === code) return r as unknown as T;
        }
        return null;
      }
      if (query.includes('FROM rooms WHERE id = ?')) {
        return (rooms.get(String(bound[0] ?? '')) ?? null) as T | null;
      }
      if (query.includes('SELECT COUNT(*) AS cnt FROM room_members')) {
        const roomId = String(bound[0] ?? '');
        const wantStatus = query.includes("status = 'pending'") ? 'pending' : 'accepted';
        const cnt = members.filter(
          (m) => m.room_id === roomId && m.status === wantStatus
        ).length;
        return { cnt } as unknown as T;
      }
      if (query.includes('SELECT COUNT(*) AS cnt FROM room_subject_inheritances')) {
        const [roomId, viewerId] = bound as [string, string];
        const cnt = inheritances.filter(
          (i) => i.room_id === roomId && i.viewer_user_id === viewerId
        ).length;
        return { cnt } as unknown as T;
      }
      if (
        query.includes('FROM room_members') &&
        query.includes("AND status = 'accepted'") &&
        query.includes('LIMIT 1')
      ) {
        const [roomId, excludeUserId] = bound as [string, string];
        const found = members.find(
          (m) =>
            m.room_id === roomId &&
            m.user_id !== excludeUserId &&
            m.status === 'accepted'
        );
        return (found ? { user_id: found.user_id } : null) as T | null;
      }
      if (
        query.includes('FROM room_members WHERE room_id = ? AND user_id = ?')
      ) {
        const [roomId, userId] = bound as [string, string];
        const found = members.find(
          (m) =>
            m.room_id === roomId &&
            m.user_id === userId &&
            (!query.includes("status = 'accepted'") || m.status === 'accepted')
        );
        return (found ?? null) as T | null;
      }
      if (query.includes('FROM room_member_preferences')) {
        const [roomId, viewerId, targetId] = bound as [string, string, string];
        const found = prefs.find(
          (p) =>
            p.room_id === roomId &&
            p.viewer_user_id === viewerId &&
            p.target_user_id === targetId
        );
        return (found ?? null) as T | null;
      }
      if (query.includes('FROM users u') && query.includes('WHERE u.id = ?')) {
        const userId = String(bound[0] ?? '');
        const u = users.get(userId);
        if (!u) return null;
        const att = attendance.get(userId);
        return {
          id: u.id,
          username: u.username,
          display_name: u.display_name,
          avatar_updated_at: userAvatars.get(u.id) ?? null,
          attendance_payload: att?.payload ?? null,
        } as unknown as T;
      }
      return null;
    },
    async all<T>() {
      if (query.includes('SELECT id FROM rooms WHERE creator_id = ?')) {
        const creatorId = String(bound[0] ?? '');
        return {
          results: Array.from(rooms.values())
            .filter((r) => r.creator_id === creatorId)
            .map((r) => ({ id: r.id })) as unknown as T[],
        };
      }
      if (query.includes('FROM room_members m') && query.includes('JOIN rooms r')) {
        const userId = String(bound[0] ?? '');
        const allowedStatuses = query.includes("IN ('accepted', 'pending')")
          ? new Set(['accepted', 'pending'])
          : new Set(['accepted']);
        const res = members
          .filter((m) => m.user_id === userId && allowedStatuses.has(m.status))
          .map((m) => {
            const r = rooms.get(m.room_id)!;
            return {
              ...r,
              role: m.role,
              membership_status: m.status,
              onboarding_completed: m.onboarding_completed,
              joined_at: m.joined_at,
            };
          });
        return { results: res as unknown as T[] };
      }
      if (
        query.includes('FROM room_members m') &&
        query.includes('JOIN users u') &&
        query.includes("m.status = 'rejected'")
      ) {
        const roomId = String(bound[0] ?? '');
        const limit = Number.isFinite(Number(bound[1])) ? Math.max(0, Number(bound[1])) : 101;
        const res = members
          .filter((m) => m.room_id === roomId && m.status === 'rejected')
          .sort((a, b) => String(b.joined_at).localeCompare(String(a.joined_at)))
          .slice(0, limit)
          .map((m) => {
            const u = users.get(m.user_id)!;
            return {
              user_id: m.user_id,
              joined_at: m.joined_at,
              username: u.username,
              display_name: u.display_name,
            };
          });
        return { results: res as unknown as T[] };
      }
      if (query.includes('FROM room_members m') && query.includes('JOIN users u')) {
        const roomId = String(bound[0] ?? '');
        const includePending =
          query.includes('? = 1') && Number(bound[1]) === 1;
        const res = members
          .filter(
            (m) =>
              m.room_id === roomId &&
              (m.status === 'accepted' || (includePending && m.status === 'pending'))
          )
          .map((m) => {
            const u = users.get(m.user_id)!;
            const att = attendance.get(m.user_id);
            if (query.includes('subjects_json') && query.includes('statuses_json')) {
              const parsed = att?.payload
                ? (JSON.parse(att.payload) as {
                    subjects?: unknown[];
                    statuses?: unknown[];
                  })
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
                avatar_updated_at: userAvatars.get(m.user_id) ?? null,
                subjects_json: Array.isArray(parsed?.subjects)
                  ? JSON.stringify(parsed.subjects)
                  : null,
                statuses_json: Array.isArray(parsed?.statuses)
                  ? JSON.stringify(parsed.statuses)
                  : null,
              };
            }
            return {
              user_id: m.user_id,
              role: m.role,
              status: m.status,
              onboarding_completed: m.onboarding_completed,
              joined_at: m.joined_at,
              accepted_at: m.accepted_at,
              username: u.username,
              display_name: u.display_name,
              avatar_updated_at: userAvatars.get(m.user_id) ?? null,
              attendance_payload: att?.payload ?? null,
            };
          });
        return { results: res as unknown as T[] };
      }
      if (query.includes('SELECT user_id FROM room_members')) {
        const roomId = String(bound[0] ?? '');
        return {
          results: members
            .filter((m) => m.room_id === roomId && m.status === 'accepted')
            .map((m) => ({ user_id: m.user_id })) as unknown as T[],
        };
      }
      if (query.includes('SELECT room_id FROM room_members')) {
        const userId = String(bound[0] ?? '');
        return {
          results: members
            .filter((m) => m.user_id === userId && m.status === 'accepted')
            .map((m) => ({ room_id: m.room_id })) as unknown as T[],
        };
      }
      if (query.includes('FROM room_member_preferences')) {
        if (query.includes('WHERE room_id = ? AND viewer_user_id = ?')) {
          const [roomId, viewerId] = bound as [string, string];
          return {
            results: prefs.filter(
              (p) => p.room_id === roomId && p.viewer_user_id === viewerId
            ) as unknown as T[],
          };
        }
        const viewerId = String(bound[0] ?? '');
        return {
          results: prefs.filter((p) => p.viewer_user_id === viewerId) as unknown as T[],
        };
      }
      if (query.includes('FROM room_subject_inheritances')) {
        if (query.includes('WHERE room_id = ? AND viewer_user_id = ?')) {
          const [roomId, viewerId] = bound as [string, string];
          return {
            results: inheritances.filter(
              (i) => i.room_id === roomId && i.viewer_user_id === viewerId
            ) as unknown as T[],
          };
        }
        const viewerId = String(bound[0] ?? '');
        return {
          results: inheritances.filter(
            (i) => i.viewer_user_id === viewerId
          ) as unknown as T[],
        };
      }
      if (query.includes('FROM room_status_inheritances')) {
        if (query.includes('WHERE room_id = ? AND viewer_user_id = ?')) {
          const [roomId, viewerId] = bound as [string, string];
          return {
            results: statusInheritances.filter(
              (i) => i.room_id === roomId && i.viewer_user_id === viewerId
            ) as unknown as T[],
          };
        }
        const viewerId = String(bound[0] ?? '');
        return {
          results: statusInheritances.filter(
            (i) => i.viewer_user_id === viewerId
          ) as unknown as T[],
        };
      }
      if (query.includes('FROM room_suggestion_states')) {
        const viewerId = String(bound[0] ?? '');
        return {
          results: suggestionStates.filter(
            (s) => s.viewer_user_id === viewerId
          ) as unknown as T[],
        };
      }
      return { results: [] };
    },
    async run() {
      if (query.includes('INSERT INTO auth_sessions')) {
        const [id, userId, expiresAt, createdAt] = bound as [
          string,
          string,
          number,
          string,
        ];
        authSessions.set(id, {
          id,
          user_id: userId,
          expires_at: expiresAt,
          created_at: createdAt,
        });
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
        let attempts = 1;
        let windowStart = nowSec;
        let blockedUntil = immediateBlock;
        if (existing && nowSec - existing.window_start < windowSeconds) {
          attempts = existing.attempts + 1;
          windowStart = existing.window_start;
          blockedUntil =
            attempts >= maxAttempts
              ? Math.max(existing.blocked_until, blockUntil)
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
      if (query.includes('DELETE FROM auth_rate_limits WHERE key = ?')) {
        rateLimits.delete(String(bound[0] ?? ''));
        return { success: true };
      }
      if (query.includes('INSERT INTO rooms')) {
        const [
          id,
          name,
          description,
          icon,
          iconColor,
          code,
          creatorId,
          createdAt,
          updatedAt,
        ] = bound as [
          string,
          string,
          string | null,
          string | null,
          string | null,
          string,
          string,
          string,
          string,
        ];
        for (const r of rooms.values()) {
          if (r.code === code) throw new Error('UNIQUE constraint failed: rooms.code');
        }
        rooms.set(id, {
          id,
          name,
          description,
          icon: icon ?? null,
          icon_color: iconColor ?? null,
          code,
          creator_id: creatorId,
          created_at: createdAt,
          updated_at: updatedAt,
        });
        return { success: true };
      }
      if (query.includes('UPDATE rooms SET icon = ?')) {
        const [icon, iconColor, updatedAt, roomId] = bound as [
          string | null,
          string | null,
          string,
          string,
        ];
        const r = rooms.get(roomId);
        if (r) {
          r.icon = icon ?? null;
          r.icon_color = iconColor ?? null;
          r.updated_at = updatedAt;
        }
        return { success: true };
      }
      if (query.includes('UPDATE rooms SET code = ?')) {
        const [code, updatedAt, roomId] = bound as [string, string, string];
        const r = rooms.get(roomId);
        if (r) {
          r.code = code;
          r.updated_at = updatedAt;
        }
        return { success: true };
      }
      if (query.includes('UPDATE rooms SET creator_id = ?')) {
        const [creatorId, updatedAt, roomId] = bound as [string, string, string];
        const r = rooms.get(roomId);
        if (r) {
          r.creator_id = creatorId;
          r.updated_at = updatedAt;
        }
        return { success: true };
      }
      if (query.includes('INSERT INTO room_members')) {
        if (query.includes("'creator', 'accepted'")) {
          const [roomId, userId, joinedAt, acceptedAt] = bound as [
            string,
            string,
            string,
            string,
          ];
          members.push({
            room_id: roomId,
            user_id: userId,
            role: 'creator',
            status: 'accepted',
            onboarding_completed: 1,
            joined_at: joinedAt,
            accepted_at: acceptedAt,
          });
        } else {
          const [roomId, userId, joinedAt] = bound as [string, string, string];
          members.push({
            room_id: roomId,
            user_id: userId,
            role: 'member',
            status: 'pending',
            onboarding_completed: 0,
            joined_at: joinedAt,
            accepted_at: null,
          });
        }
        return { success: true };
      }
      if (query.includes("UPDATE room_members") && query.includes("SET status = 'accepted'")) {
        const [acceptedAt, roomId, userId, expectedStatus] = bound as [
          string,
          string,
          string,
          string?
        ];
        const requirePending = query.includes("AND status = 'pending'");
        const requireStatusParam = query.includes('AND status = ?');
        const found = members.find(
          (m) =>
            m.room_id === roomId &&
            m.user_id === userId &&
            (!requirePending || m.status === 'pending') &&
            (!requireStatusParam || m.status === expectedStatus)
        );
        if (!found) return { success: true, meta: { changes: 0 } };
        found.status = 'accepted';
        found.accepted_at = acceptedAt;
        found.onboarding_completed = 0;
        return { success: true, meta: { changes: 1 } };
      }
      if (query.includes("UPDATE room_members") && query.includes("SET status = 'rejected'")) {
        const [roomId, userId] = bound as [string, string];
        const requirePending = query.includes("AND status = 'pending'");
        const found = members.find(
          (m) =>
            m.room_id === roomId &&
            m.user_id === userId &&
            (!requirePending || m.status === 'pending')
        );
        if (!found) return { success: true, meta: { changes: 0 } };
        found.status = 'rejected';
        found.accepted_at = null;
        return { success: true, meta: { changes: 1 } };
      }
      if (query.includes("UPDATE room_members") && query.includes("SET status = 'blocked'")) {
        const [roomId, userId] = bound as [string, string];
        const requireRejected = query.includes("AND status = 'rejected'");
        const found = members.find(
          (m) =>
            m.room_id === roomId &&
            m.user_id === userId &&
            (!requireRejected || m.status === 'rejected')
        );
        if (!found) return { success: true, meta: { changes: 0 } };
        found.status = 'blocked';
        found.accepted_at = null;
        return { success: true, meta: { changes: 1 } };
      }
      if (query.includes("UPDATE room_members") && query.includes("SET status = 'pending'")) {
        const [joinedAt, roomId, userId] = bound as [string, string, string];
        const found = members.find(
          (m) => m.room_id === roomId && m.user_id === userId
        );
        if (found) {
          found.status = 'pending';
          found.joined_at = joinedAt;
          found.accepted_at = null;
          found.onboarding_completed = 0;
        }
        return { success: true };
      }
      if (query.includes('UPDATE room_members SET onboarding_completed = 1')) {
        const [roomId, userId] = bound as [string, string];
        const found = members.find(
          (m) => m.room_id === roomId && m.user_id === userId
        );
        if (found) found.onboarding_completed = 1;
        return { success: true };
      }
      if (query.includes("UPDATE room_members SET role = 'creator'")) {
        const [roomId, userId] = bound as [string, string];
        const found = members.find(
          (m) => m.room_id === roomId && m.user_id === userId
        );
        if (found) found.role = 'creator';
        return { success: true };
      }
      if (query.includes('DELETE FROM room_subject_inheritances WHERE room_id = ? AND viewer_user_id = ?')) {
        const [roomId, viewerId] = bound as [string, string];
        for (let i = inheritances.length - 1; i >= 0; i -= 1) {
          if (
            inheritances[i].room_id === roomId &&
            inheritances[i].viewer_user_id === viewerId
          ) {
            inheritances.splice(i, 1);
          }
        }
        return { success: true };
      }
      if (query.includes('INSERT INTO room_subject_inheritances')) {
        const [
          id,
          roomId,
          viewerId,
          sourceUserId,
          sourceSubjectId,
          sourceSubjectName,
          localSubjectId,
          sessionsSinceMs,
          createdAt,
        ] = bound as [
          string,
          string,
          string,
          string,
          string,
          string,
          string,
          number | null,
          string,
        ];
        inheritances.push({
          id,
          room_id: roomId,
          viewer_user_id: viewerId,
          source_user_id: sourceUserId,
          source_subject_id: sourceSubjectId,
          source_subject_name: sourceSubjectName,
          local_subject_id: localSubjectId,
          sessions_since_ms: sessionsSinceMs ?? null,
          created_at: createdAt,
        });
        return { success: true };
      }
      if (query.includes('DELETE FROM room_status_inheritances WHERE room_id = ? AND viewer_user_id = ?')) {
        const [roomId, viewerId] = bound as [string, string];
        for (let i = statusInheritances.length - 1; i >= 0; i -= 1) {
          if (
            statusInheritances[i].room_id === roomId &&
            statusInheritances[i].viewer_user_id === viewerId
          ) {
            statusInheritances.splice(i, 1);
          }
        }
        return { success: true };
      }
      if (query.includes('INSERT INTO room_status_inheritances')) {
        const [
          id,
          roomId,
          viewerId,
          sourceUserId,
          sourceStatusId,
          sourceStatusLabel,
          localStatusId,
          createdAt,
        ] = bound as [string, string, string, string, string, string, string, string];
        statusInheritances.push({
          id,
          room_id: roomId,
          viewer_user_id: viewerId,
          source_user_id: sourceUserId,
          source_status_id: sourceStatusId,
          source_status_label: sourceStatusLabel,
          local_status_id: localStatusId,
          created_at: createdAt,
        });
        return { success: true };
      }
      if (query.includes('INSERT INTO room_member_preferences')) {
        const [
          roomId,
          viewerId,
          targetId,
          isMuted,
          isTrusted,
          trustPatternJson,
          sessionsSinceMs,
          updatedAt,
        ] = bound as [
          string,
          string,
          string,
          number,
          number,
          string | null,
          number | null,
          string,
        ];
        const existing = prefs.find(
          (p) =>
            p.room_id === roomId &&
            p.viewer_user_id === viewerId &&
            p.target_user_id === targetId
        );
        if (existing) {
          existing.is_muted = isMuted;
          existing.is_trusted = isTrusted;
          existing.trust_pattern_json = trustPatternJson;
          existing.sessions_since_ms = sessionsSinceMs ?? null;
          existing.updated_at = updatedAt;
        } else {
          prefs.push({
            room_id: roomId,
            viewer_user_id: viewerId,
            target_user_id: targetId,
            is_muted: isMuted,
            is_trusted: isTrusted,
            trust_pattern_json: trustPatternJson,
            sessions_since_ms: sessionsSinceMs ?? null,
            updated_at: updatedAt,
          });
        }
        return { success: true };
      }
      if (
        query.includes('DELETE FROM room_suggestion_states') &&
        query.includes('source_session_id = ?')
      ) {
        const [roomId, viewerId, sourceUserId, sourceSessionId] = bound as [
          string,
          string,
          string,
          string,
        ];
        for (let i = suggestionStates.length - 1; i >= 0; i -= 1) {
          const s = suggestionStates[i];
          if (
            s.room_id === roomId &&
            s.viewer_user_id === viewerId &&
            s.source_user_id === sourceUserId &&
            s.source_session_id === sourceSessionId
          ) {
            suggestionStates.splice(i, 1);
          }
        }
        return { success: true };
      }
      if (query.includes('INSERT INTO room_suggestion_states')) {
        const [
          roomId,
          viewerId,
          sourceUserId,
          sourceSessionId,
          status,
          viewerSessionId,
          fingerprint,
          updatedAt,
        ] = bound as [
          string,
          string,
          string,
          string,
          string,
          string | null,
          string | null,
          string,
        ];
        const existing = suggestionStates.find(
          (s) =>
            s.room_id === roomId &&
            s.viewer_user_id === viewerId &&
            s.source_user_id === sourceUserId &&
            s.source_session_id === sourceSessionId
        );
        if (existing) {
          existing.status = status;
          if (viewerSessionId) existing.viewer_session_id = viewerSessionId;
          existing.accepted_fingerprint = fingerprint;
          existing.updated_at = updatedAt;
        } else {
          suggestionStates.push({
            room_id: roomId,
            viewer_user_id: viewerId,
            source_user_id: sourceUserId,
            source_session_id: sourceSessionId,
            status,
            viewer_session_id: viewerSessionId,
            accepted_fingerprint: fingerprint,
            updated_at: updatedAt,
          });
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM room_suggestion_states WHERE room_id = ? AND')) {
        if (
          query.includes('AND EXISTS') &&
          !members.some(
            (m) => m.room_id === bound[3] && m.user_id === bound[4] && m.status === bound[5]
          )
        ) {
          return { success: true, meta: { changes: 0 } };
        }
        const [roomId, u1] = bound as [string, string];
        for (let i = suggestionStates.length - 1; i >= 0; i -= 1) {
          if (
            suggestionStates[i].room_id === roomId &&
            (suggestionStates[i].viewer_user_id === u1 ||
              suggestionStates[i].source_user_id === u1)
          ) {
            suggestionStates.splice(i, 1);
          }
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM room_status_inheritances WHERE room_id = ? AND')) {
        if (
          query.includes('AND EXISTS') &&
          !members.some(
            (m) => m.room_id === bound[3] && m.user_id === bound[4] && m.status === bound[5]
          )
        ) {
          return { success: true, meta: { changes: 0 } };
        }
        const [roomId, u1] = bound as [string, string];
        for (let i = statusInheritances.length - 1; i >= 0; i -= 1) {
          if (
            statusInheritances[i].room_id === roomId &&
            (statusInheritances[i].viewer_user_id === u1 ||
              statusInheritances[i].source_user_id === u1)
          ) {
            statusInheritances.splice(i, 1);
          }
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM room_subject_inheritances WHERE room_id = ? AND')) {
        if (
          query.includes('AND EXISTS') &&
          !members.some(
            (m) => m.room_id === bound[3] && m.user_id === bound[4] && m.status === bound[5]
          )
        ) {
          return { success: true, meta: { changes: 0 } };
        }
        const [roomId, u1] = bound as [string, string];
        for (let i = inheritances.length - 1; i >= 0; i -= 1) {
          if (
            inheritances[i].room_id === roomId &&
            (inheritances[i].viewer_user_id === u1 ||
              inheritances[i].source_user_id === u1)
          ) {
            inheritances.splice(i, 1);
          }
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM room_member_preferences WHERE room_id = ? AND')) {
        if (
          query.includes('AND EXISTS') &&
          !members.some(
            (m) => m.room_id === bound[3] && m.user_id === bound[4] && m.status === bound[5]
          )
        ) {
          return { success: true, meta: { changes: 0 } };
        }
        const [roomId, u1] = bound as [string, string];
        for (let i = prefs.length - 1; i >= 0; i -= 1) {
          if (
            prefs[i].room_id === roomId &&
            (prefs[i].viewer_user_id === u1 || prefs[i].target_user_id === u1)
          ) {
            prefs.splice(i, 1);
          }
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM room_members WHERE room_id = ? AND user_id = ?')) {
        const [roomId, userId, expectedStatus] = bound as [string, string, string?];
        const requireStatus = query.includes('AND status = ?');
        let changes = 0;
        for (let i = members.length - 1; i >= 0; i -= 1) {
          if (
            members[i].room_id === roomId &&
            members[i].user_id === userId &&
            (!requireStatus || members[i].status === expectedStatus)
          ) {
            members.splice(i, 1);
            changes += 1;
          }
        }
        return { success: true, meta: { changes } };
      }
      if (query.includes('DELETE FROM room_suggestion_states WHERE room_id = ?')) {
        const roomId = String(bound[0] ?? '');
        for (let i = suggestionStates.length - 1; i >= 0; i -= 1) {
          if (suggestionStates[i].room_id === roomId) suggestionStates.splice(i, 1);
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM room_status_inheritances WHERE room_id = ?')) {
        const roomId = String(bound[0] ?? '');
        for (let i = statusInheritances.length - 1; i >= 0; i -= 1) {
          if (statusInheritances[i].room_id === roomId) statusInheritances.splice(i, 1);
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM room_subject_inheritances WHERE room_id = ?')) {
        const roomId = String(bound[0] ?? '');
        for (let i = inheritances.length - 1; i >= 0; i -= 1) {
          if (inheritances[i].room_id === roomId) inheritances.splice(i, 1);
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM room_member_preferences WHERE room_id = ?')) {
        const roomId = String(bound[0] ?? '');
        for (let i = prefs.length - 1; i >= 0; i -= 1) {
          if (prefs[i].room_id === roomId) prefs.splice(i, 1);
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM room_members WHERE room_id = ?')) {
        const roomId = String(bound[0] ?? '');
        for (let i = members.length - 1; i >= 0; i -= 1) {
          if (members[i].room_id === roomId) members.splice(i, 1);
        }
        return { success: true };
      }
      if (query.includes('DELETE FROM rooms WHERE id = ?')) {
        rooms.delete(String(bound[0] ?? ''));
        return { success: true };
      }
      if (query.includes('DELETE FROM room_members WHERE user_id = ?')) {
        const uid = String(bound[0] ?? '');
        for (let i = members.length - 1; i >= 0; i -= 1) {
          if (members[i].user_id === uid) members.splice(i, 1);
        }
        return { success: true };
      }
      return { success: true };
    },
  });

  return {
    prepare: (query: string) => makeStmt(query),
    seedUser(id, username, displayName) {
      users.set(id, {
        id,
        username,
        display_name: displayName,
        email: null,
        password_hash: 'hash',
      });
    },
    setAttendance(userId, payload) {
      attendance.set(userId, {
        payload: JSON.stringify(payload),
        updated_at: new Date().toISOString(),
      });
    },
    setAvatarUpdatedAt(userId, updatedAt) {
      if (updatedAt) {
        userAvatars.set(userId, updatedAt);
      } else {
        userAvatars.delete(userId);
      }
    },
    getRoomsCount() {
      return rooms.size;
    },
  };
}

async function makeCookie(
  db: D1DatabaseLike,
  id: string,
  username: string,
  displayName: string
): Promise<string> {
  const header = await createSessionCookieHeader(
    { id, username, email: null, displayName },
    TEST_SECRET,
    true,
    db
  );
  return header.split(';')[0];
}

function makeSnapshot(
  subjectId: string,
  subjectName: string,
  sessions: Array<{
    id: string;
    date: string;
    start_time: string;
    end_time: string;
    status_id?: string;
    created_at?: number;
    updated_at?: number;
  }>
) {
  return {
    version: 1,
    exported_at: '2026-12-17T00:00:00.000Z',
    subjects: [
      {
        id: subjectId,
        name: subjectName,
        color: '#4285f4',
        disabled_mode: 'none',
        disabled_from: null,
        created_at: 1,
      },
    ],
    statuses: [
      { id: 'st-p', label: 'Present', category: 'ATTENDED', color: '#0b8043', created_at: 1 },
      { id: 'st-a', label: 'Absent', category: 'HELD_NOT_ATTENDED', color: '#c5221f', created_at: 2 },
      { id: 'st-off', label: 'Off', category: 'EXCLUDED', color: '#5f6368', created_at: 3 },
    ],
    slotTypes: [],
    sessions: sessions.map((s) => ({
      id: s.id,
      date: s.date,
      start_time: s.start_time,
      end_time: s.end_time,
      subject_id: subjectId,
      status_id: s.status_id ?? 'st-p',
      points: 1,
      created_at: s.created_at ?? 1,
      updated_at: s.updated_at ?? 100,
    })),
  };
}

describe('Cloudflare D1 /api/rooms handler', () => {
  it('enforces auth, creator-only approval, subject inheritance, mute, trust, stack resolution, and update/delete diffs', async () => {
    const db = createMockRoomsD1();
    await ensureUsersTable(db);
    db.seedUser('u1', 'alice', 'Alice');
    db.seedUser('u2', 'bob', 'Bob');
    db.seedUser('u3', 'carol', 'Carol');

    db.setAttendance(
      'u1',
      makeSnapshot('sub-alice-dbms', 'DBMS', [
        { id: 'a-s1', date: '2026-12-14', start_time: '10:30', end_time: '11:30' },
      ])
    );
    db.setAttendance(
      'u3',
      makeSnapshot('sub-carol-dbms', 'DBMS', [
        { id: 'c-s1', date: '2026-12-14', start_time: '10:30', end_time: '11:30' },
      ])
    );

    const env = { DB: db, AUTH_SECRET: TEST_SECRET };
    const cookieAlice = await makeCookie(db, 'u1', 'alice', 'Alice');
    const cookieBob = await makeCookie(db, 'u2', 'bob', 'Bob');
    const cookieCarol = await makeCookie(db, 'u3', 'carol', 'Carol');

    // Unauthenticated rejected
    const unauth = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`),
      env
    );
    expect(unauth.status).toBe(401);

    // Alice creates room
    const createRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Sem 6 CSE-A' }),
      }),
      env
    );
    expect(createRes.status).toBe(201);
    const { room } = (await createRes.json()) as {
      room: { id: string; code: string };
    };
    expect(room.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

    // Bob and Carol request to join with normalized code
    const joinBob = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: room.code.toLowerCase().replace('-', ' ') }),
      }),
      env
    );
    expect(joinBob.status).toBe(201);

    const joinCarol = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookieCarol, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: room.code }),
      }),
      env
    );
    expect(joinCarol.status).toBe(201);

    // Pending Bob cannot read room details yet
    const bobBlocked = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}`, {
        headers: { Cookie: cookieBob },
      }),
      env
    );
    expect(bobBlocked.status).toBe(403);

    // Alice (creator) accepts Bob
    const acceptBob = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u2`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'accept' }),
      }),
      env
    );
    expect(acceptBob.status).toBe(200);

    // Non-creator Bob CANNOT accept Carol's pending request (creator-only!)
    const bobTriesAcceptCarol = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u3`, {
        method: 'POST',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'accept' }),
      }),
      env
    );
    expect(bobTriesAcceptCarol.status).toBe(403);

    // Non-creator Bob cannot even see pending joinRequests in GET /api/rooms/:id
    const bobDetailRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}`, {
        headers: { Cookie: cookieBob },
      }),
      env
    );
    expect(bobDetailRes.status).toBe(200);
    const bobDetail = (await bobDetailRes.json()) as {
      joinRequests: unknown[];
      room: { onboardingCompleted: boolean };
    };
    expect(bobDetail.joinRequests).toHaveLength(0);
    expect(bobDetail.room.onboardingCompleted).toBe(false);

    // Creator Alice accepts Carol
    const acceptCarol = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u3`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'accept' }),
      }),
      env
    );
    expect(acceptCarol.status).toBe(200);

    // Bob configures inheritance: inherits DBMS from both Alice and Carol -> Bob's local 'loc-dbms'
    const saveInh = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/inheritances`, {
        method: 'PUT',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              sourceUserId: 'u1',
              sourceSubjectId: 'sub-alice-dbms',
              sourceSubjectName: 'DBMS',
              localSubjectId: 'loc-dbms',
            },
            {
              sourceUserId: 'u3',
              sourceSubjectId: 'sub-carol-dbms',
              sourceSubjectName: 'DBMS',
              localSubjectId: 'loc-dbms',
            },
          ],
        }),
      }),
      env
    );
    expect(saveInh.status).toBe(200);

    // Bob's feed now has 2 overlapping suggestions (from Alice and Carol)
    const feed1Res = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieBob } }),
      env
    );
    const feed1 = (await feed1Res.json()) as {
      suggestions: Array<{
        sourceUser: { id: string };
        sourceSessionId: string;
        fingerprint: string;
        kind: string;
      }>;
    };
    expect(feed1.suggestions).toHaveLength(2);

    // Bob mutes Carol -> Carol's suggestions vanish even though DBMS is inherited from Carol!
    const muteCarol = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/members/u3/preferences`, {
        method: 'PUT',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ isMuted: true }),
      }),
      env
    );
    expect(muteCarol.status).toBe(200);

    const feedMutedRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieBob } }),
      env
    );
    const feedMuted = (await feedMutedRes.json()) as {
      suggestions: Array<{ sourceUser: { id: string } }>;
    };
    expect(feedMuted.suggestions.map((s) => s.sourceUser.id)).toEqual(['u1']);

    // Unmute Carol -> both return; Bob marks Alice Trusted with slot pattern
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/members/u3/preferences`, {
        method: 'PUT',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ isMuted: false }),
      }),
      env
    );
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/members/u1/preferences`, {
        method: 'PUT',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          isTrusted: true,
          trustPattern: {
            enabled: true,
            anyDaySlotIds: ['slot-1'],
            weekdaySlots: {},
          },
        }),
      }),
      env
    );

    // Bob uniquely accepts Alice's suggestion and discards Carol's competing one
    const aliceSug = feed1.suggestions.find((s) => s.sourceUser.id === 'u1')!;
    const carolSug = feed1.suggestions.find((s) => s.sourceUser.id === 'u3')!;

    const resolveRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/suggestions/resolve`, {
        method: 'POST',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operations: [
            {
              action: 'accept',
              roomId: room.id,
              sourceUserId: 'u1',
              sourceSessionId: aliceSug.sourceSessionId,
              viewerSessionId: 'bob-sess-1',
              fingerprint: aliceSug.fingerprint,
            },
            {
              action: 'discard',
              roomId: room.id,
              sourceUserId: 'u3',
              sourceSessionId: carolSug.sourceSessionId,
              fingerprint: carolSug.fingerprint,
            },
          ],
        }),
      }),
      env
    );
    expect(resolveRes.status).toBe(200);

    // Feed is now empty
    const feedAfterAccept = (await (
      await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieBob } }),
        env
      )
    ).json()) as { suggestions: unknown[] };
    expect(feedAfterAccept.suggestions).toHaveLength(0);

    // Alice merely switches her own status from Present -> Absent (still held): NO noisy update!
    db.setAttendance(
      'u1',
      makeSnapshot('sub-alice-dbms', 'DBMS', [
        {
          id: 'a-s1',
          date: '2026-12-14',
          start_time: '10:30',
          end_time: '11:30',
          status_id: 'st-a',
        },
      ])
    );
    const feedAfterPersonalStatus = (await (
      await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieBob } }),
        env
      )
    ).json()) as { suggestions: unknown[] };
    expect(feedAfterPersonalStatus.suggestions).toHaveLength(0);

    // Alice changes time to 11:00–12:00 -> lightweight 'update' prompt appears for Bob!
    db.setAttendance(
      'u1',
      makeSnapshot('sub-alice-dbms', 'DBMS', [
        {
          id: 'a-s1',
          date: '2026-12-14',
          start_time: '11:00',
          end_time: '12:00',
          status_id: 'st-p',
        },
      ])
    );
    const feedAfterTimeChange = (await (
      await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieBob } }),
        env
      )
    ).json()) as {
      suggestions: Array<{ kind: string; viewerSessionId: string; start_time: string }>;
    };
    expect(feedAfterTimeChange.suggestions).toHaveLength(1);
    expect(feedAfterTimeChange.suggestions[0]).toMatchObject({
      kind: 'update',
      viewerSessionId: 'bob-sess-1',
      start_time: '11:00',
    });

    // Alice deletes her session -> lightweight 'delete' prompt appears for Bob!
    db.setAttendance('u1', makeSnapshot('sub-alice-dbms', 'DBMS', []));
    const feedAfterDelete = (await (
      await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieBob } }),
        env
      )
    ).json()) as { suggestions: Array<{ kind: string; viewerSessionId: string }> };
    expect(feedAfterDelete.suggestions).toHaveLength(1);
    expect(feedAfterDelete.suggestions[0]).toMatchObject({
      kind: 'delete',
      viewerSessionId: 'bob-sess-1',
      autoAccepted: false,
    });

    // If Alice deletes her account while Bob & Carol are accepted, room ownership promotes cleanly
    await cleanupUserRoomsOnAccountDelete(db, 'u1');
    expect(db.getRoomsCount()).toBe(1);
    const bobList = (await (
      await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms`, { headers: { Cookie: cookieBob } }),
        env
      )
    ).json()) as { rooms: Array<{ role: string }> };
    expect(bobList.rooms[0].role).toBe('creator');
  });

  it('rate-limits invalid room code brute-force attempts', async () => {
    const db = createMockRoomsD1();
    await ensureUsersTable(db);
    db.seedUser('u1', 'alice', 'Alice');
    const cookie = await makeCookie(db, 'u1', 'alice', 'Alice');
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    for (let i = 0; i < 10; i += 1) {
      const res = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/join`, {
          method: 'POST',
          headers: { Cookie: cookie, Origin: ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: 'WRNG-CODE' }),
        }),
        env
      );
      expect(res.status).toBe(404);
    }

    const blocked = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookie, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: 'WRNG-CODE' }),
      }),
      env
    );
    expect(blocked.status).toBe(429);
  });

  it('enforces mutual exclusivity between Mute and Trust preferences', async () => {
    const db = createMockRoomsD1();
    await ensureUsersTable(db);
    db.seedUser('u1', 'alice', 'Alice');
    db.seedUser('u2', 'bob', 'Bob');
    const cookieAlice = await makeCookie(db, 'u1', 'alice', 'Alice');
    const cookieBob = await makeCookie(db, 'u2', 'bob', 'Bob');
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    const createRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Room X' }),
      }),
      env
    );
    const { room } = (await createRes.json()) as { room: { id: string; code: string } };

    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: room.code }),
      }),
      env
    );
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u2`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'accept' }),
      }),
      env
    );

    // Reject setting both isMuted: true and isTrusted: true
    const bothRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/members/u2/preferences`, {
        method: 'PUT',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ isMuted: true, isTrusted: true }),
      }),
      env
    );
    expect(bothRes.status).toBe(400);

    // Trust Bob -> isTrusted true, isMuted false
    const trustRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/members/u2/preferences`, {
        method: 'PUT',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ isTrusted: true }),
      }),
      env
    );
    expect(trustRes.status).toBe(200);
    const trustBody = (await trustRes.json()) as {
      preference: { isMuted: boolean; isTrusted: boolean };
    };
    expect(trustBody.preference).toMatchObject({ isMuted: false, isTrusted: true });

    // Muting a Trusted member automatically clears Trust
    const muteRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/members/u2/preferences`, {
        method: 'PUT',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ isMuted: true }),
      }),
      env
    );
    expect(muteRes.status).toBe(200);
    const muteBody = (await muteRes.json()) as {
      preference: { isMuted: boolean; isTrusted: boolean };
    };
    expect(muteBody.preference).toMatchObject({ isMuted: true, isTrusted: false });

    // Trusting a Muted member automatically clears Mute
    const reTrustRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/members/u2/preferences`, {
        method: 'PUT',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ isTrusted: true }),
      }),
      env
    );
    expect(reTrustRes.status).toBe(200);
    const reTrustBody = (await reTrustRes.json()) as {
      preference: { isMuted: boolean; isTrusted: boolean };
    };
    expect(reTrustBody.preference).toMatchObject({ isMuted: false, isTrusted: true });

    // Room detail reflects unmuted + trusted state cleanly
    const detailRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}`, { headers: { Cookie: cookieAlice } }),
      env
    );
    const detailBody = (await detailRes.json()) as {
      members: Array<{
        user: { id: string };
        preference: { isMuted: boolean; isTrusted: boolean } | null;
      }>;
    };
    const bobEntry = detailBody.members.find((m) => m.user.id === 'u2');
    expect(bobEntry?.preference).toMatchObject({ isMuted: false, isTrusted: true });

    // Inherit Bob's DBMS subject and test unaccepted delete vs autoAccepted delete flag.
    // Sessions created BEFORE Trust was turned on stay ignored; new sessions after Trust appear.
    const futureMs = Date.now() + 10_000;
    db.setAttendance(
      'u2',
      makeSnapshot('sub-bob-dbms', 'DBMS', [
        { id: 'b-old-pretrust', date: '2026-12-13', start_time: '08:15', end_time: '09:15', created_at: 1000, updated_at: 1000 },
        { id: 'b-unaccepted', date: '2026-12-14', start_time: '08:15', end_time: '09:15', created_at: futureMs, updated_at: futureMs },
        { id: 'b-auto', date: '2026-12-14', start_time: '10:30', end_time: '11:30', created_at: futureMs + 1, updated_at: futureMs + 1 },
      ])
    );
    const saveInhRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/inheritances`, {
        method: 'PUT',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              sourceUserId: 'u2',
              sourceSubjectId: 'sub-bob-dbms',
              sourceSubjectName: 'DBMS',
              localSubjectId: 'loc-dbms',
            },
          ],
        }),
      }),
      env
    );
    expect(saveInhRes.status).toBe(200);
    const initialFeedRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieAlice } }),
      env
    );
    const initialFeed = (await initialFeedRes.json()) as {
      suggestions: Array<{
        sourceSessionId: string;
        fingerprint: string;
      }>;
    };
    expect(initialFeed.suggestions).toHaveLength(2);
    const autoSug = initialFeed.suggestions.find((s) => s.sourceSessionId === 'b-auto')!;

    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/suggestions/resolve`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operations: [
            {
              action: 'auto_accept',
              roomId: room.id,
              sourceUserId: 'u2',
              sourceSessionId: 'b-auto',
              viewerSessionId: 'alice-auto-1',
              fingerprint: autoSug.fingerprint,
            },
          ],
        }),
      }),
      env
    );

    // Bob deletes both sessions: unaccepted vanishes silently; auto_accepted emits delete with autoAccepted: true
    db.setAttendance('u2', makeSnapshot('sub-bob-dbms', 'DBMS', []));
    const aliceFeedRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieAlice } }),
      env
    );
    const aliceFeed = (await aliceFeedRes.json()) as {
      suggestions: Array<{
        kind: string;
        sourceSessionId: string;
        viewerSessionId: string;
        autoAccepted?: boolean;
      }>;
    };
    expect(aliceFeed.suggestions).toHaveLength(1);
    expect(aliceFeed.suggestions[0]).toMatchObject({
      kind: 'delete',
      sourceSessionId: 'b-auto',
      viewerSessionId: 'alice-auto-1',
      autoAccepted: true,
    });
  });

  it('ignores older sessions created before enabling Trust, unmuting, or following a subject post-onboarding', async () => {
    const db = createMockRoomsD1();
    await ensureUsersTable(db);
    db.seedUser('u1', 'alex', 'Alex');
    db.seedUser('u2', 'bob', 'Bob');
    const cookieAlex = await makeCookie(db, 'u1', 'alex', 'Alex');
    const cookieBob = await makeCookie(db, 'u2', 'bob', 'Bob');
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    const createRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Cutoff Room' }),
      }),
      env
    );
    const { room } = (await createRes.json()) as { room: { id: string; code: string } };

    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: room.code }),
      }),
      env
    );
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u2`, {
        method: 'POST',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'accept' }),
      }),
      env
    );

    // Alex inherits Bob's DBMS subject and initially mutes Bob
    const baseMs = Date.now();
    db.setAttendance(
      'u2',
      makeSnapshot('sub-bob-dbms', 'DBMS', [
        {
          id: 'b-before',
          date: '2026-12-14',
          start_time: '08:15',
          end_time: '09:15',
          created_at: baseMs - 60_000,
          updated_at: baseMs - 60_000,
        },
      ])
    );
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/inheritances`, {
        method: 'PUT',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              sourceUserId: 'u2',
              sourceSubjectId: 'sub-bob-dbms',
              sourceSubjectName: 'DBMS',
              localSubjectId: 'loc-dbms',
            },
          ],
        }),
      }),
      env
    );

    // Alex enables Trust (which also unmutes if muted) -> sets sessionsSinceMs cutoff
    const trustRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/members/u2/preferences`, {
        method: 'PUT',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ isTrusted: true }),
      }),
      env
    );
    const trustJson = (await trustRes.json()) as {
      preference: { sessionsSinceMs: number | null };
    };
    expect(typeof trustJson.preference.sessionsSinceMs).toBe('number');
    const cutoff = trustJson.preference.sessionsSinceMs!;

    // Pre-Trust session stays hidden (even if Bob later touches its updated_at)
    db.setAttendance(
      'u2',
      makeSnapshot('sub-bob-dbms', 'DBMS', [
        {
          id: 'b-before',
          date: '2026-12-14',
          start_time: '08:15',
          end_time: '09:15',
          created_at: cutoff - 5_000,
          updated_at: cutoff + 5_000,
        },
      ])
    );
    const feedOldOnly = (await (
      await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieAlex } }),
        env
      )
    ).json()) as { suggestions: Array<{ sourceSessionId: string }> };
    expect(feedOldOnly.suggestions).toHaveLength(0);

    // Session created AFTER Trust was turned on IS included
    db.setAttendance(
      'u2',
      makeSnapshot('sub-bob-dbms', 'DBMS', [
        {
          id: 'b-before',
          date: '2026-12-14',
          start_time: '08:15',
          end_time: '09:15',
          created_at: cutoff - 5_000,
          updated_at: cutoff + 5_000,
        },
        {
          id: 'b-after',
          date: '2026-12-15',
          start_time: '10:30',
          end_time: '11:30',
          created_at: cutoff + 1_000,
          updated_at: cutoff + 1_000,
        },
      ])
    );
    const feedWithNew = (await (
      await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieAlex } }),
        env
      )
    ).json()) as { suggestions: Array<{ sourceSessionId: string }> };
    expect(feedWithNew.suggestions.map((s) => s.sourceSessionId)).toEqual(['b-after']);

    // Editing TrustPattern while already Trusted preserves sessionsSinceMs
    const patternRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/members/u2/preferences`, {
        method: 'PUT',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trustPattern: { enabled: true, anyDaySlotIds: ['slot-1'], weekdaySlots: {} },
        }),
      }),
      env
    );
    const patternJson = (await patternRes.json()) as {
      preference: { sessionsSinceMs: number | null };
    };
    expect(patternJson.preference.sessionsSinceMs).toBe(cutoff);

    const feedAfterPattern = (await (
      await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieAlex } }),
        env
      )
    ).json()) as { suggestions: Array<{ sourceSessionId: string }> };
    expect(feedAfterPattern.suggestions.map((s) => s.sourceSessionId)).toEqual(['b-after']);
  });

  it('supports inheriting member statuses, resolves localStatusId, and emits updates when inherited status changes', async () => {
    const db = createMockRoomsD1();
    await ensureUsersTable(db);
    db.seedUser('u1', 'alex', 'Alex');
    db.seedUser('u2', 'bob', 'Bob');
    const cookieAlex = await makeCookie(db, 'u1', 'alex', 'Alex');
    const cookieBob = await makeCookie(db, 'u2', 'bob', 'Bob');
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    const createRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Status Room' }),
      }),
      env
    );
    const { room } = (await createRes.json()) as { room: { id: string; code: string } };

    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: room.code }),
      }),
      env
    );
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u2`, {
        method: 'POST',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'accept' }),
      }),
      env
    );

    const ts = Date.now() + 1_000;
    const baseBobSnap = makeSnapshot('sub-bob-dbms', 'DBMS', [
      {
        id: 'b-s1',
        date: '2026-12-18',
        start_time: '10:30',
        end_time: '11:30',
        status_id: 'st-p',
        created_at: ts,
        updated_at: ts,
      },
      {
        id: 'b-s2-pending',
        date: '2026-12-19',
        start_time: '10:30',
        end_time: '11:30',
        status_id: 'st-pend',
        created_at: ts + 1,
        updated_at: ts + 1,
      },
    ]);
    baseBobSnap.statuses.push({
      id: 'st-pend',
      label: 'Pending',
      category: 'EXCLUDED',
      color: '#5f6368',
      created_at: 4,
    });
    db.setAttendance('u2', baseBobSnap);

    // Room detail exposes Bob's non-default statuses so Alex can pick which to inherit (default Pending is omitted)
    const detailRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}`, { headers: { Cookie: cookieAlex } }),
      env
    );
    const detail = (await detailRes.json()) as {
      members: Array<{
        user: { id: string };
        statuses?: Array<{ id: string; label: string }>;
      }>;
    };
    const bobMember = detail.members.find((m) => m.user.id === 'u2');
    expect(bobMember?.statuses?.map((s) => s.label)).toEqual(['Absent', 'Off', 'Present']);

    // Alex inherits DBMS + maps Bob's Present ('st-p') -> 'alex-present' and Absent ('st-a') -> 'alex-absent'
    const saveRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/inheritances`, {
        method: 'PUT',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            {
              sourceUserId: 'u2',
              sourceSubjectId: 'sub-bob-dbms',
              sourceSubjectName: 'DBMS',
              localSubjectId: 'loc-dbms',
            },
          ],
          statusItems: [
            {
              sourceUserId: 'u2',
              sourceStatusId: 'st-p',
              sourceStatusLabel: 'Present',
              localStatusId: 'alex-present',
            },
            {
              sourceUserId: 'u2',
              sourceStatusId: 'st-a',
              sourceStatusLabel: 'Absent',
              localStatusId: 'alex-absent',
            },
          ],
        }),
      }),
      env
    );
    expect(saveRes.status).toBe(200);

    // Feed resolves localStatusId: 'alex-present' for Present and treats default Pending as non-Off pending (isExcluded: false)
    const feed1 = (await (
      await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieAlex } }),
        env
      )
    ).json()) as {
      suggestions: Array<{
        kind: string;
        sourceSessionId: string;
        isExcluded: boolean;
        localStatusId?: string | null;
        fingerprint: string;
      }>;
    };
    expect(feed1.suggestions).toHaveLength(2);
    const sug1 = feed1.suggestions.find((s) => s.sourceSessionId === 'b-s1')!;
    const sug2 = feed1.suggestions.find((s) => s.sourceSessionId === 'b-s2-pending')!;
    expect(sug1).toMatchObject({
      kind: 'new',
      localStatusId: 'alex-present',
      isExcluded: false,
    });
    expect(sug2).toMatchObject({
      kind: 'new',
      localStatusId: null,
      isExcluded: false,
    });

    // Alex accepts both suggestions (b-s1 as Present, b-s2-pending as default Pending)
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/suggestions/resolve`, {
        method: 'POST',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operations: [
            {
              action: 'accept',
              roomId: room.id,
              sourceUserId: 'u2',
              sourceSessionId: 'b-s1',
              viewerSessionId: 'alex-s1',
              fingerprint: sug1.fingerprint,
            },
            {
              action: 'accept',
              roomId: room.id,
              sourceUserId: 'u2',
              sourceSessionId: 'b-s2-pending',
              viewerSessionId: 'alex-s2',
              fingerprint: sug2.fingerprint,
            },
          ],
        }),
      }),
      env
    );

    // Bob changes b-s1 from Present -> Absent and b-s2-pending from Pending -> Off
    const snap2 = makeSnapshot('sub-bob-dbms', 'DBMS', [
      {
        id: 'b-s1',
        date: '2026-12-18',
        start_time: '10:30',
        end_time: '11:30',
        status_id: 'st-a',
        created_at: ts,
        updated_at: ts + 500,
      },
      {
        id: 'b-s2-pending',
        date: '2026-12-19',
        start_time: '10:30',
        end_time: '11:30',
        status_id: 'st-off',
        created_at: ts + 1,
        updated_at: ts + 600,
      },
    ]);
    db.setAttendance('u2', snap2);

    const feed2 = (await (
      await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieAlex } }),
        env
      )
    ).json()) as {
      suggestions: Array<{
        kind: string;
        sourceSessionId: string;
        isExcluded: boolean;
        localStatusId?: string | null;
        viewerSessionId?: string | null;
      }>;
    };
    expect(feed2.suggestions).toHaveLength(2);
    expect(feed2.suggestions.find((s) => s.sourceSessionId === 'b-s1')).toMatchObject({
      kind: 'update',
      viewerSessionId: 'alex-s1',
      localStatusId: 'alex-absent',
    });
    expect(
      feed2.suggestions.find((s) => s.sourceSessionId === 'b-s2-pending')
    ).toMatchObject({
      kind: 'update',
      viewerSessionId: 'alex-s2',
      isExcluded: true,
      localStatusId: null,
    });
  });

  it('includes peer userId in avatarUrl, blocks rejected re-join spam, validates colors, and bounds resolve IDs & room count', async () => {
    const db = createMockRoomsD1();
    await ensureUsersTable(db);
    db.seedUser('u1', 'alex', 'Alex');
    db.seedUser('u2', 'bob', 'Bob');
    db.setAvatarUpdatedAt('u2', '2026-12-18T00:00:00.000Z');
    const cookieAlex = await makeCookie(db, 'u1', 'alex', 'Alex');
    const cookieBob = await makeCookie(db, 'u2', 'bob', 'Bob');
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    const createRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Hardened Room' }),
      }),
      env
    );
    expect(createRes.status).toBe(201);
    const { room } = (await createRes.json()) as { room: { id: string; code: string } };

    // Bob requests join, Alex rejects -> Bob cannot re-request with the same code
    const join1 = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: room.code }),
      }),
      env
    );
    expect(join1.status).toBe(201);

    const rejectRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u2`, {
        method: 'POST',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reject' }),
      }),
      env
    );
    expect(rejectRes.status).toBe(200);

    const reJoinAfterReject = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: room.code }),
      }),
      env
    );
    expect(reJoinAfterReject.status).toBe(403);

    // Rejected user cannot self-delete their rejected row to bypass the re-join block
    const selfRemoveRejected = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/members/u2`, {
        method: 'DELETE',
        headers: { Cookie: cookieBob, Origin: ORIGIN },
      }),
      env
    );
    expect(selfRemoveRejected.status).toBe(403);
    const reJoinAfterSelfRemove = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: room.code }),
      }),
      env
    );
    expect(reJoinAfterSelfRemove.status).toBe(403);

    // Non-member receives 404/403 from detail/mutation handlers without room access
    const outsiderDetail = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}`, {
        headers: { Cookie: cookieBob },
      }),
      env
    );
    expect(outsiderDetail.status).toBe(403);

    // Seed u3 as accepted peer with invalid color strings in snapshot -> falls back safely
    db.seedUser('u3', 'claire', 'Claire');
    db.setAvatarUpdatedAt('u3', '2026-12-18T01:00:00.000Z');
    const cookieClaire = await makeCookie(db, 'u3', 'claire', 'Claire');
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookieClaire, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: room.code }),
      }),
      env
    );
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u3`, {
        method: 'POST',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'accept' }),
      }),
      env
    );
    db.setAttendance('u3', {
      version: 1,
      subjects: [
        { id: 'sub-c1', name: 'Security', color: 'javascript:alert(1)', disabled_mode: 'none' },
      ],
      statuses: [
        { id: 'st-c1', label: 'Present', category: 'ATTENDED', color: 'red;position:fixed' },
      ],
      slotTypes: [],
      sessions: [
        {
          id: 'sess-c1',
          date: '2026-12-18',
          start_time: '09:00',
          end_time: '10:00',
          subject_id: 'sub-c1',
          status_id: 'st-c1',
          points: 1,
          created_at: Date.now(),
          updated_at: Date.now(),
        },
      ],
    });

    const detailRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}`, { headers: { Cookie: cookieAlex } }),
      env
    );
    const detail = (await detailRes.json()) as {
      members: Array<{
        user: { id: string; avatarUrl: string | null };
        subjects: Array<{ color: string }>;
        statuses?: Array<{ color: string }>;
      }>;
    };
    const claireMember = detail.members.find((m) => m.user.id === 'u3')!;
    expect(claireMember.user.avatarUrl).toContain('userId=u3');
    expect(claireMember.subjects[0].color).toBe('#4285f4');
    expect(claireMember.statuses![0].color).toBe('#5f6368');

    // Oversized resolve IDs (>128 chars) are rejected cleanly
    const oversizedResolve = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/suggestions/resolve`, {
        method: 'POST',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operations: [
            {
              action: 'accept',
              roomId: room.id,
              sourceUserId: 'u'.repeat(200),
              sourceSessionId: 'sess-c1',
            },
          ],
        }),
      }),
      env
    );
    expect(oversizedResolve.status).toBe(403);

    // Enforces MAX_ROOMS_PER_USER (50) room creation cap
    for (let i = 1; i < 50; i += 1) {
      const r = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms`, {
          method: 'POST',
          headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: `Room ${i}` }),
        }),
        env
      );
      expect(r.status).toBe(201);
    }
    const overLimit = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlex, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Room 51' }),
      }),
      env
    );
    expect(overLimit.status).toBe(429);

    // Multi-room GET /api/rooms returns accurate counts concurrently
    const listRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, { headers: { Cookie: cookieAlex } }),
      env
    );
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      rooms: Array<{ id: string; memberCount: number }>;
    };
    expect(listBody.rooms).toHaveLength(50);
    expect(listBody.rooms.find((r) => r.id === room.id)?.memberCount).toBe(2);
  });

  it('validates, stores, lists, and updates curated MDI symbols, emojis, and tint colors', async () => {
    const db = createMockRoomsD1();
    await ensureUsersTable(db);
    db.seedUser('u1', 'alice', 'Alice');
    db.seedUser('u2', 'bob', 'Bob');
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    const cookieAlice = await makeCookie(db, 'u1', 'alice', 'Alice');
    const cookieBob = await makeCookie(db, 'u2', 'bob', 'Bob');

    // Rejects arbitrary uncurated keyboard emojis, unknown MDI names, and invalid colors
    const badEmoji = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Bad Emoji', icon: 'emoji:🫠' }),
      }),
      env
    );
    expect(badEmoji.status).toBe(400);

    const badMdi = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Bad MDI', icon: 'mdi:not-a-real-icon' }),
      }),
      env
    );
    expect(badMdi.status).toBe(400);

    const badColor = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Bad Color',
          icon: 'mdi:school',
          iconColor: 'red',
        }),
      }),
      env
    );
    expect(badColor.status).toBe(400);

    // Accepts curated MDI icon + 3-digit hex color (normalized to 6-digit lowercase)
    const createMdiRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'CSE Coding Club',
          icon: 'mdi:laptop',
          iconColor: '#1A7',
        }),
      }),
      env
    );
    expect(createMdiRes.status).toBe(201);
    const { room: mdiRoom } = (await createMdiRes.json()) as {
      room: { id: string; code: string; icon: string | null; iconColor: string | null };
    };
    expect(mdiRoom.icon).toBe('mdi:laptop');
    expect(mdiRoom.iconColor).toBe('#11aa77');

    // Accepts curated emoji icon
    const createEmojiRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Music Room',
          icon: 'emoji:🎸',
        }),
      }),
      env
    );
    expect(createEmojiRes.status).toBe(201);
    const { room: emojiRoom } = (await createEmojiRes.json()) as {
      room: { id: string; icon: string | null; iconColor: string | null };
    };
    expect(emojiRoom.icon).toBe('emoji:🎸');
    expect(emojiRoom.iconColor).toBeNull();

    // Bob joins and Alice accepts so Bob can view room detail and attempt PATCH
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: mdiRoom.code }),
      }),
      env
    );
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${mdiRoom.id}/requests/u2`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'accept' }),
      }),
      env
    );

    // Non-creator cannot PATCH room icon
    const nonCreatorPatch = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${mdiRoom.id}`, {
        method: 'PATCH',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ icon: 'emoji:🔥' }),
      }),
      env
    );
    expect(nonCreatorPatch.status).toBe(403);

    // Creator can update room icon and color via PATCH
    const creatorPatch = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${mdiRoom.id}`, {
        method: 'PATCH',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ icon: 'emoji:🚀', iconColor: '#5e35b1' }),
      }),
      env
    );
    expect(creatorPatch.status).toBe(200);
    const patchBody = (await creatorPatch.json()) as {
      ok: boolean;
      icon: string | null;
      iconColor: string | null;
    };
    expect(patchBody).toEqual({
      ok: true,
      icon: 'emoji:🚀',
      iconColor: '#5e35b1',
    });

    // GET /api/rooms and GET /api/rooms/:id reflect updated icon & color
    const detailRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${mdiRoom.id}`, {
        headers: { Cookie: cookieBob },
      }),
      env
    );
    expect(detailRes.status).toBe(200);
    const detailBody = (await detailRes.json()) as {
      room: { icon: string | null; iconColor: string | null };
    };
    expect(detailBody.room.icon).toBe('emoji:🚀');
    expect(detailBody.room.iconColor).toBe('#5e35b1');

    const listRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, { headers: { Cookie: cookieAlice } }),
      env
    );
    const listBody = (await listRes.json()) as {
      rooms: Array<{ id: string; icon: string | null; iconColor: string | null }>;
    };
    expect(listBody.rooms.find((r) => r.id === mdiRoom.id)?.icon).toBe('emoji:🚀');
    expect(listBody.rooms.find((r) => r.id === emojiRoom.id)?.icon).toBe('emoji:🎸');
  });

  it('serves Discord-style room invite previews safely to guests and members and rate-limits invalid codes', async () => {
    const db = createMockRoomsD1();
    await ensureUsersTable(db);
    db.seedUser('u1', 'alice', 'Alice Sharma');
    db.seedUser('u2', 'bob', 'Bob');
    db.setAvatarUpdatedAt('u1', '2026-12-18T10:00:00.000Z');
    const env = { DB: db, AUTH_SECRET: TEST_SECRET };

    const cookieAlice = await makeCookie(db, 'u1', 'alice', 'Alice Sharma');
    const cookieBob = await makeCookie(db, 'u2', 'bob', 'Bob');

    const createRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Captain',
          description: 'Sem 6 AI&DS batch',
          icon: 'mdi:crown',
          iconColor: '#1a73e8',
        }),
      }),
      env
    );
    expect(createRes.status).toBe(201);
    const { room } = (await createRes.json()) as {
      room: { id: string; code: string };
    };

    // Unauthenticated guest sees safe invite preview without internal roomId or private avatar URL
    const guestRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/invite/${room.code}`),
      env
    );
    expect(guestRes.status).toBe(200);
    const guestBody = (await guestRes.json()) as {
      room: {
        id: string | null;
        name: string;
        description: string | null;
        icon: string | null;
        iconColor: string | null;
        code: string;
        memberCount: number;
      };
      inviter: { displayName: string; username: string; avatarUrl: string | null };
      viewer: { authenticated: boolean; membershipStatus: string };
    };
    expect(guestBody.room).toEqual({
      id: null,
      name: 'Captain',
      description: 'Sem 6 AI&DS batch',
      icon: 'mdi:crown',
      iconColor: '#1a73e8',
      code: room.code,
      memberCount: 1,
    });
    expect(guestBody.inviter).toEqual({
      displayName: 'Alice Sharma',
      username: 'alice',
      avatarUrl: null,
    });
    expect(guestBody.viewer.authenticated).toBe(false);
    expect(guestBody.viewer.membershipStatus).toBe('none');

    // Authenticated non-member does not receive inviter avatarUrl/userId before acceptance
    const bobBeforeRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/invite/${room.code.replace('-', '').toLowerCase()}`, {
        headers: { Cookie: cookieBob },
      }),
      env
    );
    expect(bobBeforeRes.status).toBe(200);
    const bobBeforeBody = (await bobBeforeRes.json()) as {
      room: { id: string | null };
      inviter: { avatarUrl: string | null };
      viewer: { authenticated: boolean; membershipStatus: string };
    };
    expect(bobBeforeBody.viewer.authenticated).toBe(true);
    expect(bobBeforeBody.viewer.membershipStatus).toBe('none');
    expect(bobBeforeBody.inviter.avatarUrl).toBeNull();
    expect(bobBeforeBody.room.id).toBeNull();

    // Bob requests to join -> invite preview reports pending and still hides avatarUrl
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/join`, {
        method: 'POST',
        headers: { Cookie: cookieBob, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: room.code }),
      }),
      env
    );
    const bobPendingRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/invite/${room.code}`, {
        headers: { Cookie: cookieBob },
      }),
      env
    );
    const bobPendingBody = (await bobPendingRes.json()) as {
      room: { id: string | null; memberCount: number };
      inviter: { avatarUrl: string | null };
      viewer: { membershipStatus: string };
    };
    expect(bobPendingBody.viewer.membershipStatus).toBe('pending');
    expect(bobPendingBody.inviter.avatarUrl).toBeNull();
    expect(bobPendingBody.room.id).toBeNull();

    // Alice accepts Bob -> invite preview reports accepted + room.id + inviter avatarUrl + updated memberCount
    await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u2`, {
        method: 'POST',
        headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'accept' }),
      }),
      env
    );
    const bobAcceptedRes = await handleRoomsRequest(
      new Request(`${ORIGIN}/api/rooms/invite/${room.code}`, {
        headers: { Cookie: cookieBob },
      }),
      env
    );
    const bobAcceptedBody = (await bobAcceptedRes.json()) as {
      room: { id: string | null; memberCount: number };
      inviter: { avatarUrl: string | null };
      viewer: { membershipStatus: string };
    };
    expect(bobAcceptedBody.viewer.membershipStatus).toBe('accepted');
    expect(bobAcceptedBody.room.id).toBe(room.id);
    expect(bobAcceptedBody.inviter.avatarUrl).toContain('userId=u1');
    expect(bobAcceptedBody.room.memberCount).toBe(2);

    // Invalid invite codes return 404 and IP rate-limit after repeated guesses
    let lastStatus = 0;
    for (let i = 0; i < 27; i += 1) {
      const badRes = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/invite/BADCODE9`, {
          headers: { 'CF-Connecting-IP': '198.51.100.77' },
        }),
        env
      );
      lastStatus = badRes.status;
      if (lastStatus === 429) break;
      expect(lastStatus).toBe(404);
    }
    expect(lastStatus).toBe(429);
  });

  it('batches rooms DDL sequentially, tolerates duplicate-column races, and retries transient D1 overload errors', async () => {
    let batchCalls = 0;
    let activeCalls = 0;
    let maxConcurrentCalls = 0;
    let failedOnce = false;
    const executedSql: string[] = [];

    const makeMockStmt = (query: string): D1PreparedStatementLike => ({
      bind() {
        return makeMockStmt(query);
      },
      async first() {
        return null;
      },
      async all<T>() {
        activeCalls += 1;
        maxConcurrentCalls = Math.max(maxConcurrentCalls, activeCalls);
        await Promise.resolve();
        activeCalls -= 1;
        executedSql.push(query);
        if (query.includes('PRAGMA table_info(rooms)')) {
          return { results: [{ name: 'id' }, { name: 'name' }] as unknown as T[] };
        }
        if (
          query.includes('PRAGMA table_info(room_member_preferences)') ||
          query.includes('PRAGMA table_info(room_subject_inheritances)')
        ) {
          return { results: [{ name: 'room_id' }] as unknown as T[] };
        }
        return { results: [] };
      },
      async run() {
        activeCalls += 1;
        maxConcurrentCalls = Math.max(maxConcurrentCalls, activeCalls);
        await Promise.resolve();
        activeCalls -= 1;
        executedSql.push(query);
        if (query.includes('ALTER TABLE rooms ADD COLUMN icon TEXT')) {
          throw new Error('duplicate column name: icon');
        }
        return { success: true };
      },
    });

    const mockDb: D1DatabaseLike = {
      prepare(query: string) {
        return makeMockStmt(query);
      },
      async batch(statements: D1PreparedStatementLike[]) {
        batchCalls += 1;
        if (!failedOnce) {
          failedOnce = true;
          throw new Error('D1 DB is overloaded. Requests queued for too long.');
        }
        const results = [];
        for (const stmt of statements) {
          results.push(await stmt.run());
        }
        return results;
      },
    };

    await ensureRoomsTables(mockDb);

    // 1 failed batch + 1 tables batch + 1 indexes batch
    expect(batchCalls).toBe(3);
    expect(maxConcurrentCalls).toBe(1);
    expect(executedSql.some((q) => q.includes('CREATE TABLE IF NOT EXISTS rooms'))).toBe(true);
    expect(executedSql.some((q) => q.includes('ALTER TABLE rooms ADD COLUMN icon_color TEXT'))).toBe(
      true
    );
    expect(
      executedSql.some((q) => q.includes('CREATE INDEX IF NOT EXISTS idx_room_members_user'))
    ).toBe(true);

    // Subsequent call on warm isolate hits WeakSet cache with no extra batch calls
    await ensureRoomsTables(mockDb);
    expect(batchCalls).toBe(3);
  });

  it('handles concurrent cold-start /api/rooms, /api/rooms/feed, and /api/rooms/invite requests reliably', async () => {
    const db = createMockRoomsD1();
    db.seedUser('u1', 'alice', 'Alice Sharma');
    const baseRun = db.prepare.bind(db);
    let transientThrown = false;
    const flakyColdDb: D1DatabaseLike = {
      prepare(query: string) {
        const stmt = baseRun(query);
        if (query.includes('CREATE TABLE IF NOT EXISTS rooms')) {
          return {
            ...stmt,
            async run() {
              if (!transientThrown) {
                transientThrown = true;
                throw new Error('SQLITE_BUSY: database is locked');
              }
              return stmt.run();
            },
          };
        }
        return stmt;
      },
    };

    const cookieAlice = await createSessionCookieHeader(
      { id: 'u1', username: 'alice', email: null, displayName: 'Alice Sharma' },
      TEST_SECRET,
      true,
      flakyColdDb
    );
    const env = { DB: flakyColdDb, AUTH_SECRET: TEST_SECRET };

    const [listRes, feedRes, inviteRes] = await Promise.all([
      handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms`, { headers: { Cookie: cookieAlice } }),
        env
      ),
      handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/feed`, { headers: { Cookie: cookieAlice } }),
        env
      ),
      handleRoomsRequest(new Request(`${ORIGIN}/api/rooms/invite/BADCODE9`), env),
    ]);

    expect(listRes.status).toBe(200);
    expect(feedRes.status).toBe(200);
    // Invite lookup ran cleanly past initialization (returns 404 for unknown code, never 500)
    expect(inviteRes.status).toBe(404);
  });

  it('dispatches push notifications on join request (to creator), accept (to requester), and reject (to requester only)', async () => {
    const pushSpy = vi
      .spyOn(webPush, 'sendPushToUser')
      .mockResolvedValue({ sent: 1, removed: 0 });
    const pendingTasks: Promise<unknown>[] = [];
    const waitUntil = (p: Promise<unknown>) => {
      pendingTasks.push(p);
    };

    try {
      const db = createMockRoomsD1();
      db.seedUser('u1', 'alice', 'Alice');
      db.seedUser('u2', 'bob', 'Bob');
      db.seedUser('u3', 'charlie', 'Charlie');
      await ensureUsersTable(db);
      await ensureRoomsTables(db);
      const env = { DB: db, AUTH_SECRET: TEST_SECRET };

      const cookieAlice = (
        await createSessionCookieHeader(
          { id: 'u1', username: 'alice', email: null, displayName: 'Alice' },
          TEST_SECRET,
          true,
          db
        )
      ).split(';')[0];
      const cookieBob = (
        await createSessionCookieHeader(
          { id: 'u2', username: 'bob', email: null, displayName: 'Bob' },
          TEST_SECRET,
          true,
          db
        )
      ).split(';')[0];
      const cookieCharlie = (
        await createSessionCookieHeader(
          { id: 'u3', username: 'charlie', email: null, displayName: 'Charlie' },
          TEST_SECRET,
          true,
          db
        )
      ).split(';')[0];

      const createRes = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: ORIGIN,
            Cookie: cookieAlice,
          },
          body: JSON.stringify({ name: 'CS101' }),
        }),
        env,
        waitUntil
      );
      const createBody = (await createRes.json()) as { room: { id: string; code: string } };
      const roomId = createBody.room.id;
      const roomCode = createBody.room.code;

      // Bob requests to join -> notifies creator Alice
      const bobJoin = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/join`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: ORIGIN,
            Cookie: cookieBob,
          },
          body: JSON.stringify({ code: roomCode }),
        }),
        env,
        waitUntil
      );
      expect(bobJoin.status).toBe(201);
      await Promise.all(pendingTasks);
      expect(pushSpy).toHaveBeenCalledTimes(1);
      expect(pushSpy).toHaveBeenLastCalledWith(
        db,
        env,
        'u1',
        expect.objectContaining({
          type: 'room_join_request',
          url: `/?room=${encodeURIComponent(roomId)}`,
        })
      );

      // Duplicate pending request does NOT send another notification
      const bobDup = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/join`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: ORIGIN,
            Cookie: cookieBob,
          },
          body: JSON.stringify({ code: roomCode }),
        }),
        env,
        waitUntil
      );
      expect(bobDup.status).toBe(200);
      expect(pushSpy).toHaveBeenCalledTimes(1);

      // Alice accepts Bob -> notifies Bob
      const acceptRes = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${roomId}/requests/u2`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: ORIGIN,
            Cookie: cookieAlice,
          },
          body: JSON.stringify({ action: 'accept' }),
        }),
        env,
        waitUntil
      );
      expect(acceptRes.status).toBe(200);
      await Promise.all(pendingTasks);
      expect(pushSpy).toHaveBeenCalledTimes(2);
      expect(pushSpy).toHaveBeenLastCalledWith(
        db,
        env,
        'u2',
        expect.objectContaining({
          type: 'room_join_accepted',
          url: `/?room=${encodeURIComponent(roomId)}`,
        })
      );

      // Charlie requests to join -> notifies creator Alice (call #3)
      await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/join`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: ORIGIN,
            Cookie: cookieCharlie,
          },
          body: JSON.stringify({ code: roomCode }),
        }),
        env,
        waitUntil
      );
      await Promise.all(pendingTasks);
      expect(pushSpy).toHaveBeenCalledTimes(3);

      // Alice rejects Charlie -> notifies Charlie ONLY (silent for creator Alice)
      const rejectRes = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${roomId}/requests/u3`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: ORIGIN,
            Cookie: cookieAlice,
          },
          body: JSON.stringify({ action: 'reject' }),
        }),
        env,
        waitUntil
      );
      expect(rejectRes.status).toBe(200);
      await Promise.all(pendingTasks);
      expect(pushSpy).toHaveBeenCalledTimes(4);
      expect(pushSpy).toHaveBeenLastCalledWith(
        db,
        env,
        'u3',
        expect.objectContaining({
          type: 'room_join_rejected',
          url: '/',
        })
      );
    } finally {
      pushSpy.mockRestore();
    }
  });

  it('throttles join-request pushes across withdraw/rejoin loops and ignores stale concurrent review updates', async () => {
    const pushSpy = vi
      .spyOn(webPush, 'sendPushToUser')
      .mockResolvedValue({ sent: 1, removed: 0 });
    const pendingTasks: Promise<unknown>[] = [];
    const waitUntil = (p: Promise<unknown>) => {
      pendingTasks.push(p);
    };

    try {
      const db = createMockRoomsD1();
      db.seedUser('u1', 'alice', 'Alice');
      db.seedUser('u2', 'bob', 'Bob');
      await ensureUsersTable(db);
      await ensureRoomsTables(db);
      const env = { DB: db, AUTH_SECRET: TEST_SECRET };

      const cookieAlice = (
        await createSessionCookieHeader(
          { id: 'u1', username: 'alice', email: null, displayName: 'Alice' },
          TEST_SECRET,
          true,
          db
        )
      ).split(';')[0];
      const cookieBob = (
        await createSessionCookieHeader(
          { id: 'u2', username: 'bob', email: null, displayName: 'Bob' },
          TEST_SECRET,
          true,
          db
        )
      ).split(';')[0];

      const createRes = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: ORIGIN,
            Cookie: cookieAlice,
          },
          body: JSON.stringify({ name: 'Math Club' }),
        }),
        env,
        waitUntil
      );
      const { room } = (await createRes.json()) as { room: { id: string; code: string } };

      // First join sends a push
      const join1 = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/join`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: ORIGIN,
            Cookie: cookieBob,
          },
          body: JSON.stringify({ code: room.code }),
        }),
        env,
        waitUntil
      );
      expect(join1.status).toBe(201);
      await Promise.all(pendingTasks);
      expect(pushSpy).toHaveBeenCalledTimes(1);

      // Withdraw pending request and rejoin -> push is suppressed during cooldown
      const withdraw = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${room.id}/members/u2`, {
          method: 'DELETE',
          headers: { Origin: ORIGIN, Cookie: cookieBob },
        }),
        env,
        waitUntil
      );
      expect(withdraw.status).toBe(200);

      const join2 = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/join`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Origin: ORIGIN,
            Cookie: cookieBob,
          },
          body: JSON.stringify({ code: room.code }),
        }),
        env,
        waitUntil
      );
      expect(join2.status).toBe(201);
      await Promise.all(pendingTasks);
      expect(pushSpy).toHaveBeenCalledTimes(1);

      // Concurrent accept/reject: second call must return 404 and emit no duplicate push
      const [review1, review2] = await Promise.all([
        handleRoomsRequest(
          new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u2`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: ORIGIN,
              Cookie: cookieAlice,
            },
            body: JSON.stringify({ action: 'accept' }),
          }),
          env,
          waitUntil
        ),
        handleRoomsRequest(
          new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u2`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Origin: ORIGIN,
              Cookie: cookieAlice,
            },
            body: JSON.stringify({ action: 'reject' }),
          }),
          env,
          waitUntil
        ),
      ]);
      await Promise.all(pendingTasks);
      const statuses = [review1.status, review2.status].sort();
      expect(statuses).toEqual([200, 404]);
      expect(pushSpy).toHaveBeenCalledTimes(2);
    } finally {
      pushSpy.mockRestore();
    }
  });

  it('lets room creators view declined requests without avatars, dismiss them while keeping them blocked, or allow re-request', async () => {
    const pushSpy = vi
      .spyOn(webPush, 'sendPushToUser')
      .mockResolvedValue({ sent: 1, removed: 0 });
    const pendingTasks: Promise<unknown>[] = [];
    const waitUntil = (p: Promise<unknown>) => {
      pendingTasks.push(p);
    };

    try {
      const db = createMockRoomsD1();
      await ensureUsersTable(db);
      db.seedUser('u1', 'alice', 'Alice');
      db.seedUser('u2', 'bob', 'Bob');
      db.seedUser('u3', 'claire', 'Claire');
      db.setAvatarUpdatedAt('u3', '2026-12-19T00:00:00.000Z');
      db.seedUser('u4', 'dave', 'Dave');
      const cookieAlice = await makeCookie(db, 'u1', 'alice', 'Alice');
      const cookieBob = await makeCookie(db, 'u2', 'bob', 'Bob');
      const cookieClaire = await makeCookie(db, 'u3', 'claire', 'Claire');
      const cookieDave = await makeCookie(db, 'u4', 'dave', 'Dave');
      const env = { DB: db, AUTH_SECRET: TEST_SECRET };

      const createRes = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms`, {
          method: 'POST',
          headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: 'Recovery Room' }),
        }),
        env
      );
      const { room } = (await createRes.json()) as { room: { id: string; code: string } };

      // Bob joins and is accepted (non-creator peer); Claire and Dave join and are rejected
      for (const c of [cookieBob, cookieClaire, cookieDave]) {
        const jr = await handleRoomsRequest(
          new Request(`${ORIGIN}/api/rooms/join`, {
            method: 'POST',
            headers: { Cookie: c, Origin: ORIGIN, 'Content-Type': 'application/json' },
            body: JSON.stringify({ code: room.code }),
          }),
          env,
          waitUntil
        );
        expect(jr.status).toBe(201);
      }

      const acceptBob = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u2`, {
          method: 'POST',
          headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'accept' }),
        }),
        env,
        waitUntil
      );
      expect(acceptBob.status).toBe(200);
      expect((await acceptBob.json()) as { previousStatus: string }).toMatchObject({
        previousStatus: 'pending',
      });

      for (const targetId of ['u3', 'u4']) {
        const rej = await handleRoomsRequest(
          new Request(`${ORIGIN}/api/rooms/${room.id}/requests/${targetId}`, {
            method: 'POST',
            headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'reject' }),
          }),
          env,
          waitUntil
        );
        expect(rej.status).toBe(200);
      }

      // Double-rejecting an already declined request fails with 404
      const doubleReject = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u3`, {
          method: 'POST',
          headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reject' }),
        }),
        env,
        waitUntil
      );
      expect(doubleReject.status).toBe(404);

      // Creator sees both declined requests without avatars; accepted peer Bob does NOT
      const creatorDetailRes = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${room.id}`, { headers: { Cookie: cookieAlice } }),
        env
      );
      expect(creatorDetailRes.status).toBe(200);
      const creatorDetail = (await creatorDetailRes.json()) as {
        rejectedRequests: Array<{ user: { id: string; avatarUrl: string | null } }>;
      };
      expect(creatorDetail.rejectedRequests.map((r) => r.user.id).sort()).toEqual(['u3', 'u4']);
      expect(creatorDetail.rejectedRequests.every((r) => r.user.avatarUrl === null)).toBe(true);

      const peerDetailRes = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${room.id}`, { headers: { Cookie: cookieBob } }),
        env
      );
      expect(peerDetailRes.status).toBe(200);
      const peerDetail = (await peerDetailRes.json()) as {
        rejectedRequests: Array<{ user: { id: string } }>;
      };
      expect(peerDetail.rejectedRequests).toEqual([]);

      // Direct acceptance of a declined user is disallowed (requires user re-consent)
      const acceptClaire = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u3`, {
          method: 'POST',
          headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'accept' }),
        }),
        env,
        waitUntil
      );
      expect(acceptClaire.status).toBe(404);
      await Promise.all(pendingTasks);
      expect(pushSpy).not.toHaveBeenCalledWith(
        db,
        env,
        'u3',
        expect.objectContaining({
          type: 'room_join_accepted',
        })
      );

      // Creator dismisses declined Claire so she leaves the list but stays blocked
      const dismissClaire = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u3`, {
          method: 'POST',
          headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'dismiss' }),
        }),
        env,
        waitUntil
      );
      expect(dismissClaire.status).toBe(200);
      expect(await dismissClaire.json()).toMatchObject({
        ok: true,
        action: 'dismiss',
        previousStatus: 'rejected',
      });

      const doubleDismiss = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u3`, {
          method: 'POST',
          headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'dismiss' }),
        }),
        env,
        waitUntil
      );
      expect(doubleDismiss.status).toBe(404);

      const claireRejoin = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/join`, {
          method: 'POST',
          headers: { Cookie: cookieClaire, Origin: ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: room.code }),
        }),
        env,
        waitUntil
      );
      expect(claireRejoin.status).toBe(403);

      const claireSelfRemove = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${room.id}/members/u3`, {
          method: 'DELETE',
          headers: { Cookie: cookieClaire, Origin: ORIGIN },
        }),
        env
      );
      expect(claireSelfRemove.status).toBe(403);

      const clairePreviewRes = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/invite/${encodeURIComponent(room.code)}`, {
          headers: { Cookie: cookieClaire },
        }),
        env
      );
      expect(clairePreviewRes.status).toBe(200);
      const clairePreview = (await clairePreviewRes.json()) as {
        viewer: { membershipStatus: string };
      };
      expect(clairePreview.viewer.membershipStatus).toBe('rejected');

      // Creator clears declined Dave so Dave can submit a fresh join request
      const allowDave = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${room.id}/members/u4`, {
          method: 'DELETE',
          headers: { Cookie: cookieAlice, Origin: ORIGIN },
        }),
        env
      );
      expect(allowDave.status).toBe(200);
      expect(await allowDave.json()).toMatchObject({
        ok: true,
        removedStatus: 'rejected',
      });

      const daveRejoin = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/join`, {
          method: 'POST',
          headers: { Cookie: cookieDave, Origin: ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: room.code }),
        }),
        env,
        waitUntil
      );
      expect(daveRejoin.status).toBe(201);

      // Dismissing a pending request is rejected with 404
      const dismissPendingDave = await handleRoomsRequest(
        new Request(`${ORIGIN}/api/rooms/${room.id}/requests/u4`, {
          method: 'POST',
          headers: { Cookie: cookieAlice, Origin: ORIGIN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'dismiss' }),
        }),
        env,
        waitUntil
      );
      expect(dismissPendingDave.status).toBe(404);

      const detailAfter = (await (
        await handleRoomsRequest(
          new Request(`${ORIGIN}/api/rooms/${room.id}`, { headers: { Cookie: cookieAlice } }),
          env
        )
      ).json()) as {
        members: Array<{ user: { id: string } }>;
        joinRequests: Array<{ user: { id: string } }>;
        rejectedRequests: Array<{ user: { id: string } }>;
        rejectedRequestsHasMore?: boolean;
      };
      expect(detailAfter.members.map((m) => m.user.id).sort()).toEqual(['u1', 'u2']);
      expect(detailAfter.joinRequests.map((r) => r.user.id)).toEqual(['u4']);
      expect(detailAfter.rejectedRequests).toEqual([]);
      expect(detailAfter.rejectedRequestsHasMore).toBeUndefined();

      // Cap rejectedRequests at 100 and report rejectedRequestsHasMore when exceeded
      for (let i = 0; i < 102; i += 1) {
        const uid = `spam-${i}`;
        db.seedUser(uid, `spam_${i}`, `Spam ${i}`);
        await db
          .prepare(
            `INSERT INTO room_members (room_id, user_id, role, status, onboarding_completed, joined_at, accepted_at)
             VALUES (?, ?, 'member', 'pending', 0, ?, NULL)`
          )
          .bind(
            room.id,
            uid,
            `2026-12-19T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}.000Z`
          )
          .run();
        await db
          .prepare(
            `UPDATE room_members
             SET status = 'rejected', accepted_at = NULL
             WHERE room_id = ? AND user_id = ? AND status = 'pending'`
          )
          .bind(room.id, uid)
          .run();
      }
      const cappedDetail = (await (
        await handleRoomsRequest(
          new Request(`${ORIGIN}/api/rooms/${room.id}`, { headers: { Cookie: cookieAlice } }),
          env
        )
      ).json()) as {
        rejectedRequests: Array<{ user: { id: string } }>;
        rejectedRequestsHasMore?: boolean;
      };
      expect(cappedDetail.rejectedRequests).toHaveLength(100);
      expect(cappedDetail.rejectedRequests[0]?.user.id).toBe('spam-101');
      expect(cappedDetail.rejectedRequestsHasMore).toBe(true);
    } finally {
      pushSpy.mockRestore();
    }
  });
});

