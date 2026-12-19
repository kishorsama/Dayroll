import { isValidHexColor } from '../../shared/backupPayload.mjs';
import {
  normalizeRoomIconColorInput,
  normalizeRoomIconInput,
} from '../../shared/roomIcons.mjs';
import type {
  RoomDetail,
  RoomInvitePreview,
  RoomJoinRequest,
  RoomMemberDetail,
  RoomMemberPreference,
  RoomMemberStatus,
  RoomSharedStatus,
  RoomSharedSubject,
  RoomStatusInheritance,
  RoomSubjectInheritance,
  RoomSuggestion,
  RoomSummary,
  RoomUserProfile,
  StatusCategory,
  TrustPattern,
} from '../../src/types';
import { isPendingStatus } from '../../src/utils/attendance';
import {
  createEmptyTrustPattern,
  formatRoomCode,
  normalizeRoomCode,
  normalizeTrustPattern,
} from '../../src/utils/rooms';
import {
  authenticateSession,
  buildAvatarUrl,
  buildRateLimitKeys,
  checkRateLimits,
  clearRateLimit,
  ensureAttendanceTable,
  ensureUsersTable,
  getClientIp,
  getSigningSecret,
  isGoogleConfigured,
  isJsonContentType,
  isUniqueConstraintError,
  jsonResponse,
  rateLimitResponse,
  readTextWithLimit,
  recordRateLimitFailure,
  type AuthUser,
  type CloudEnv,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1RunResultLike,
} from './auth';
import { ensureRoomsTables, queryAll, runBatch } from './roomsSchema';
import {
  enforceHttpsRequest,
  isHttpsUrl,
  isSameOriginStateChange,
  withSecurityHeaders,
} from './security';
import { sendPushToUser } from './webPush';

function schedulePush(
  promise: Promise<unknown>,
  waitUntil?: (p: Promise<unknown>) => void
): void {
  const guarded = promise.catch((err) => {
    console.error('[rooms] Push notification failed:', err);
  });
  if (typeof waitUntil === 'function') {
    waitUntil(guarded);
  }
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 8;
const MAX_ROOM_BODY_BYTES = 64 * 1024;
const MAX_INHERITANCES_PER_ROOM = 200;
const MAX_RESOLVE_OPERATIONS = 200;
const MAX_ROOMS_PER_USER = 50;
const MAX_REJECTED_REQUESTS = 100;

interface RoomRow {
  id: string;
  name: string;
  description: string | null;
  icon?: string | null;
  icon_color?: string | null;
  code: string;
  creator_id: string;
  created_at: string;
  updated_at: string;
}

interface RoomMemberListRow extends RoomRow {
  role: string;
  membership_status: string;
  onboarding_completed: number;
  joined_at: string;
}

interface RoomMemberJoinedUserRow {
  user_id: string;
  role: string;
  status: string;
  onboarding_completed: number;
  joined_at: string;
  accepted_at: string | null;
  username: string;
  display_name: string;
  avatar_updated_at: string | null;
  attendance_payload?: string | null;
  subjects_json?: string | null;
  statuses_json?: string | null;
}

interface RoomPreferenceRow {
  room_id: string;
  viewer_user_id: string;
  target_user_id: string;
  is_muted: number;
  is_trusted: number;
  trust_pattern_json: string | null;
  sessions_since_ms?: number | null;
  updated_at: string;
}

interface RoomInheritanceRow {
  id: string;
  room_id: string;
  viewer_user_id: string;
  source_user_id: string;
  source_subject_id: string;
  source_subject_name: string;
  local_subject_id: string;
  sessions_since_ms?: number | null;
  created_at: string;
}

interface RoomStatusInheritanceRow {
  id: string;
  room_id: string;
  viewer_user_id: string;
  source_user_id: string;
  source_status_id: string;
  source_status_label: string;
  local_status_id: string;
  created_at: string;
}

interface RoomSuggestionStateRow {
  room_id: string;
  viewer_user_id: string;
  source_user_id: string;
  source_session_id: string;
  status: string;
  viewer_session_id: string | null;
  accepted_fingerprint: string | null;
  updated_at: string;
}

interface ParsedAttendanceSnapshot {
  subjects: Array<{
    id: string;
    name: string;
    color: string;
    disabled_mode: 'none' | 'all' | 'from_date';
    disabled_from: string | null;
  }>;
  statuses: Array<{
    id: string;
    label: string;
    category: StatusCategory;
    color: string;
  }>;
  sessions: Array<{
    id: string;
    date: string;
    start_time: string;
    end_time: string;
    subject_id: string;
    status_id: string;
    points: number;
    note?: string;
    created_at: number;
    updated_at: number;
  }>;
}

function generateRoomCode(): string {
  const bytes = new Uint8Array(ROOM_CODE_LENGTH);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += ROOM_CODE_ALPHABET[bytes[i] & 31];
  }
  return out;
}

async function readRoomJsonBody(request: Request): Promise<{
  data: Record<string, unknown> | null;
  unsupportedMedia?: boolean;
  tooLarge?: boolean;
}> {
  if (!isJsonContentType(request)) {
    return { data: null, unsupportedMedia: true };
  }
  const body = await readTextWithLimit(request, MAX_ROOM_BODY_BYTES);
  if ('tooLarge' in body) {
    return { data: null, tooLarge: true };
  }
  if ('readError' in body) {
    return { data: null };
  }
  try {
    const parsed = JSON.parse(body.text);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? { data: parsed as Record<string, unknown> }
      : { data: null };
  } catch {
    return { data: null };
  }
}

function parseSnapshotSubjects(rawSubjects: unknown): ParsedAttendanceSnapshot['subjects'] {
  const subjects: ParsedAttendanceSnapshot['subjects'] = [];
  if (!Array.isArray(rawSubjects)) return subjects;
  for (const item of rawSubjects) {
    if (!item || typeof item !== 'object') continue;
    const s = item as Record<string, unknown>;
    if (
      typeof s.id !== 'string' ||
      !s.id.trim() ||
      s.id.length > 128 ||
      typeof s.name !== 'string' ||
      !s.name.trim() ||
      s.name.length > 200
    ) {
      continue;
    }
    const disabledMode =
      s.disabled_mode === 'all' || s.disabled_mode === 'from_date'
        ? s.disabled_mode
        : 'none';
    subjects.push({
      id: s.id,
      name: s.name.trim(),
      color: isValidHexColor(s.color) ? s.color : '#4285f4',
      disabled_mode: disabledMode,
      disabled_from: typeof s.disabled_from === 'string' ? s.disabled_from : null,
    });
  }
  return subjects;
}

function parseSnapshotStatuses(rawStatuses: unknown): ParsedAttendanceSnapshot['statuses'] {
  const statuses: ParsedAttendanceSnapshot['statuses'] = [];
  if (!Array.isArray(rawStatuses)) return statuses;
  for (const item of rawStatuses) {
    if (!item || typeof item !== 'object') continue;
    const st = item as Record<string, unknown>;
    if (
      typeof st.id !== 'string' ||
      !st.id.trim() ||
      st.id.length > 128 ||
      typeof st.label !== 'string' ||
      !st.label.trim() ||
      st.label.length > 100
    ) {
      continue;
    }
    const cat: StatusCategory =
      st.category === 'HELD_NOT_ATTENDED' || st.category === 'EXCLUDED'
        ? st.category
        : 'ATTENDED';
    statuses.push({
      id: st.id,
      label: st.label.trim(),
      category: cat,
      color: isValidHexColor(st.color) ? st.color : '#5f6368',
    });
  }
  return statuses;
}

function parseJsonSafe(rawText: string | null | undefined): unknown {
  if (!rawText) return null;
  try {
    return JSON.parse(rawText);
  } catch {
    return null;
  }
}

function parseMemberSnapshotMetadata(row: RoomMemberJoinedUserRow): ParsedAttendanceSnapshot {
  if (row.subjects_json !== undefined || row.statuses_json !== undefined) {
    return {
      subjects: parseSnapshotSubjects(parseJsonSafe(row.subjects_json)),
      statuses: parseSnapshotStatuses(parseJsonSafe(row.statuses_json)),
      sessions: [],
    };
  }
  return parseAttendanceSnapshot(row.attendance_payload ?? null, {
    includeSessions: false,
  });
}

function parseAttendanceSnapshot(
  rawText: string | null,
  options: { includeSessions?: boolean } = {}
): ParsedAttendanceSnapshot {
  if (!rawText) return { subjects: [], statuses: [], sessions: [] };
  const includeSessions = options.includeSessions !== false;
  try {
    const raw = JSON.parse(rawText) as Record<string, unknown>;
    if (!raw || typeof raw !== 'object') {
      return { subjects: [], statuses: [], sessions: [] };
    }

    const subjects = parseSnapshotSubjects(raw.subjects);
    const statuses = parseSnapshotStatuses(raw.statuses);

    const sessions: ParsedAttendanceSnapshot['sessions'] = [];
    if (includeSessions && Array.isArray(raw.sessions)) {
      for (const item of raw.sessions) {
        if (!item || typeof item !== 'object') continue;
        const sess = item as Record<string, unknown>;
        if (
          typeof sess.id !== 'string' ||
          !sess.id.trim() ||
          sess.id.length > 128 ||
          typeof sess.date !== 'string' ||
          typeof sess.start_time !== 'string' ||
          typeof sess.end_time !== 'string' ||
          typeof sess.subject_id !== 'string' ||
          typeof sess.status_id !== 'string'
        ) {
          continue;
        }
        const pts = Number(sess.points);
        const updatedAt = Number.isFinite(Number(sess.updated_at)) ? Number(sess.updated_at) : 0;
        const rawCreated = Number(sess.created_at);
        const createdAt =
          Number.isFinite(rawCreated) && rawCreated >= 0 ? rawCreated : updatedAt;
        const trimmedNote =
          typeof sess.note === 'string' && sess.note.trim()
            ? sess.note.trim().slice(0, 2000)
            : undefined;
        sessions.push({
          id: sess.id,
          date: sess.date,
          start_time: sess.start_time,
          end_time: sess.end_time,
          subject_id: sess.subject_id,
          status_id: sess.status_id,
          points: Number.isFinite(pts) && pts >= 0 ? pts : 1,
          note: trimmedNote,
          created_at: createdAt,
          updated_at: updatedAt,
        });
      }
    }

    return { subjects, statuses, sessions };
  } catch {
    return { subjects: [], statuses: [], sessions: [] };
  }
}

