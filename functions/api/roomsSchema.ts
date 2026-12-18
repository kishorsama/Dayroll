import {
  runBatch,
  runSchemaInitStep,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
} from './auth';

export { runBatch };

const CREATE_ROOMS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS rooms (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT,
    icon TEXT,
    icon_color TEXT,
    code TEXT UNIQUE NOT NULL,
    creator_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`;

const CREATE_ROOM_MEMBERS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS room_members (
    room_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL,
    status TEXT NOT NULL,
    onboarding_completed INTEGER NOT NULL DEFAULT 0,
    joined_at TEXT NOT NULL,
    accepted_at TEXT,
    PRIMARY KEY (room_id, user_id)
  )
`;

const CREATE_ROOM_PREFERENCES_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS room_member_preferences (
    room_id TEXT NOT NULL,
    viewer_user_id TEXT NOT NULL,
    target_user_id TEXT NOT NULL,
    is_muted INTEGER NOT NULL DEFAULT 0,
    is_trusted INTEGER NOT NULL DEFAULT 0,
    trust_pattern_json TEXT,
    sessions_since_ms INTEGER,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (room_id, viewer_user_id, target_user_id)
  )
`;

const CREATE_ROOM_INHERITANCES_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS room_subject_inheritances (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    viewer_user_id TEXT NOT NULL,
    source_user_id TEXT NOT NULL,
    source_subject_id TEXT NOT NULL,
    source_subject_name TEXT NOT NULL,
    local_subject_id TEXT NOT NULL,
    sessions_since_ms INTEGER,
    created_at TEXT NOT NULL
  )
`;

const CREATE_ROOM_STATUS_INHERITANCES_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS room_status_inheritances (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    viewer_user_id TEXT NOT NULL,
    source_user_id TEXT NOT NULL,
    source_status_id TEXT NOT NULL,
    source_status_label TEXT NOT NULL,
    local_status_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  )
`;

const CREATE_ROOM_SUGGESTIONS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS room_suggestion_states (
    room_id TEXT NOT NULL,
    viewer_user_id TEXT NOT NULL,
    source_user_id TEXT NOT NULL,
    source_session_id TEXT NOT NULL,
    status TEXT NOT NULL,
    viewer_session_id TEXT,
    accepted_fingerprint TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (room_id, viewer_user_id, source_user_id, source_session_id)
  )
`;

const CREATE_INDEXES_SQL = [
  'CREATE INDEX IF NOT EXISTS idx_room_members_user ON room_members(user_id, status)',
  'CREATE INDEX IF NOT EXISTS idx_room_prefs_viewer ON room_member_preferences(viewer_user_id, room_id)',
  'CREATE INDEX IF NOT EXISTS idx_room_inheritances_viewer ON room_subject_inheritances(viewer_user_id, room_id)',
  'CREATE INDEX IF NOT EXISTS idx_room_status_inheritances_viewer ON room_status_inheritances(viewer_user_id, room_id)',
  'CREATE INDEX IF NOT EXISTS idx_room_suggestions_viewer ON room_suggestion_states(viewer_user_id, room_id)',
];

const ROOM_TABLE_STATEMENTS = [
  CREATE_ROOMS_TABLE_SQL,
  CREATE_ROOM_MEMBERS_TABLE_SQL,
  CREATE_ROOM_PREFERENCES_TABLE_SQL,
  CREATE_ROOM_INHERITANCES_TABLE_SQL,
  CREATE_ROOM_STATUS_INHERITANCES_TABLE_SQL,
  CREATE_ROOM_SUGGESTIONS_TABLE_SQL,
];

const ROOM_COLUMN_MIGRATIONS: ReadonlyArray<{
  table: string;
  columns: ReadonlyArray<{ name: string; sql: string }>;
}> = [
  {
    table: 'rooms',
    columns: [
      { name: 'icon', sql: 'ALTER TABLE rooms ADD COLUMN icon TEXT' },
      { name: 'icon_color', sql: 'ALTER TABLE rooms ADD COLUMN icon_color TEXT' },
    ],
  },
  {
    table: 'room_member_preferences',
    columns: [
      {
        name: 'sessions_since_ms',
        sql: 'ALTER TABLE room_member_preferences ADD COLUMN sessions_since_ms INTEGER',
      },
    ],
  },
  {
    table: 'room_subject_inheritances',
    columns: [
      {
        name: 'sessions_since_ms',
        sql: 'ALTER TABLE room_subject_inheritances ADD COLUMN sessions_since_ms INTEGER',
      },
    ],
  },
];

const initializedRoomsDbs = new WeakSet<object>();

function isDuplicateColumnError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /duplicate column name/i.test(msg);
}

