import { runBatch, runSchemaInitStep, type D1DatabaseLike } from './auth';

export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 2;

const CREATE_PUSH_SUBSCRIPTIONS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    session_id TEXT,
    endpoint TEXT UNIQUE NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`;

const CREATE_PUSH_SUBS_USER_INDEX_SQL =
  'CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id, updated_at)';

const CREATE_PUSH_SUBS_SESSION_INDEX_SQL =
  'CREATE INDEX IF NOT EXISTS idx_push_subs_session ON push_subscriptions(session_id)';

const initializedPushDbs = new WeakSet<object>();

export async function ensurePushSubscriptionsTable(db: D1DatabaseLike): Promise<void> {
  if (initializedPushDbs.has(db)) return;
  await runSchemaInitStep(async () => {
    await runBatch(db, [
      db.prepare(CREATE_PUSH_SUBSCRIPTIONS_TABLE_SQL),
      db.prepare(CREATE_PUSH_SUBS_USER_INDEX_SQL),
    ]);

    const colsStmt = db.prepare('PRAGMA table_info(push_subscriptions)');
    if (typeof colsStmt.all === 'function') {
      const colsRes = await colsStmt.all<{ name?: string }>();
      const cols = Array.isArray(colsRes?.results) ? colsRes.results : [];
      if (cols.length > 0 && !cols.some((c) => c.name === 'session_id')) {
        try {
          await db
            .prepare('ALTER TABLE push_subscriptions ADD COLUMN session_id TEXT')
            .run();
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err ?? '');
          if (!/duplicate column name/i.test(msg)) {
            throw err;
          }
        }
      }
    }

    await db.prepare(CREATE_PUSH_SUBS_SESSION_INDEX_SQL).run();
  });
  initializedPushDbs.add(db);
}

export async function cleanupUserPushSubscriptionsOnAccountDelete(
  db: D1DatabaseLike,
  userId: string
): Promise<void> {
  await ensurePushSubscriptionsTable(db);
  await db
    .prepare('DELETE FROM push_subscriptions WHERE user_id = ?')
    .bind(userId)
    .run();
}