async function countUserRooms(db: D1DatabaseLike, userId: string): Promise<number> {
  const rows = await queryAll<{ id: string }>(
    db
      .prepare(
        `SELECT r.id
         FROM room_members m
         JOIN rooms r ON r.id = m.room_id
         WHERE m.user_id = ? AND m.status IN ('accepted', 'pending')`
      )
      .bind(userId)
  );
  return rows.length;
}

function toSharedSubjects(snapshot: ParsedAttendanceSnapshot): RoomSharedSubject[] {
  return [...snapshot.subjects]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }))
    .map((s) => ({
      id: s.id,
      name: s.name,
      color: s.color,
      disabled_mode: s.disabled_mode,
    }));
}

function toSharedStatuses(snapshot: ParsedAttendanceSnapshot): RoomSharedStatus[] {
  return [...snapshot.statuses]
    .filter((st) => !isPendingStatus(st))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base' }))
    .map((st) => ({
      id: st.id,
      label: st.label,
      category: st.category,
      color: st.color,
    }));
}

function computeSessionFingerprint(
  date: string,
  startTime: string,
  endTime: string,
  subjectId: string,
  isExcluded: boolean,
  mappedLocalStatusId?: string | null
): string {
  const base: Array<string | number> = [date, startTime, endTime, subjectId, isExcluded ? 1 : 0];
  if (mappedLocalStatusId) {
    base.push(mappedLocalStatusId);
  }
  return JSON.stringify(base);
}

function parseSessionFingerprint(
  raw: string | null
): {
  date: string;
  startTime: string;
  endTime: string;
  subjectId: string;
  isExcluded: boolean;
} | null {
  if (!raw) return null;
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr) || arr.length < 5) return null;
    const [date, startTime, endTime, subjectId, isExcl] = arr;
    if (
      typeof date !== 'string' ||
      typeof startTime !== 'string' ||
      typeof endTime !== 'string' ||
      typeof subjectId !== 'string'
    ) {
      return null;
    }
    return {
      date,
      startTime,
      endTime,
      subjectId,
      isExcluded: Boolean(isExcl),
    };
  } catch {
    return null;
  }
}

function parseStoredTrustPattern(raw: string | null): TrustPattern {
  if (!raw) return createEmptyTrustPattern();
  try {
    return normalizeTrustPattern(JSON.parse(raw));
  } catch {
    return createEmptyTrustPattern();
  }
}

function isSubjectExcludedOnDate(
  date: string,
  subj?: { disabled_mode: 'none' | 'all' | 'from_date'; disabled_from: string | null }
): boolean {
  if (!subj) return false;
  if (subj.disabled_mode === 'all') return true;
  if (subj.disabled_mode === 'from_date' && subj.disabled_from) {
    return date >= subj.disabled_from;
  }
  return false;
}

async function handleListRooms(db: D1DatabaseLike, user: AuthUser): Promise<Response> {
  const memberRows = await queryAll<RoomMemberListRow>(
    db
      .prepare(
        `SELECT r.id, r.name, r.description, r.icon, r.icon_color, r.code, r.creator_id, r.created_at, r.updated_at,
                m.role, m.status AS membership_status, m.onboarding_completed, m.joined_at
         FROM room_members m
         JOIN rooms r ON r.id = m.room_id
         WHERE m.user_id = ? AND m.status IN ('accepted', 'pending')
         ORDER BY r.created_at DESC`
      )
      .bind(user.id)
  );

  const roomSummaries = await Promise.all(
    memberRows.map(async (row) => {
      const isAccepted = row.membership_status === 'accepted';
      const isCreator = row.creator_id === user.id;

      let memberCount = 0;
      let pendingRequestCount = 0;
      let inheritedCount = 0;

      if (isAccepted) {
        const [countRow, reqCountRow, inhCountRow] = await Promise.all([
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM room_members WHERE room_id = ? AND status = 'accepted'`
            )
            .bind(row.id)
            .first<{ cnt: number }>(),
          isCreator
            ? db
                .prepare(
                  `SELECT COUNT(*) AS cnt FROM room_members WHERE room_id = ? AND status = 'pending'`
                )
                .bind(row.id)
                .first<{ cnt: number }>()
            : Promise.resolve(null),
          db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM room_subject_inheritances
               WHERE room_id = ? AND viewer_user_id = ?`
            )
            .bind(row.id, user.id)
            .first<{ cnt: number }>(),
        ]);

        memberCount = Number(countRow?.cnt ?? 0);
        pendingRequestCount = Number(reqCountRow?.cnt ?? 0);
        inheritedCount = Number(inhCountRow?.cnt ?? 0);
      }

      return {
        isAccepted,
        onboardingCompleted: Boolean(row.onboarding_completed),
        pendingRequestCount,
        summary: {
          id: row.id,
          name: row.name,
          description: row.description ?? null,
          icon: row.icon ?? null,
          iconColor: row.icon_color ?? null,
          code: isAccepted ? formatRoomCode(row.code) : null,
          creatorId: row.creator_id,
          role: (row.role === 'creator' ? 'creator' : 'member') as 'creator' | 'member',
          membershipStatus: (isAccepted ? 'accepted' : 'pending') as 'accepted' | 'pending',
          onboardingCompleted: Boolean(row.onboarding_completed),
          memberCount,
          pendingRequestCount,
          inheritedCount,
          joinedAt: row.joined_at,
          createdAt: row.created_at,
        } satisfies RoomSummary,
      };
    })
  );

  const acceptedRooms: RoomSummary[] = [];
  const pendingRooms: RoomSummary[] = [];
  let unconfiguredCount = 0;
  let pendingApprovalCount = 0;

  for (const item of roomSummaries) {
    if (item.isAccepted) {
      acceptedRooms.push(item.summary);
      pendingApprovalCount += item.pendingRequestCount;
      if (!item.onboardingCompleted) {
        unconfiguredCount += 1;
      }
    } else {
      pendingRooms.push(item.summary);
    }
  }

  return jsonResponse({
    rooms: acceptedRooms,
    pendingRooms,
    unconfiguredCount,
    pendingApprovalCount,
  });
}

