import type { D1DatabaseLike } from './auth';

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
const initializingSharesDbs = new WeakMap<object, Promise<void>>();

export async function ensureSharesTable(db: D1DatabaseLike): Promise<void> {
  if (initializedSharesDbs.has(db)) return;
  const inflight = initializingSharesDbs.get(db);
  if (inflight) {
    await inflight;
    return;
  }

  const initPromise = (async () => {
    await db.prepare(CREATE_SETUP_SHARES_TABLE_SQL).run();
    await db.prepare(CREATE_SETUP_SHARES_INDEX_SQL).run();
    initializedSharesDbs.add(db);
  })();

  initializingSharesDbs.set(db, initPromise);
  try {
    await initPromise;
  } finally {
    initializingSharesDbs.delete(db);
  }
}

export async function cleanupUserSharesOnAccountDelete(
  db: D1DatabaseLike,
  userId: string
): Promise<void> {
  await ensureSharesTable(db);
  await db.prepare('DELETE FROM setup_shares WHERE user_id = ?').bind(userId).run();
}

