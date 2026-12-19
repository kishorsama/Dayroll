import { runBatch, runSchemaInitStep, type D1DatabaseLike } from './auth';

export const MAX_PUSH_SUBSCRIPTIONS_PER_USER = 2;

const CREATE_PUSH_SUBSCRIPTIONS_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    endpoint TEXT UNIQUE NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )
`;

const CREATE_PUSH_SUBS_USER_INDEX_SQL =
  'CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id, updated_at)';

const initializedPushDbs = new WeakSet<object>();

export async function ensurePushSubscriptionsTable(db: D1DatabaseLike): Promise<void> {
  if (initializedPushDbs.has(db)) return;
  await runSchemaInitStep(() =>
    runBatch(db, [
      db.prepare(CREATE_PUSH_SUBSCRIPTIONS_TABLE_SQL),
      db.prepare(CREATE_PUSH_SUBS_USER_INDEX_SQL),
    ])
  );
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