async function handleCreateRoom(
  request: Request,
  db: D1DatabaseLike,
  user: AuthUser
): Promise<Response> {
  const bodyRes = await readRoomJsonBody(request);
  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const body = bodyRes.data;
  if (!body) {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const rawName = typeof body.name === 'string' ? body.name.trim() : '';
  if (rawName.length < 2 || rawName.length > 80) {
    return jsonResponse({ error: 'Room name must be between 2 and 80 characters.' }, 400);
  }
  const rawDesc = typeof body.description === 'string' ? body.description.trim() : '';
  const description = rawDesc ? rawDesc.slice(0, 200) : null;

  const iconCheck = normalizeRoomIconInput(body.icon);
  if (!iconCheck.ok) {
    return jsonResponse({ error: iconCheck.error }, 400);
  }
  const colorCheck = normalizeRoomIconColorInput(body.iconColor);
  if (!colorCheck.ok) {
    return jsonResponse({ error: colorCheck.error }, 400);
  }
  const roomIcon = iconCheck.value;
  const roomIconColor = colorCheck.value;

  if ((await countUserRooms(db, user.id)) >= MAX_ROOMS_PER_USER) {
    return jsonResponse(
      { error: `Room limit reached (maximum ${MAX_ROOMS_PER_USER} rooms per account).` },
      429
    );
  }

  const roomId = globalThis.crypto.randomUUID();
  const nowIso = new Date().toISOString();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateRoomCode();
    try {
      await runBatch(db, [
        db
          .prepare(
            `INSERT INTO rooms (id, name, description, icon, icon_color, code, creator_id, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            roomId,
            rawName,
            description,
            roomIcon,
            roomIconColor,
            code,
            user.id,
            nowIso,
            nowIso
          ),
        db
          .prepare(
            `INSERT INTO room_members (room_id, user_id, role, status, onboarding_completed, joined_at, accepted_at)
             VALUES (?, ?, 'creator', 'accepted', 1, ?, ?)`
          )
          .bind(roomId, user.id, nowIso, nowIso),
      ]);

      const room: RoomSummary = {
        id: roomId,
        name: rawName,
        description,
        icon: roomIcon,
        iconColor: roomIconColor,
        code: formatRoomCode(code),
        creatorId: user.id,
        role: 'creator',
        membershipStatus: 'accepted',
        onboardingCompleted: true,
        memberCount: 1,
        pendingRequestCount: 0,
        inheritedCount: 0,
        joinedAt: nowIso,
        createdAt: nowIso,
      };
      return jsonResponse({ room }, 201);
    } catch (err) {
      if (isUniqueConstraintError(err) && attempt < 4) {
        continue;
      }
      throw err;
    }
  }

  return jsonResponse({ error: 'Failed to allocate unique room code.' }, 500);
}

async function handleJoinRoom(
  request: Request,
  db: D1DatabaseLike,
  env: CloudEnv,
  user: AuthUser,
  waitUntil?: (promise: Promise<unknown>) => void
): Promise<Response> {
  const clientIp = getClientIp(request);
  const rateKeys = buildRateLimitKeys('room_join', clientIp, user.id);
  const blocked = await checkRateLimits(db, rateKeys);
  if (blocked !== null) {
    return rateLimitResponse(blocked);
  }

  const bodyRes = await readRoomJsonBody(request);
  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const body = bodyRes.data;
  if (!body) {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const normalizedCode =
    typeof body.code === 'string' ? normalizeRoomCode(body.code) : '';
  if (normalizedCode.length < 6 || normalizedCode.length > 16) {
    return jsonResponse({ error: 'Enter a valid room invite code.' }, 400);
  }

  const room = await db
    .prepare(
      `SELECT id, name, description, icon, icon_color, code, creator_id, created_at, updated_at
       FROM rooms WHERE code = ?`
    )
    .bind(normalizedCode)
    .first<RoomRow>();

  if (!room) {
    if (clientIp) {
      await recordRateLimitFailure(db, `room_join:ip:${clientIp}`, 20, 900, 900);
    }
    await recordRateLimitFailure(db, `room_join:u:${user.id}`, 10, 900, 900);
    return jsonResponse({ error: 'No room matches that invite code.' }, 404);
  }

  await clearRateLimit(db, `room_join:u:${user.id}`);

  const existing = await db
    .prepare('SELECT status FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(room.id, user.id)
    .first<{ status: string }>();

  const nowIso = new Date().toISOString();

  if (existing?.status === 'accepted') {
    return jsonResponse({ error: 'You are already a member of this room.' }, 409);
  }
  if (existing?.status === 'pending') {
    return jsonResponse(
      {
        ok: true,
        status: 'pending',
        roomId: room.id,
        roomName: room.name,
        message: 'Join request already sent — waiting for the room creator to accept.',
      },
      200
    );
  }
  if (existing?.status === 'rejected' || existing?.status === 'blocked') {
    return jsonResponse(
      { error: 'Your request to join this room was declined.' },
      403
    );
  }

  if ((await countUserRooms(db, user.id)) >= MAX_ROOMS_PER_USER) {
    return jsonResponse(
      { error: `Room limit reached (maximum ${MAX_ROOMS_PER_USER} rooms per account).` },
      429
    );
  }

  const submitRateKey = `room_join_submit:u:${user.id}`;
  const submitBlocked = await checkRateLimits(db, [submitRateKey]);
  if (submitBlocked !== null) {
    return rateLimitResponse(submitBlocked);
  }
  await recordRateLimitFailure(db, submitRateKey, 20, 3600, 3600);

  await db
    .prepare(
      `INSERT INTO room_members (room_id, user_id, role, status, onboarding_completed, joined_at, accepted_at)
       VALUES (?, ?, 'member', 'pending', 0, ?, NULL)`
    )
    .bind(room.id, user.id, nowIso)
    .run();

  const pairPushKey = `room_join_push:u:${user.id}:r:${room.id}`;
  const userPushKey = `room_join_push:u:${user.id}`;
  const pushBlocked = await checkRateLimits(db, [pairPushKey, userPushKey]);
  if (pushBlocked === null) {
    await Promise.all([
      recordRateLimitFailure(db, pairPushKey, 1, 900, 900),
      recordRateLimitFailure(db, userPushKey, 10, 3600, 3600),
    ]);
    const requesterName = (user.displayName || user.username || 'Someone').trim().slice(0, 60);
    schedulePush(
      sendPushToUser(db, env, room.creator_id, {
        type: 'room_join_request',
        title: `Join request: ${room.name}`,
        body: `${requesterName} requested to join ${room.name}.`,
        url: `/?room=${encodeURIComponent(room.id)}`,
        tag: `room:${room.id}:request:${user.id}`,
      }),
      waitUntil
    );
  }

  return jsonResponse(
    {
      ok: true,
      status: 'pending',
      roomId: room.id,
      roomName: room.name,
    },
    201
  );
}

async function handleGetInvitePreview(
  request: Request,
  db: D1DatabaseLike,
  env: CloudEnv,
  rawCode: string
): Promise<Response> {
  const clientIp = getClientIp(request);
  const rateKeys = clientIp ? [`room_invite_lookup:ip:${clientIp}`] : [];
  if (rateKeys.length > 0) {
    const blocked = await checkRateLimits(db, rateKeys);
    if (blocked !== null) {
      return rateLimitResponse(blocked);
    }
  }

  const normalizedCode = normalizeRoomCode(rawCode);
  if (normalizedCode.length < 6 || normalizedCode.length > 16) {
    if (clientIp) {
      await recordRateLimitFailure(db, `room_invite_lookup:ip:${clientIp}`, 25, 900, 900);
    }
    return jsonResponse({ error: 'This invite link is invalid or has expired.' }, 404);
  }

  const room = await db
    .prepare(
      `SELECT id, name, description, icon, icon_color, code, creator_id
       FROM rooms WHERE code = ?`
    )
    .bind(normalizedCode)
    .first<RoomRow>();

  if (!room) {
    if (clientIp) {
      await recordRateLimitFailure(db, `room_invite_lookup:ip:${clientIp}`, 25, 900, 900);
    }
    return jsonResponse({ error: 'This invite link is invalid or has expired.' }, 404);
  }

  const viewer = await authenticateSession(request, env);

  const [countRow, creatorRow, membershipRow] = await Promise.all([
    db
      .prepare("SELECT COUNT(*) AS cnt FROM room_members WHERE room_id = ? AND status = 'accepted'")
      .bind(room.id)
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT u.id, u.username, u.display_name, a.updated_at AS avatar_updated_at
         FROM users u
         LEFT JOIN user_avatars a ON a.user_id = u.id
         WHERE u.id = ?`
      )
      .bind(room.creator_id)
      .first<{
        id: string;
        username: string;
        display_name: string;
        avatar_updated_at: string | null;
      }>(),
    viewer
      ? db
          .prepare('SELECT status FROM room_members WHERE room_id = ? AND user_id = ?')
          .bind(room.id, viewer.id)
          .first<{ status: string }>()
      : Promise.resolve(null),
  ]);

  let membershipStatus: 'none' | RoomMemberStatus = 'none';
  if (
    membershipRow?.status === 'accepted' ||
    membershipRow?.status === 'pending'
  ) {
    membershipStatus = membershipRow.status;
  } else if (
    membershipRow?.status === 'rejected' ||
    membershipRow?.status === 'blocked'
  ) {
    membershipStatus = 'rejected';
  }

  const preview: RoomInvitePreview = {
    room: {
      id: membershipStatus === 'accepted' ? room.id : null,
      name: room.name,
      description: room.description ?? null,
      icon: room.icon ?? null,
      iconColor: room.icon_color ?? null,
      code: formatRoomCode(room.code),
      memberCount: Number(countRow?.cnt ?? 0),
    },
    inviter: {
      displayName: creatorRow?.display_name || creatorRow?.username || 'Room creator',
      username: creatorRow?.username || 'creator',
      avatarUrl:
        membershipStatus === 'accepted' && creatorRow
          ? buildAvatarUrl(creatorRow.avatar_updated_at, creatorRow.id)
          : null,
    },
    viewer: {
      authenticated: Boolean(viewer),
      membershipStatus,
      googleEnabled: isGoogleConfigured(env),
    },
  };

  return jsonResponse(preview);
}

async function getAcceptedRoomOrError(
  db: D1DatabaseLike,
  roomId: string,
  userId: string
): Promise<{ room: RoomRow; membership: { role: string; status: string; onboarding_completed: number; joined_at: string } } | Response> {
  const [room, membership] = await Promise.all([
    db
      .prepare(
        'SELECT id, name, description, icon, icon_color, code, creator_id, created_at, updated_at FROM rooms WHERE id = ?'
      )
      .bind(roomId)
      .first<RoomRow>(),
    db
      .prepare(
        'SELECT role, status, onboarding_completed, joined_at FROM room_members WHERE room_id = ? AND user_id = ?'
      )
      .bind(roomId, userId)
      .first<{ role: string; status: string; onboarding_completed: number; joined_at: string }>(),
  ]);

  if (!room) {
    return jsonResponse({ error: 'Room not found.' }, 404);
  }

  if (!membership || membership.status !== 'accepted') {
    return jsonResponse(
      {
        error:
          membership?.status === 'pending'
            ? 'Waiting for the room creator to accept your join request.'
            : 'You do not have access to this room.',
      },
      403
    );
  }

  return { room, membership };
}

async function handleGetRoomDetail(
  db: D1DatabaseLike,
  roomId: string,
  user: AuthUser
): Promise<Response> {
  const access = await getAcceptedRoomOrError(db, roomId, user.id);
  if (access instanceof Response) return access;

  const { room, membership } = access;
  const isCreator = room.creator_id === user.id;

  const [
    memberRows,
    rejectedRows,
    prefRows,
    inheritanceRows,
    statusInheritanceRows,
  ] = await Promise.all([
    queryAll<RoomMemberJoinedUserRow>(
      db
        .prepare(
          `SELECT m.user_id, m.role, m.status, m.onboarding_completed, m.joined_at, m.accepted_at,
                  u.username, u.display_name, a.updated_at AS avatar_updated_at,
                  CASE
                    WHEN m.status = 'accepted' AND att.payload IS NOT NULL AND json_valid(att.payload) AND json_type(att.payload, '$.subjects') = 'array'
                    THEN json_extract(att.payload, '$.subjects')
                    ELSE NULL
                  END AS subjects_json,
                  CASE
                    WHEN m.status = 'accepted' AND att.payload IS NOT NULL AND json_valid(att.payload) AND json_type(att.payload, '$.statuses') = 'array'
                    THEN json_extract(att.payload, '$.statuses')
                    ELSE NULL
                  END AS statuses_json
           FROM room_members m
           JOIN users u ON u.id = m.user_id
           LEFT JOIN user_avatars a ON a.user_id = u.id
           LEFT JOIN user_attendance att ON att.user_id = u.id
           WHERE m.room_id = ?
             AND (m.status = 'accepted' OR (? = 1 AND m.status = 'pending'))
           ORDER BY CASE WHEN m.role = 'creator' THEN 0 ELSE 1 END, m.joined_at ASC`
        )
        .bind(roomId, isCreator ? 1 : 0)
    ),
    isCreator
      ? queryAll<{
          user_id: string;
          joined_at: string;
          username: string;
          display_name: string;
        }>(
          db
            .prepare(
              `SELECT m.user_id, m.joined_at, u.username, u.display_name
               FROM room_members m
               JOIN users u ON u.id = m.user_id
               WHERE m.room_id = ? AND m.status = 'rejected'
               ORDER BY m.joined_at DESC
               LIMIT ?`
            )
            .bind(roomId, MAX_REJECTED_REQUESTS + 1)
        )
      : Promise.resolve([]),
    queryAll<RoomPreferenceRow>(
        db
          .prepare(
            `SELECT room_id, viewer_user_id, target_user_id, is_muted, is_trusted, trust_pattern_json, sessions_since_ms, updated_at
             FROM room_member_preferences
             WHERE room_id = ? AND viewer_user_id = ?`
          )
          .bind(roomId, user.id)
      ),
      queryAll<RoomInheritanceRow>(
        db
          .prepare(
            `SELECT id, room_id, viewer_user_id, source_user_id, source_subject_id, source_subject_name, local_subject_id, created_at
             FROM room_subject_inheritances
             WHERE room_id = ? AND viewer_user_id = ?`
          )
          .bind(roomId, user.id)
      ),
      queryAll<RoomStatusInheritanceRow>(
        db
          .prepare(
            `SELECT id, room_id, viewer_user_id, source_user_id, source_status_id, source_status_label, local_status_id, created_at
             FROM room_status_inheritances
             WHERE room_id = ? AND viewer_user_id = ?`
          )
          .bind(roomId, user.id)
      ),
    ]);

  const prefMap = new Map<string, RoomMemberPreference>();
  for (const p of prefRows) {
    const isMuted = Boolean(p.is_muted);
    prefMap.set(p.target_user_id, {
      targetUserId: p.target_user_id,
      isMuted,
      isTrusted: isMuted ? false : Boolean(p.is_trusted),
      trustPattern: parseStoredTrustPattern(p.trust_pattern_json),
      sessionsSinceMs:
        typeof p.sessions_since_ms === 'number' && Number.isFinite(p.sessions_since_ms)
          ? p.sessions_since_ms
          : null,
    });
  }

  const inheritances: RoomSubjectInheritance[] = inheritanceRows.map((row) => ({
    id: row.id,
    sourceUserId: row.source_user_id,
    sourceSubjectId: row.source_subject_id,
    sourceSubjectName: row.source_subject_name,
    localSubjectId: row.local_subject_id,
  }));

  const statusInheritances: RoomStatusInheritance[] = statusInheritanceRows.map((row) => ({
    id: row.id,
    sourceUserId: row.source_user_id,
    sourceStatusId: row.source_status_id,
    sourceStatusLabel: row.source_status_label,
    localStatusId: row.local_status_id,
  }));

  const members: RoomMemberDetail[] = [];
  const joinRequests: RoomJoinRequest[] = [];
  const rejectedRequests: RoomJoinRequest[] = [];

  for (const m of memberRows) {
    const profile: RoomUserProfile = {
      id: m.user_id,
      username: m.username,
      displayName: m.display_name || m.username,
      avatarUrl: buildAvatarUrl(m.avatar_updated_at, m.user_id),
    };

    if (m.status === 'accepted') {
      const snapshot = parseMemberSnapshotMetadata(m);
      members.push({
        user: profile,
        role: m.role === 'creator' ? 'creator' : 'member',
        joinedAt: m.joined_at,
        acceptedAt: m.accepted_at,
        subjects: toSharedSubjects(snapshot),
        statuses: toSharedStatuses(snapshot),
        preference:
          m.user_id === user.id
            ? null
            : prefMap.get(m.user_id) ?? {
                targetUserId: m.user_id,
                isMuted: false,
                isTrusted: false,
                trustPattern: createEmptyTrustPattern(),
              },
      });
    } else if (m.status === 'pending' && isCreator) {
      joinRequests.push({
        user: profile,
        requestedAt: m.joined_at,
      });
    }
  }

  const rejectedRequestsHasMore = isCreator && rejectedRows.length > MAX_REJECTED_REQUESTS;
  if (isCreator) {
    for (const r of rejectedRows.slice(0, MAX_REJECTED_REQUESTS)) {
      rejectedRequests.push({
        user: {
          id: r.user_id,
          username: r.username,
          displayName: r.display_name || r.username,
          avatarUrl: null,
        },
        requestedAt: r.joined_at,
      });
    }
  }

  const visibleMemberStatusKeys = new Set<string>();
  for (const member of members) {
    for (const st of member.statuses ?? []) {
      visibleMemberStatusKeys.add(`${member.user.id}:${st.id}`);
    }
  }
  const visibleStatusInheritances = statusInheritances.filter((sInh) =>
    visibleMemberStatusKeys.has(`${sInh.sourceUserId}:${sInh.sourceStatusId}`)
  );

  const detail: RoomDetail = {
    room: {
      id: room.id,
      name: room.name,
      description: room.description ?? null,
      icon: room.icon ?? null,
      iconColor: room.icon_color ?? null,
      code: formatRoomCode(room.code),
      creatorId: room.creator_id,
      role: membership.role === 'creator' ? 'creator' : 'member',
      membershipStatus: 'accepted',
      onboardingCompleted: Boolean(membership.onboarding_completed),
      memberCount: members.length,
      pendingRequestCount: joinRequests.length,
      inheritedCount: inheritances.length,
      joinedAt: membership.joined_at,
      createdAt: room.created_at,
    },
    members,
    joinRequests,
    rejectedRequests,
    ...(rejectedRequestsHasMore ? { rejectedRequestsHasMore: true } : {}),
    inheritances,
    statusInheritances: visibleStatusInheritances,
  };

  return jsonResponse(detail);
}

async function handleReviewJoinRequest(
  request: Request,
  db: D1DatabaseLike,
  env: CloudEnv,
  roomId: string,
  targetUserId: string,
  user: AuthUser,
  waitUntil?: (promise: Promise<unknown>) => void
): Promise<Response> {
  const access = await getAcceptedRoomOrError(db, roomId, user.id);
  if (access instanceof Response) return access;
  if (access.room.creator_id !== user.id) {
    return jsonResponse(
      { error: 'Only the room creator can accept or reject join requests.' },
      403
    );
  }

  const [bodyRes, targetRow] = await Promise.all([
    readRoomJsonBody(request),
    db
      .prepare('SELECT status FROM room_members WHERE room_id = ? AND user_id = ?')
      .bind(roomId, targetUserId)
      .first<{ status: string }>(),
  ]);

  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const action = bodyRes.data?.action;
  if (action !== 'accept' && action !== 'reject' && action !== 'dismiss') {
    return jsonResponse(
      { error: 'Action must be "accept", "reject", or "dismiss".' },
      400
    );
  }

  const nowIso = new Date().toISOString();
  if (action === 'accept') {
    if (!targetRow || targetRow.status !== 'pending') {
      return jsonResponse({ error: 'Pending join request not found.' }, 404);
    }

    const updateRes = (await db
      .prepare(
        `UPDATE room_members
         SET status = 'accepted', accepted_at = ?, onboarding_completed = 0
         WHERE room_id = ? AND user_id = ? AND status = 'pending'`
      )
      .bind(nowIso, roomId, targetUserId)
      .run()) as D1RunResultLike | undefined;

    if (updateRes?.meta?.changes === 0) {
      return jsonResponse({ error: 'Pending join request not found.' }, 404);
    }

    schedulePush(
      sendPushToUser(db, env, targetUserId, {
        type: 'room_join_accepted',
        title: 'Request accepted',
        body: `You joined ${access.room.name}.`,
        url: `/?room=${encodeURIComponent(roomId)}`,
        tag: `room:${roomId}:accepted`,
      }),
      waitUntil
    );

    return jsonResponse({ ok: true, action, previousStatus: 'pending' });
  }

  if (action === 'dismiss') {
    if (!targetRow || targetRow.status !== 'rejected') {
      return jsonResponse({ error: 'Declined join request not found.' }, 404);
    }

    const updateRes = (await db
      .prepare(
        `UPDATE room_members
         SET status = 'blocked', accepted_at = NULL
         WHERE room_id = ? AND user_id = ? AND status = 'rejected'`
      )
      .bind(roomId, targetUserId)
      .run()) as D1RunResultLike | undefined;

    if (updateRes?.meta?.changes === 0) {
      return jsonResponse({ error: 'Declined join request not found.' }, 404);
    }

    return jsonResponse({ ok: true, action, previousStatus: 'rejected' });
  }

  if (!targetRow || targetRow.status !== 'pending') {
    return jsonResponse({ error: 'Pending join request not found.' }, 404);
  }

  const updateRes = (await db
    .prepare(
      `UPDATE room_members
       SET status = 'rejected', accepted_at = NULL
       WHERE room_id = ? AND user_id = ? AND status = 'pending'`
    )
    .bind(roomId, targetUserId)
    .run()) as D1RunResultLike | undefined;

  if (updateRes?.meta?.changes === 0) {
    return jsonResponse({ error: 'Pending join request not found.' }, 404);
  }

  schedulePush(
    sendPushToUser(db, env, targetUserId, {
      type: 'room_join_rejected',
      title: 'Request declined',
      body: `Your request to join ${access.room.name} was declined.`,
      url: '/',
      tag: `room:${roomId}:rejected`,
    }),
    waitUntil
  );

  return jsonResponse({ ok: true, action, previousStatus: 'pending' });
}

async function handleRegenerateRoomCode(
  db: D1DatabaseLike,
  roomId: string,
  user: AuthUser
): Promise<Response> {
  const access = await getAcceptedRoomOrError(db, roomId, user.id);
  if (access instanceof Response) return access;
  if (access.room.creator_id !== user.id) {
    return jsonResponse({ error: 'Only the room creator can regenerate the room code.' }, 403);
  }

  const nowIso = new Date().toISOString();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const nextCode = generateRoomCode();
    try {
      await db
        .prepare('UPDATE rooms SET code = ?, updated_at = ? WHERE id = ?')
        .bind(nextCode, nowIso, roomId)
        .run();
      return jsonResponse({ ok: true, code: formatRoomCode(nextCode) });
    } catch (err) {
      if (isUniqueConstraintError(err) && attempt < 4) continue;
      throw err;
    }
  }
  return jsonResponse({ error: 'Failed to regenerate room code.' }, 500);
}

async function handleRemoveMember(
  db: D1DatabaseLike,
  roomId: string,
  targetUserId: string,
  user: AuthUser
): Promise<Response> {
  const room = await db
    .prepare('SELECT id, creator_id FROM rooms WHERE id = ?')
    .bind(roomId)
    .first<{ id: string; creator_id: string }>();

  if (!room) {
    return jsonResponse({ error: 'Room not found.' }, 404);
  }

  const isSelf = targetUserId === user.id;
  const isCreator = room.creator_id === user.id;

  if (!isSelf && !isCreator) {
    return jsonResponse({ error: 'Only the room creator can remove other members.' }, 403);
  }
  if (targetUserId === room.creator_id) {
    return jsonResponse(
      { error: 'Room creator cannot leave directly; delete the room instead.' },
      400
    );
  }

  const targetMember = await db
    .prepare('SELECT role, status FROM room_members WHERE room_id = ? AND user_id = ?')
    .bind(roomId, targetUserId)
    .first<{ role: string; status: string }>();

  if (!targetMember) {
    return jsonResponse({ error: 'Membership not found.' }, 404);
  }
  if (!isCreator && (targetMember.status === 'rejected' || targetMember.status === 'blocked')) {
    return jsonResponse(
      { error: 'Rejected join requests cannot be withdrawn.' },
      403
    );
  }

  const expectedStatus = targetMember.status;
  const statements: D1PreparedStatementLike[] = [
    db
      .prepare(
        `DELETE FROM room_suggestion_states
         WHERE room_id = ? AND (viewer_user_id = ? OR source_user_id = ?)
           AND EXISTS (SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? AND status = ?)`
      )
      .bind(roomId, targetUserId, targetUserId, roomId, targetUserId, expectedStatus),
    db
      .prepare(
        `DELETE FROM room_status_inheritances
         WHERE room_id = ? AND (viewer_user_id = ? OR source_user_id = ?)
           AND EXISTS (SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? AND status = ?)`
      )
      .bind(roomId, targetUserId, targetUserId, roomId, targetUserId, expectedStatus),
    db
      .prepare(
        `DELETE FROM room_subject_inheritances
         WHERE room_id = ? AND (viewer_user_id = ? OR source_user_id = ?)
           AND EXISTS (SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? AND status = ?)`
      )
      .bind(roomId, targetUserId, targetUserId, roomId, targetUserId, expectedStatus),
    db
      .prepare(
        `DELETE FROM room_member_preferences
         WHERE room_id = ? AND (viewer_user_id = ? OR target_user_id = ?)
           AND EXISTS (SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ? AND status = ?)`
      )
      .bind(roomId, targetUserId, targetUserId, roomId, targetUserId, expectedStatus),
    db
      .prepare('DELETE FROM room_members WHERE room_id = ? AND user_id = ? AND status = ?')
      .bind(roomId, targetUserId, expectedStatus),
  ];

  let batchResults: D1RunResultLike[] = [];
  if (typeof db.batch === 'function') {
    batchResults = (await db.batch(statements)) as D1RunResultLike[];
  } else {
    for (const stmt of statements) {
      batchResults.push((await stmt.run()) as D1RunResultLike);
    }
  }

  const deleteMemberResult = batchResults[batchResults.length - 1];
  if (deleteMemberResult?.meta?.changes === 0) {
    return jsonResponse(
      { error: 'Membership changed before the request completed. Please refresh.' },
      409
    );
  }

  return jsonResponse({ ok: true, removedStatus: expectedStatus });
}

async function handleDeleteRoom(
  db: D1DatabaseLike,
  roomId: string,
  user: AuthUser
): Promise<Response> {
  const access = await getAcceptedRoomOrError(db, roomId, user.id);
  if (access instanceof Response) return access;
  if (access.room.creator_id !== user.id) {
    return jsonResponse({ error: 'Only the room creator can delete this room.' }, 403);
  }

  await runBatch(db, [
    db.prepare('DELETE FROM room_suggestion_states WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM room_status_inheritances WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM room_subject_inheritances WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM room_member_preferences WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM room_members WHERE room_id = ?').bind(roomId),
    db.prepare('DELETE FROM rooms WHERE id = ?').bind(roomId),
  ]);

  return jsonResponse({ ok: true });
}

async function handleUpdateRoom(
  request: Request,
  db: D1DatabaseLike,
  roomId: string,
  user: AuthUser
): Promise<Response> {
  const access = await getAcceptedRoomOrError(db, roomId, user.id);
  if (access instanceof Response) return access;
  if (access.room.creator_id !== user.id) {
    return jsonResponse(
      { error: 'Only the room creator can update room appearance.' },
      403
    );
  }
  const bodyRes = await readRoomJsonBody(request);

  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const body = bodyRes.data;
  if (!body) {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const hasIcon = Object.prototype.hasOwnProperty.call(body, 'icon');
  const hasColor = Object.prototype.hasOwnProperty.call(body, 'iconColor');
  if (!hasIcon && !hasColor) {
    return jsonResponse({ error: 'Provide icon or iconColor to update.' }, 400);
  }

  let nextIcon = access.room.icon ?? null;
  if (hasIcon) {
    const iconCheck = normalizeRoomIconInput(body.icon);
    if (!iconCheck.ok) {
      return jsonResponse({ error: iconCheck.error }, 400);
    }
    nextIcon = iconCheck.value;
  }

  let nextIconColor = access.room.icon_color ?? null;
  if (hasColor) {
    const colorCheck = normalizeRoomIconColorInput(body.iconColor);
    if (!colorCheck.ok) {
      return jsonResponse({ error: colorCheck.error }, 400);
    }
    nextIconColor = colorCheck.value;
  }

  const nowIso = new Date().toISOString();
  await db
    .prepare('UPDATE rooms SET icon = ?, icon_color = ?, updated_at = ? WHERE id = ?')
    .bind(nextIcon, nextIconColor, nowIso, roomId)
    .run();

  return jsonResponse({
    ok: true,
    icon: nextIcon,
    iconColor: nextIconColor,
  });
}

async function handleSaveInheritances(
  request: Request,
  db: D1DatabaseLike,
  roomId: string,
  user: AuthUser
): Promise<Response> {
  const access = await getAcceptedRoomOrError(db, roomId, user.id);
  if (access instanceof Response) return access;

  const [bodyRes, acceptedMemberRows, existingInheritances] = await Promise.all([
    readRoomJsonBody(request),
    queryAll<{ user_id: string }>(
      db
        .prepare("SELECT user_id FROM room_members WHERE room_id = ? AND status = 'accepted'")
        .bind(roomId)
    ),
    queryAll<{
      source_user_id: string;
      source_subject_id: string;
      sessions_since_ms?: number | null;
    }>(
      db
        .prepare(
          `SELECT source_user_id, source_subject_id, sessions_since_ms
           FROM room_subject_inheritances
           WHERE room_id = ? AND viewer_user_id = ?`
        )
        .bind(roomId, user.id)
    ),
  ]);

  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const body = bodyRes.data;
  const hasSubjectItems = Boolean(body && Array.isArray(body.items));
  const hasStatusItems = Boolean(body && Array.isArray(body.statusItems));
  if (
    !body ||
    (!hasSubjectItems && !hasStatusItems) ||
    (hasSubjectItems && (body.items as unknown[]).length > MAX_INHERITANCES_PER_ROOM) ||
    (hasStatusItems && (body.statusItems as unknown[]).length > MAX_INHERITANCES_PER_ROOM)
  ) {
    return jsonResponse({ error: 'Invalid inheritances payload.' }, 400);
  }

  const validSourceIds = new Set(
    acceptedMemberRows.map((r) => r.user_id).filter((id) => id !== user.id)
  );

  const deduped = new Map<
    string,
    {
      sourceUserId: string;
      sourceSubjectId: string;
      sourceSubjectName: string;
      localSubjectId: string;
    }
  >();

  if (hasSubjectItems) {
    for (const rawItem of body.items as unknown[]) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
        return jsonResponse({ error: 'Invalid inheritance item.' }, 400);
      }
      const item = rawItem as Record<string, unknown>;
      const sourceUserId = typeof item.sourceUserId === 'string' ? item.sourceUserId.trim() : '';
      const sourceSubjectId =
        typeof item.sourceSubjectId === 'string' ? item.sourceSubjectId.trim() : '';
      const sourceSubjectName =
        typeof item.sourceSubjectName === 'string' ? item.sourceSubjectName.trim() : '';
      const localSubjectId =
        typeof item.localSubjectId === 'string' ? item.localSubjectId.trim() : '';

      if (
        !sourceUserId ||
        !sourceSubjectId ||
        !sourceSubjectName ||
        !localSubjectId ||
        sourceUserId.length > 128 ||
        sourceSubjectId.length > 128 ||
        sourceSubjectName.length > 200 ||
        localSubjectId.length > 128
      ) {
        return jsonResponse({ error: 'Invalid inheritance fields.' }, 400);
      }
      if (!validSourceIds.has(sourceUserId)) {
        return jsonResponse({ error: 'Referenced member is not in this room.' }, 400);
      }

      deduped.set(`${sourceUserId}:${sourceSubjectId}`, {
        sourceUserId,
        sourceSubjectId,
        sourceSubjectName,
        localSubjectId,
      });
    }
  }

  const dedupedStatuses = new Map<
    string,
    {
      sourceUserId: string;
      sourceStatusId: string;
      sourceStatusLabel: string;
      localStatusId: string;
    }
  >();

  if (hasStatusItems) {
    for (const rawItem of body.statusItems as unknown[]) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
        return jsonResponse({ error: 'Invalid status inheritance item.' }, 400);
      }
      const item = rawItem as Record<string, unknown>;
      const sourceUserId = typeof item.sourceUserId === 'string' ? item.sourceUserId.trim() : '';
      const sourceStatusId =
        typeof item.sourceStatusId === 'string' ? item.sourceStatusId.trim() : '';
      const sourceStatusLabel =
        typeof item.sourceStatusLabel === 'string' ? item.sourceStatusLabel.trim() : '';
      const localStatusId =
        typeof item.localStatusId === 'string' ? item.localStatusId.trim() : '';

      if (
        !sourceUserId ||
        !sourceStatusId ||
        !sourceStatusLabel ||
        !localStatusId ||
        sourceUserId.length > 128 ||
        sourceStatusId.length > 128 ||
        sourceStatusLabel.length > 120 ||
        localStatusId.length > 128
      ) {
        return jsonResponse({ error: 'Invalid status inheritance fields.' }, 400);
      }
      if (!validSourceIds.has(sourceUserId)) {
        return jsonResponse({ error: 'Referenced member is not in this room.' }, 400);
      }

      dedupedStatuses.set(`${sourceUserId}:${sourceStatusId}`, {
        sourceUserId,
        sourceStatusId,
        sourceStatusLabel,
        localStatusId,
      });
    }
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const completeOnboarding = body.completeOnboarding !== false;
  const statements: D1PreparedStatementLike[] = [];

  if (hasSubjectItems) {
    const prevSinceByPair = new Map<string, number | null>();
    for (const row of existingInheritances) {
      prevSinceByPair.set(
        `${row.source_user_id}:${row.source_subject_id}`,
        typeof row.sessions_since_ms === 'number' && Number.isFinite(row.sessions_since_ms)
          ? row.sessions_since_ms
          : null
      );
    }

    const wasOnboarded = Boolean(access.membership.onboarding_completed);
    statements.push(
      db
        .prepare('DELETE FROM room_subject_inheritances WHERE room_id = ? AND viewer_user_id = ?')
        .bind(roomId, user.id)
    );

    for (const [pairKey, entry] of deduped.entries()) {
      const sessionsSinceMs = prevSinceByPair.has(pairKey)
        ? prevSinceByPair.get(pairKey) ?? null
        : wasOnboarded
          ? nowMs
          : null;
      statements.push(
        db
          .prepare(
            `INSERT INTO room_subject_inheritances
             (id, room_id, viewer_user_id, source_user_id, source_subject_id, source_subject_name, local_subject_id, sessions_since_ms, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            globalThis.crypto.randomUUID(),
            roomId,
            user.id,
            entry.sourceUserId,
            entry.sourceSubjectId,
            entry.sourceSubjectName,
            entry.localSubjectId,
            sessionsSinceMs,
            nowIso
          )
      );
    }
  }

  if (hasStatusItems) {
    statements.push(
      db
        .prepare('DELETE FROM room_status_inheritances WHERE room_id = ? AND viewer_user_id = ?')
        .bind(roomId, user.id)
    );
    for (const entry of dedupedStatuses.values()) {
      statements.push(
        db
          .prepare(
            `INSERT INTO room_status_inheritances
             (id, room_id, viewer_user_id, source_user_id, source_status_id, source_status_label, local_status_id, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .bind(
            globalThis.crypto.randomUUID(),
            roomId,
            user.id,
            entry.sourceUserId,
            entry.sourceStatusId,
            entry.sourceStatusLabel,
            entry.localStatusId,
            nowIso
          )
      );
    }
  }

  if (completeOnboarding) {
    statements.push(
      db
        .prepare('UPDATE room_members SET onboarding_completed = 1 WHERE room_id = ? AND user_id = ?')
        .bind(roomId, user.id)
    );
  }

  await runBatch(db, statements);
  return jsonResponse({ ok: true, count: deduped.size, statusCount: dedupedStatuses.size });
}

async function handleSaveMemberPreferences(
  request: Request,
  db: D1DatabaseLike,
  roomId: string,
  targetUserId: string,
  user: AuthUser
): Promise<Response> {
  const access = await getAcceptedRoomOrError(db, roomId, user.id);
  if (access instanceof Response) return access;

  if (targetUserId === user.id) {
    return jsonResponse({ error: 'Cannot set member preferences on yourself.' }, 400);
  }

  const targetMember = await db
    .prepare("SELECT status FROM room_members WHERE room_id = ? AND user_id = ? AND status = 'accepted'")
    .bind(roomId, targetUserId)
    .first<{ status: string }>();

  if (!targetMember) {
    return jsonResponse({ error: 'Target member is not accepted in this room.' }, 404);
  }

  const [bodyRes, existing] = await Promise.all([
    readRoomJsonBody(request),
    db
      .prepare(
        `SELECT is_muted, is_trusted, trust_pattern_json, sessions_since_ms
         FROM room_member_preferences
         WHERE room_id = ? AND viewer_user_id = ? AND target_user_id = ?`
      )
      .bind(roomId, user.id, targetUserId)
      .first<{
        is_muted: number;
        is_trusted: number;
        trust_pattern_json: string | null;
        sessions_since_ms?: number | null;
      }>(),
  ]);

  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const body = bodyRes.data;
  if (!body) {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  if (body.isMuted === true && body.isTrusted === true) {
    return jsonResponse(
      { error: 'A member cannot be both Muted and Trusted at the same time.' },
      400
    );
  }

  const prevMuted = Boolean(existing?.is_muted);
  const prevTrusted = !prevMuted && Boolean(existing?.is_trusted);
  let isMuted =
    typeof body.isMuted === 'boolean' ? body.isMuted : prevMuted;
  let isTrusted =
    typeof body.isTrusted === 'boolean' ? body.isTrusted : Boolean(existing?.is_trusted);
  if (body.isMuted === true) {
    isTrusted = false;
  } else if (body.isTrusted === true) {
    isMuted = false;
  } else if (isMuted && isTrusted) {
    isTrusted = false;
  }
  const trustPattern =
    body.trustPattern !== undefined
      ? normalizeTrustPattern(body.trustPattern)
      : parseStoredTrustPattern(existing?.trust_pattern_json ?? null);

  let sessionsSinceMs: number | null =
    typeof existing?.sessions_since_ms === 'number' && Number.isFinite(existing.sessions_since_ms)
      ? existing.sessions_since_ms
      : null;
  const nowMs = Date.now();
  // When enabling Trust or unmuting a member, only sessions created from that moment forward apply.
  if ((!prevTrusted && isTrusted) || (prevMuted && !isMuted)) {
    sessionsSinceMs = nowMs;
  }

  const nowIso = new Date(nowMs).toISOString();
  await db
    .prepare(
      `INSERT INTO room_member_preferences
       (room_id, viewer_user_id, target_user_id, is_muted, is_trusted, trust_pattern_json, sessions_since_ms, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(room_id, viewer_user_id, target_user_id) DO UPDATE SET
         is_muted = excluded.is_muted,
         is_trusted = excluded.is_trusted,
         trust_pattern_json = excluded.trust_pattern_json,
         sessions_since_ms = excluded.sessions_since_ms,
         updated_at = excluded.updated_at`
    )
    .bind(
      roomId,
      user.id,
      targetUserId,
      isMuted ? 1 : 0,
      isTrusted ? 1 : 0,
      JSON.stringify(trustPattern),
      sessionsSinceMs,
      nowIso
    )
    .run();

  return jsonResponse({
    ok: true,
    preference: {
      targetUserId,
      isMuted,
      isTrusted,
      trustPattern,
      sessionsSinceMs,
    },
  });
}

async function handleGetFeed(db: D1DatabaseLike, user: AuthUser): Promise<Response> {
  const roomMemberships = await queryAll<RoomMemberListRow>(
    db
      .prepare(
        `SELECT r.id, r.name, r.description, r.icon, r.icon_color, r.code, r.creator_id, r.created_at, r.updated_at,
                m.role, m.status AS membership_status, m.onboarding_completed, m.joined_at
         FROM room_members m
         JOIN rooms r ON r.id = m.room_id
         WHERE m.user_id = ? AND m.status = 'accepted'`
      )
      .bind(user.id)
  );

  if (roomMemberships.length === 0) {
    return jsonResponse({
      suggestions: [],
      unconfiguredRooms: [],
      pendingApprovalCount: 0,
    });
  }

  const creatorRoomIds = roomMemberships
    .filter((rm) => rm.creator_id === user.id)
    .map((rm) => rm.id);

  const [
    pendingCountRows,
    inheritances,
    statusInheritances,
    prefRows,
    stateRows,
  ] = await Promise.all([
    Promise.all(
      creatorRoomIds.map((rid) =>
        db
          .prepare("SELECT COUNT(*) AS cnt FROM room_members WHERE room_id = ? AND status = 'pending'")
          .bind(rid)
          .first<{ cnt: number }>()
      )
    ),
    queryAll<RoomInheritanceRow>(
      db
        .prepare(
          `SELECT id, room_id, viewer_user_id, source_user_id, source_subject_id, source_subject_name, local_subject_id, sessions_since_ms, created_at
           FROM room_subject_inheritances
           WHERE viewer_user_id = ?`
        )
        .bind(user.id)
    ),
    queryAll<RoomStatusInheritanceRow>(
      db
        .prepare(
          `SELECT id, room_id, viewer_user_id, source_user_id, source_status_id, source_status_label, local_status_id, created_at
           FROM room_status_inheritances
           WHERE viewer_user_id = ?`
        )
        .bind(user.id)
    ),
    queryAll<RoomPreferenceRow>(
      db
        .prepare(
          `SELECT room_id, viewer_user_id, target_user_id, is_muted, is_trusted, trust_pattern_json, sessions_since_ms, updated_at
           FROM room_member_preferences
           WHERE viewer_user_id = ?`
        )
        .bind(user.id)
    ),
    queryAll<RoomSuggestionStateRow>(
      db
        .prepare(
          `SELECT room_id, viewer_user_id, source_user_id, source_session_id, status, viewer_session_id, accepted_fingerprint, updated_at
           FROM room_suggestion_states
           WHERE viewer_user_id = ?`
        )
        .bind(user.id)
    ),
  ]);

  const roomMap = new Map<string, RoomMemberListRow>();
  const unconfiguredRooms: Array<{ id: string; name: string }> = [];
  for (const rm of roomMemberships) {
    roomMap.set(rm.id, rm);
    if (!rm.onboarding_completed) {
      unconfiguredRooms.push({ id: rm.id, name: rm.name });
    }
  }
  const pendingApprovalCount = pendingCountRows.reduce(
    (sum, cntRow) => sum + Number(cntRow?.cnt ?? 0),
    0
  );

  const statusInhMap = new Map<string, RoomStatusInheritanceRow>();
  for (const sInh of statusInheritances) {
    statusInhMap.set(`${sInh.room_id}:${sInh.source_user_id}:${sInh.source_status_id}`, sInh);
  }

  const prefMap = new Map<string, RoomPreferenceRow>();
  for (const p of prefRows) {
    prefMap.set(`${p.room_id}:${p.target_user_id}`, p);
  }

  const stateMap = new Map<string, RoomSuggestionStateRow>();
  for (const st of stateRows) {
    stateMap.set(`${st.room_id}:${st.source_user_id}:${st.source_session_id}`, st);
  }

  // Batch accepted member lookups once per referenced room instead of per-inheritance N+1 queries
  const candidateRoomIds = new Set<string>();
  for (const inh of inheritances) {
    if (!roomMap.has(inh.room_id)) continue;
    const pref = prefMap.get(`${inh.room_id}:${inh.source_user_id}`);
    if (pref?.is_muted) continue;
    candidateRoomIds.add(inh.room_id);
  }

  const acceptedMembersByRoom = new Map<string, Set<string>>();
  await Promise.all(
    Array.from(candidateRoomIds).map(async (rid) => {
      const rows = await queryAll<{ user_id: string }>(
        db
          .prepare("SELECT user_id FROM room_members WHERE room_id = ? AND status = 'accepted'")
          .bind(rid)
      );
      acceptedMembersByRoom.set(rid, new Set(rows.map((r) => r.user_id)));
    })
  );

  // Group active (non-muted, still-accepted room) inheritances by room and sourceUser
  const activeSourceUserIds = new Set<string>();
  const activeInheritances: RoomInheritanceRow[] = [];

  for (const inh of inheritances) {
    if (!roomMap.has(inh.room_id)) continue;
    const pref = prefMap.get(`${inh.room_id}:${inh.source_user_id}`);
    // Muted members never surface changes, even if subjects are inherited from them.
    if (pref?.is_muted) continue;
    if (!acceptedMembersByRoom.get(inh.room_id)?.has(inh.source_user_id)) continue;

    activeSourceUserIds.add(inh.source_user_id);
    activeInheritances.push(inh);
  }

  const sourceProfiles = new Map<string, RoomUserProfile>();
  const sourceIndexes = new Map<
    string,
    {
      subjectById: Map<string, ParsedAttendanceSnapshot['subjects'][number]>;
      statusById: Map<string, ParsedAttendanceSnapshot['statuses'][number]>;
      sessionsBySubjectId: Map<string, ParsedAttendanceSnapshot['sessions']>;
    }
  >();
  const sourceSessionIdsByUser = new Map<string, Set<string>>();

  const sourceUserRows = await Promise.all(
    Array.from(activeSourceUserIds).map((sourceUserId) =>
      db
        .prepare(
          `SELECT u.id, u.username, u.display_name, a.updated_at AS avatar_updated_at, att.payload AS attendance_payload
           FROM users u
           LEFT JOIN user_avatars a ON a.user_id = u.id
           LEFT JOIN user_attendance att ON att.user_id = u.id
           WHERE u.id = ?`
        )
        .bind(sourceUserId)
        .first<{
          id: string;
          username: string;
          display_name: string;
          avatar_updated_at: string | null;
          attendance_payload: string | null;
        }>()
    )
  );

  for (const uRow of sourceUserRows) {
    if (!uRow) continue;
    sourceProfiles.set(uRow.id, {
      id: uRow.id,
      username: uRow.username,
      displayName: uRow.display_name || uRow.username,
      avatarUrl: buildAvatarUrl(uRow.avatar_updated_at, uRow.id),
    });
    const snapshot = parseAttendanceSnapshot(uRow.attendance_payload);
    const sessionsBySubjectId = new Map<string, ParsedAttendanceSnapshot['sessions']>();
    const sessionIdSet = new Set<string>();
    for (const sess of snapshot.sessions) {
      sessionIdSet.add(sess.id);
      const list = sessionsBySubjectId.get(sess.subject_id);
      if (list) list.push(sess);
      else sessionsBySubjectId.set(sess.subject_id, [sess]);
    }
    sourceIndexes.set(uRow.id, {
      subjectById: new Map(snapshot.subjects.map((s) => [s.id, s])),
      statusById: new Map(snapshot.statuses.map((st) => [st.id, st])),
      sessionsBySubjectId,
    });
    sourceSessionIdsByUser.set(uRow.id, sessionIdSet);
  }

  // Track globally resolved (sourceUserId:sourceSessionId) pairs across rooms so an
  // accepted/rejected/discarded session from a member in one room isn't re-suggested via another room.
  const resolvedElsewhere = new Set<string>();
  for (const st of stateRows) {
    if (
      st.status === 'accepted' ||
      st.status === 'auto_accepted' ||
      st.status === 'rejected' ||
      st.status === 'discarded'
    ) {
      resolvedElsewhere.add(`${st.source_user_id}:${st.source_session_id}`);
    }
  }

  const suggestions: RoomSuggestion[] = [];
  const seenSourceSessionPairs = new Set<string>();
  const activeInheritanceByKey = new Map<string, RoomInheritanceRow>();

  for (const inh of activeInheritances) {
    activeInheritanceByKey.set(`${inh.room_id}:${inh.source_user_id}:${inh.source_subject_id}`, inh);
    const room = roomMap.get(inh.room_id);
    const sourceProfile = sourceProfiles.get(inh.source_user_id);
    const sourceIndex = sourceIndexes.get(inh.source_user_id);
    if (!room || !sourceProfile || !sourceIndex) continue;

    const pref = prefMap.get(`${inh.room_id}:${inh.source_user_id}`);
    const isTrusted = Boolean(pref?.is_trusted);
    const trustPattern = isTrusted
      ? parseStoredTrustPattern(pref?.trust_pattern_json ?? null)
      : null;

    const { subjectById, statusById, sessionsBySubjectId } = sourceIndex;
    const sourceSubj = subjectById.get(inh.source_subject_id);
    const matchingSessions = sessionsBySubjectId.get(inh.source_subject_id) ?? [];

    for (const sess of matchingSessions) {
      if (isSubjectExcludedOnDate(sess.date, sourceSubj)) continue;

      const pairKey = `${inh.source_user_id}:${sess.id}`;
      const stateKey = `${inh.room_id}:${inh.source_user_id}:${sess.id}`;
      const prevState = stateMap.get(stateKey);

      if (!prevState && resolvedElsewhere.has(pairKey)) continue;
      if (seenSourceSessionPairs.has(pairKey)) continue;

      const effectiveSinceMs = Math.max(
        typeof pref?.sessions_since_ms === 'number' && Number.isFinite(pref.sessions_since_ms)
          ? pref.sessions_since_ms
          : 0,
        typeof inh.sessions_since_ms === 'number' && Number.isFinite(inh.sessions_since_ms)
          ? inh.sessions_since_ms
          : 0
      );
      const isAlreadyTrackedResolution =
        prevState?.status === 'accepted' ||
        prevState?.status === 'auto_accepted' ||
        prevState?.status === 'update_dismissed';
      if (
        effectiveSinceMs > 0 &&
        !isAlreadyTrackedResolution &&
        sess.created_at < effectiveSinceMs
      ) {
        continue;
      }

      seenSourceSessionPairs.add(pairKey);

      const sourceStatus = statusById.get(sess.status_id);
      const sourceStatusCategory: StatusCategory = sourceStatus?.category ?? 'ATTENDED';
      const sourceStatusLabel = sourceStatus?.label ?? 'Session';
      const sourceStatusColor = sourceStatus?.color ?? '#5f6368';
      const isSourceDefaultPending = sourceStatus ? isPendingStatus(sourceStatus) : false;
      const mappedLocalStatusId = isSourceDefaultPending
        ? null
        : statusInhMap.get(`${inh.room_id}:${inh.source_user_id}:${sess.status_id}`)?.local_status_id ??
          null;
      const isExcluded = sourceStatusCategory === 'EXCLUDED' && !isSourceDefaultPending;

      const fingerprint = computeSessionFingerprint(
        sess.date,
        sess.start_time,
        sess.end_time,
        sess.subject_id,
        isExcluded,
        mappedLocalStatusId
      );

      let kind: RoomSuggestion['kind'] | null = null;
      if (!prevState) {
        kind = 'new';
      } else if (prevState.status === 'discarded') {
        kind = null;
      } else if (prevState.status === 'rejected') {
        kind = prevState.accepted_fingerprint !== fingerprint ? 'new' : null;
      } else if (prevState.status === 'update_dismissed') {
        kind = prevState.accepted_fingerprint !== fingerprint ? 'update' : null;
      } else if (prevState.status === 'accepted' || prevState.status === 'auto_accepted') {
        kind = prevState.accepted_fingerprint !== fingerprint ? 'update' : null;
      }

      if (!kind) continue;

      suggestions.push({
        key: stateKey,
        kind,
        roomId: room.id,
        roomName: room.name,
        sourceUser: sourceProfile,
        sourceSessionId: sess.id,
        viewerSessionId: prevState?.viewer_session_id ?? null,
        date: sess.date,
        start_time: sess.start_time,
        end_time: sess.end_time,
        points: sess.points,
        note: sess.note,
        sourceSubjectId: inh.source_subject_id,
        sourceSubjectName: sourceSubj?.name ?? inh.source_subject_name,
        localSubjectId: inh.local_subject_id,
        sourceStatusId: sess.status_id,
        sourceStatusLabel,
        sourceStatusCategory,
        sourceStatusColor,
        localStatusId: mappedLocalStatusId,
        isExcluded,
        fingerprint,
        previousFingerprint: prevState?.accepted_fingerprint ?? undefined,
        autoAccepted: prevState?.status === 'auto_accepted',
        isTrusted,
        trustPattern,
        sourceUpdatedAt: sess.updated_at,
      });
    }
  }

  // Detect previously accepted sessions deleted by the sharer
  for (const st of stateRows) {
    if (st.status !== 'accepted' && st.status !== 'auto_accepted') continue;
    const pref = prefMap.get(`${st.room_id}:${st.source_user_id}`);
    if (pref?.is_muted) continue;

    const parsedFp = parseSessionFingerprint(st.accepted_fingerprint);
    if (!parsedFp) continue;

    const inhKey = `${st.room_id}:${st.source_user_id}:${parsedFp.subjectId}`;
    const inh = activeInheritanceByKey.get(inhKey);
    const room = roomMap.get(st.room_id);
    const sourceProfile = sourceProfiles.get(st.source_user_id);
    const sourceSessionIds = sourceSessionIdsByUser.get(st.source_user_id);
    if (!inh || !room || !sourceProfile || !sourceSessionIds) continue;

    if (sourceSessionIds.has(st.source_session_id)) continue;

    suggestions.push({
      key: `${st.room_id}:${st.source_user_id}:${st.source_session_id}`,
      kind: 'delete',
      roomId: room.id,
      roomName: room.name,
      sourceUser: sourceProfile,
      sourceSessionId: st.source_session_id,
      viewerSessionId: st.viewer_session_id ?? null,
      date: parsedFp.date,
      start_time: parsedFp.startTime,
      end_time: parsedFp.endTime,
      points: 1,
      sourceSubjectId: parsedFp.subjectId,
      sourceSubjectName: inh.source_subject_name,
      localSubjectId: inh.local_subject_id,
      sourceStatusLabel: 'Removed',
      sourceStatusCategory: 'EXCLUDED',
      isExcluded: true,
      fingerprint: st.accepted_fingerprint || '',
      autoAccepted: st.status === 'auto_accepted',
      isTrusted: Boolean(pref?.is_trusted),
      trustPattern: null,
      sourceUpdatedAt: Date.now(),
    });
  }

  return jsonResponse({
    suggestions,
    unconfiguredRooms,
    pendingApprovalCount,
  });
}

async function handleResolveSuggestions(
  request: Request,
  db: D1DatabaseLike,
  user: AuthUser
): Promise<Response> {
  const bodyRes = await readRoomJsonBody(request);
  if (bodyRes.unsupportedMedia) {
    return jsonResponse({ error: 'Content-Type must be application/json.' }, 415);
  }
  if (bodyRes.tooLarge) {
    return jsonResponse({ error: 'Request body too large.' }, 413);
  }
  const body = bodyRes.data;
  if (
    !body ||
    !Array.isArray(body.operations) ||
    body.operations.length === 0 ||
    body.operations.length > MAX_RESOLVE_OPERATIONS
  ) {
    return jsonResponse({ error: 'Invalid resolve operations payload.' }, 400);
  }

  const acceptedRoomsRows = await queryAll<{ room_id: string }>(
    db
      .prepare("SELECT room_id FROM room_members WHERE user_id = ? AND status = 'accepted'")
      .bind(user.id)
  );
  const allowedRooms = new Set(acceptedRoomsRows.map((r) => r.room_id));

  const validActions = new Set([
    'accept',
    'auto_accept',
    'reject',
    'discard',
    'apply_update',
    'dismiss_update',
    'undo_pending',
  ]);
  const actionToStatus: Record<string, string> = {
    accept: 'accepted',
    auto_accept: 'auto_accepted',
    reject: 'rejected',
    discard: 'discarded',
    apply_update: 'accepted',
    dismiss_update: 'update_dismissed',
  };

  const nowIso = new Date().toISOString();
  const statements: D1PreparedStatementLike[] = [];

  for (const rawOp of body.operations) {
    if (!rawOp || typeof rawOp !== 'object' || Array.isArray(rawOp)) {
      return jsonResponse({ error: 'Invalid suggestion operation.' }, 400);
    }
    const op = rawOp as Record<string, unknown>;
    const action = typeof op.action === 'string' ? op.action : '';
    const roomId = typeof op.roomId === 'string' ? op.roomId.trim() : '';
    const sourceUserId = typeof op.sourceUserId === 'string' ? op.sourceUserId.trim() : '';
    const sourceSessionId =
      typeof op.sourceSessionId === 'string' ? op.sourceSessionId.trim() : '';
    const viewerSessionId =
      typeof op.viewerSessionId === 'string' && op.viewerSessionId.trim()
        ? op.viewerSessionId.trim().slice(0, 128)
        : null;
    const fingerprint = typeof op.fingerprint === 'string' ? op.fingerprint.slice(0, 512) : '';

    if (
      !validActions.has(action) ||
      !roomId ||
      !sourceUserId ||
      !sourceSessionId ||
      roomId.length > 128 ||
      sourceUserId.length > 128 ||
      sourceSessionId.length > 128 ||
      !allowedRooms.has(roomId)
    ) {
      return jsonResponse({ error: 'Forbidden or invalid room suggestion operation.' }, 403);
    }

    if (action === 'undo_pending') {
      statements.push(
        db
          .prepare(
            `DELETE FROM room_suggestion_states
             WHERE room_id = ? AND viewer_user_id = ? AND source_user_id = ? AND source_session_id = ?`
          )
          .bind(roomId, user.id, sourceUserId, sourceSessionId)
      );
      continue;
    }

    const nextStatus = actionToStatus[action];
    statements.push(
      db
        .prepare(
          `INSERT INTO room_suggestion_states
           (room_id, viewer_user_id, source_user_id, source_session_id, status, viewer_session_id, accepted_fingerprint, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(room_id, viewer_user_id, source_user_id, source_session_id) DO UPDATE SET
             status = excluded.status,
             viewer_session_id = COALESCE(excluded.viewer_session_id, room_suggestion_states.viewer_session_id),
             accepted_fingerprint = excluded.accepted_fingerprint,
             updated_at = excluded.updated_at`
        )
        .bind(
          roomId,
          user.id,
          sourceUserId,
          sourceSessionId,
          nextStatus,
          viewerSessionId,
          fingerprint,
          nowIso
        )
    );
  }

  await runBatch(db, statements);
  return jsonResponse({ ok: true, count: statements.length });
}

export async function handleRoomsRequest(
  request: Request,
  env: CloudEnv,
  waitUntil?: (promise: Promise<unknown>) => void
): Promise<Response> {
  const httpsRedirectOrBlock = enforceHttpsRequest(request);
  if (httpsRedirectOrBlock) {
    return httpsRedirectOrBlock;
  }

  const isHttps = isHttpsUrl(request.url);
  const finish = (res: Response) => withSecurityHeaders(res, { isApi: true, isHttps });

  if (!isSameOriginStateChange(request)) {
    return finish(jsonResponse({ error: 'Forbidden cross-origin request.' }, 403));
  }

  if (!env?.DB) {
    return finish(
      jsonResponse({ error: 'Cloudflare D1 binding "DB" is not configured.' }, 503)
    );
  }

  if (!getSigningSecret(env)) {
    return finish(
      jsonResponse(
        { error: 'AUTH_SECRET environment variable must be at least 32 characters.' },
        503
      )
    );
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();

  const safeDecode = (seg: string): string | null => {
    try {
      const decoded = decodeURIComponent(seg).trim();
      return decoded && decoded.length <= 128 ? decoded : null;
    } catch {
      return null;
    }
  };

  const segments = path.replace(/^\/api\/rooms\/?/, '').split('/').filter(Boolean);

  if (method === 'GET' && segments.length === 2 && segments[0] === 'invite') {
    const rawInviteCode = safeDecode(segments[1]);
    if (!rawInviteCode) {
      return finish(
        jsonResponse({ error: 'This invite link is invalid or has expired.' }, 404)
      );
    }
    try {
      await ensureUsersTable(env.DB);
      await ensureRoomsTables(env.DB);
    } catch (err) {
      console.error('[rooms] Invite database initialization failed:', err);
      return finish(
        jsonResponse({ error: 'Failed to initialize rooms database tables.' }, 500)
      );
    }
    return finish(await handleGetInvitePreview(request, env.DB, env, rawInviteCode));
  }

  const googleEnabled = isGoogleConfigured(env);
  const user = await authenticateSession(request, env);
  if (!user) {
    return finish(
      jsonResponse(
        {
          error: 'Sign in required to access Rooms & Clubs.',
          authRequired: true,
          googleEnabled,
        },
        401
      )
    );
  }

  try {
    await ensureUsersTable(env.DB);
    await ensureAttendanceTable(env.DB);
    await ensureRoomsTables(env.DB);
  } catch (err) {
    console.error('[rooms] Database initialization failed:', err);
    return finish(jsonResponse({ error: 'Failed to initialize rooms database tables.' }, 500));
  }

  if (path === '/api/rooms' && method === 'GET') {
    return finish(await handleListRooms(env.DB, user));
  }
  if (path === '/api/rooms' && method === 'POST') {
    return finish(await handleCreateRoom(request, env.DB, user));
  }
  if (path === '/api/rooms/join' && method === 'POST') {
    return finish(await handleJoinRoom(request, env.DB, env, user, waitUntil));
  }
  if (path === '/api/rooms/feed' && method === 'GET') {
    return finish(await handleGetFeed(env.DB, user));
  }
  if (path === '/api/rooms/suggestions/resolve' && method === 'POST') {
    return finish(await handleResolveSuggestions(request, env.DB, user));
  }

  if (segments.length === 1) {
    const roomId = safeDecode(segments[0]);
    if (!roomId) return finish(jsonResponse({ error: 'Invalid room ID.' }, 400));
    if (method === 'GET') {
      return finish(await handleGetRoomDetail(env.DB, roomId, user));
    }
    if (method === 'PATCH') {
      return finish(await handleUpdateRoom(request, env.DB, roomId, user));
    }
    if (method === 'DELETE') {
      return finish(await handleDeleteRoom(env.DB, roomId, user));
    }
  } else if (segments.length === 2) {
    const roomId = safeDecode(segments[0]);
    if (!roomId) return finish(jsonResponse({ error: 'Invalid room ID.' }, 400));
    const action = segments[1];
    if (action === 'code' && method === 'POST') {
      return finish(await handleRegenerateRoomCode(env.DB, roomId, user));
    }
    if (action === 'inheritances' && method === 'PUT') {
      return finish(await handleSaveInheritances(request, env.DB, roomId, user));
    }
  } else if (segments.length === 3) {
    const roomId = safeDecode(segments[0]);
    const subResource = segments[1];
    const targetUserId = safeDecode(segments[2]);
    if (!roomId || !targetUserId) {
      return finish(jsonResponse({ error: 'Invalid identifier.' }, 400));
    }
    if (subResource === 'requests' && method === 'POST') {
      return finish(
        await handleReviewJoinRequest(
          request,
          env.DB,
          env,
          roomId,
          targetUserId,
          user,
          waitUntil
        )
      );
    }
    if (subResource === 'members' && method === 'DELETE') {
      return finish(await handleRemoveMember(env.DB, roomId, targetUserId, user));
    }
  } else if (segments.length === 4) {
    const roomId = safeDecode(segments[0]);
    const subResource = segments[1];
    const targetUserId = safeDecode(segments[2]);
    const leaf = segments[3];
    if (!roomId || !targetUserId) {
      return finish(jsonResponse({ error: 'Invalid identifier.' }, 400));
    }
    if (subResource === 'members' && leaf === 'preferences' && method === 'PUT') {
      return finish(
        await handleSaveMemberPreferences(request, env.DB, roomId, targetUserId, user)
      );
    }
  }

  return finish(jsonResponse({ error: 'Not found' }, 404));
}
