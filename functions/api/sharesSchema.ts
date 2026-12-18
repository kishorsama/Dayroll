import { runBatch, runSchemaInitStep, type D1DatabaseLike } from './auth';

const CREATE_SETUP_SHARES_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS setup_shares (
    user_id TEXT PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    title TEXT,
    description TEXT,
    payload TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  )
`;

const CREATE_SETUP_SHARES_INDEX_SQL =
  'CREATE INDEX IF NOT EXISTS idx_setup_shares_expires ON setup_shares(expires_at)';

const initializedSharesDbs = new WeakSet<object>();

export async function ensureSharesTable(db: D1DatabaseLike): Promise<void> {
  if (initializedSharesDbs.has(db)) return;
  await runSchemaInitStep(() =>
    runBatch(db, [
      db.prepare(CREATE_SETUP_SHARES_TABLE_SQL),
      db.prepare(CREATE_SETUP_SHARES_INDEX_SQL),
    ])
  );
  initializedSharesDbs.add(db);
}

export async function cleanupUserSharesOnAccountDelete(
  db: D1DatabaseLike,
  userId: string
): Promise<void> {
  await ensureSharesTable(db);
  await db.prepare('DELETE FROM setup_shares WHERE user_id = ?').bind(userId).run();
}

