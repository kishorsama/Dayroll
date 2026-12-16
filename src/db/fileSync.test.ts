import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockDb = vi.hoisted(() => ({
  exportBackupData: vi.fn(),
  importBackupData: vi.fn(),
}));

vi.mock('./database', () => ({
  exportBackupData: mockDb.exportBackupData,
  importBackupData: mockDb.importBackupData,
}));

function installLocalStorageMock() {
  const store = new Map<string, string>();
  const storageMock = {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: storageMock,
    configurable: true,
    writable: true,
  });
  return store;
}

const SAMPLE_BACKUP = {
  version: 1,
  exported_at: '2026-12-16T12:00:00.000Z',
  subjects: [{ id: 's1', name: 'OS', color: '#4285f4', disabled_mode: 'none', disabled_from: null, created_at: 1 }],
  statuses: [{ id: 'st1', label: 'P', category: 'ATTENDED', color: '#0b8043', created_at: 1 }],
  slotTypes: [],
  sessions: [],
  semesters: [],
};

describe('cloud & local file sync client', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    installLocalStorageMock();
    mockDb.exportBackupData.mockResolvedValue({
      version: 1,
      exported_at: '2026-12-16T12:00:00.000Z',
      subjects: [],
      statuses: [],
      slotTypes: [],
      sessions: [],
      semesters: [],
    });
    mockDb.importBackupData.mockResolvedValue({
      subjects: 1,
      statuses: 1,
      slotTypes: 0,
      sessions: 0,
      semesters: 0,
      subjectsColorMigrated: false,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('transitions to locked on 401 and syncs after unlocking with valid passcode', async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string> | undefined)?.Authorization;
      if (auth !== 'Bearer pass123') {
        return new Response(JSON.stringify({ authRequired: true, error: 'Passcode required' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          exists: true,
          storage: 'cloud',
          updated_at: '2026-12-16T12:05:00.000Z',
          data: SAMPLE_BACKUP,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const { initFileSync, unlockCloudSync, lockCloudSync } = await import('./fileSync');
    await initFileSync();

    // Wrong passcode stays locked with error message
    const badOk = await unlockCloudSync('wrong');
    expect(badOk).toBe(false);
    expect(localStorage.getItem('attendance_sync_passcode')).toBeNull();

    // Valid passcode unlocks and imports cloud backup
    const goodOk = await unlockCloudSync('pass123');
    expect(goodOk).toBe(true);
    expect(localStorage.getItem('attendance_sync_passcode')).toBe('pass123');
    expect(mockDb.importBackupData).toHaveBeenCalledWith(SAMPLE_BACKUP);

    lockCloudSync();
    expect(localStorage.getItem('attendance_sync_passcode')).toBeNull();
  });

  it('auto-pushes offline changes when cloud revision did not change elsewhere, and detects true conflicts', async () => {
    localStorage.setItem('attendance_sync_passcode', 'pass123');
    localStorage.setItem('attendance_sync_dirty', '1');
    localStorage.setItem('attendance_sync_remote_at', '2026-12-16T12:00:00.000Z');
    mockDb.exportBackupData.mockResolvedValue(SAMPLE_BACKUP);

    let cloudUpdatedAt = '2026-12-16T12:00:00.000Z';
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        cloudUpdatedAt = '2026-12-16T12:10:00.000Z';
        return new Response(
          JSON.stringify({ ok: true, storage: 'cloud', saved_at: cloudUpdatedAt }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          exists: true,
          storage: 'cloud',
          updated_at: cloudUpdatedAt,
          data: SAMPLE_BACKUP,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const { initFileSync } = await import('./fileSync');
    await initFileSync();

    // Same remote revision -> auto-uploaded local changes and cleared dirty flag
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/data',
      expect.objectContaining({ method: 'PUT' })
    );
    expect(localStorage.getItem('attendance_sync_dirty')).toBeNull();

    // Now simulate true conflict: another device bumped updated_at while dirty is set
    vi.resetModules();
    localStorage.setItem('attendance_sync_passcode', 'pass123');
    localStorage.setItem('attendance_sync_dirty', '1');
    localStorage.setItem('attendance_sync_remote_at', '2026-12-16T12:00:00.000Z');
    cloudUpdatedAt = '2026-12-16T12:30:00.000Z';

    const mod2 = await import('./fileSync');
    await mod2.initFileSync();
    expect(mockDb.importBackupData).not.toHaveBeenCalled();

    await mod2.resolveSyncConflict('use-remote');
    expect(mockDb.importBackupData).toHaveBeenCalledWith(SAMPLE_BACKUP);
    expect(localStorage.getItem('attendance_sync_dirty')).toBeNull();
    expect(localStorage.getItem('attendance_sync_remote_at')).toBe('2026-12-16T12:30:00.000Z');
  });
});