export async function ensureRoomsTables(db: D1DatabaseLike): Promise<void> {
  if (initializedRoomsDbs.has(db)) return;

  await runSchemaInitStep(async () => {
    await runBatch(
      db,
      ROOM_TABLE_STATEMENTS.map((sql) => db.prepare(sql))
    );

    for (const spec of ROOM_COLUMN_MIGRATIONS) {
      const cols = await queryAll<{ name?: string }>(
        db.prepare(`PRAGMA table_info(${spec.table})`)
      );
      if (cols.length === 0) continue;
      for (const col of spec.columns) {
        if (cols.some((c) => c.name === col.name)) continue;
        try {
          await db.prepare(col.sql).run();
        } catch (err) {
          if (!isDuplicateColumnError(err)) {
            throw err;
          }
        }
      }
    }

    await runBatch(
      db,
      CREATE_INDEXES_SQL.map((idxSql) => db.prepare(idxSql))
    );
  });

  initializedRoomsDbs.add(db);
}

export async function queryAll<T = Record<string, unknown>>(
  stmt: D1PreparedStatementLike
): Promise<T[]> {
  if (typeof stmt.all !== 'function') {
    return [];
  }
  const result = await stmt.all<T>();
  return Array.isArray(result?.results) ? result.results : [];
}

export async function cleanupUserRoomsOnAccountDelete(
  db: D1DatabaseLike,
  userId: string
): Promise<void> {
  await ensureRoomsTables(db);
  const nowIso = new Date().toISOString();

  const createdRooms = await queryAll<{ id: string }>(
    db.prepare('SELECT id FROM rooms WHERE creator_id = ?').bind(userId)
  );

  const statements: D1PreparedStatementLike[] = [];

  for (const room of createdRooms) {
    const nextCreator = await db
      .prepare(
        `SELECT user_id FROM room_members
         WHERE room_id = ? AND user_id != ? AND status = 'accepted'
         ORDER BY accepted_at ASC, joined_at ASC
         LIMIT 1`
      )
      .bind(room.id, userId)
      .first<{ user_id: string }>();

    if (nextCreator?.user_id) {
      statements.push(
        db
          .prepare('UPDATE rooms SET creator_id = ?, updated_at = ? WHERE id = ?')
          .bind(nextCreator.user_id, nowIso, room.id),
        db
          .prepare("UPDATE room_members SET role = 'creator' WHERE room_id = ? AND user_id = ?")
          .bind(room.id, nextCreator.user_id)
      );
    } else {
      statements.push(
        db.prepare('DELETE FROM room_suggestion_states WHERE room_id = ?').bind(room.id),
        db.prepare('DELETE FROM room_status_inheritances WHERE room_id = ?').bind(room.id),
        db.prepare('DELETE FROM room_subject_inheritances WHERE room_id = ?').bind(room.id),
        db.prepare('DELETE FROM room_member_preferences WHERE room_id = ?').bind(room.id),
        db.prepare('DELETE FROM room_members WHERE room_id = ?').bind(room.id),
        db.prepare('DELETE FROM rooms WHERE id = ?').bind(room.id)
      );
    }
  }

  statements.push(
    db
      .prepare('DELETE FROM room_suggestion_states WHERE viewer_user_id = ? OR source_user_id = ?')
      .bind(userId, userId),
    db
      .prepare('DELETE FROM room_status_inheritances WHERE viewer_user_id = ? OR source_user_id = ?')
      .bind(userId, userId),
    db
      .prepare('DELETE FROM room_subject_inheritances WHERE viewer_user_id = ? OR source_user_id = ?')
      .bind(userId, userId),
    db
      .prepare('DELETE FROM room_member_preferences WHERE viewer_user_id = ? OR target_user_id = ?')
      .bind(userId, userId),
    db.prepare('DELETE FROM room_members WHERE user_id = ?').bind(userId)
  );

  await runBatch(db, statements);
}

