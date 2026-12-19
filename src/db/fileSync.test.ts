import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockDb = vi.hoisted(() => ({
  exportBackupData: vi.fn(),
  importBackupData: vi.fn(),
  clearAllLocalData: vi.fn(),
}));

vi.mock('./database', () => ({
  exportBackupData: mockDb.exportBackupData,
  importBackupData: mockDb.importBackupData,
  clearAllLocalData: mockDb.clearAllLocalData,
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
  subjects: [
    {
      id: 's1',
      name: 'OS',
      color: '#4285f4',
      disabled_mode: 'none',
      disabled_from: null,
      created_at: 1,
    },
  ],
  statuses: [
    {
      id: 'st1',
      label: 'P',
      category: 'ATTENDED',
      color: '#0b8043',
      created_at: 1,
    },
  ],
  slotTypes: [],
  sessions: [],
  semesters: [],
};

const USER_ALICE = {
  id: 'u-alice',
  username: 'alice',
  email: null,
  displayName: 'Alice',
};

const USER_BOB = {
  id: 'u-bob',
  username: 'bob',
  email: null,
  displayName: 'Bob',
};

describe('multi-user cloud & local file sync client', () => {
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
    mockDb.clearAllLocalData.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('signs in, loads user data, switches accounts safely without data leak, and signs out', async () => {
    let activeUser: typeof USER_ALICE | typeof USER_BOB | null = null;

    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth/login') {
        const body = JSON.parse(String(init?.body ?? '{}')) as { username: string };
        activeUser = body.username === 'bob' ? USER_BOB : USER_ALICE;
        return new Response(JSON.stringify({ user: activeUser }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/auth/logout') {
        activeUser = null;
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (!activeUser) {
        return new Response(
          JSON.stringify({
            authRequired: true,
            googleEnabled: true,
            error: 'Sign in required',
          }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          exists: true,
          storage: 'cloud',
          updated_at: '2026-12-16T12:05:00.000Z',
          user: activeUser,
          googleEnabled: true,
          data: SAMPLE_BACKUP,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const { initFileSync, loginCloudAccount, logoutCloudAccount } = await import(
      './fileSync'
    );
    await initFileSync();

    // Sign in as Alice
    const aliceOk = await loginCloudAccount('alice', 'pass123');
    expect(aliceOk).toBe(true);
    expect(localStorage.getItem('attendance_sync_last_user_id')).toBe('u-alice');
    expect(mockDb.clearAllLocalData).not.toHaveBeenCalled();
    expect(mockDb.importBackupData).toHaveBeenCalledWith(SAMPLE_BACKUP);

    // Simulate switching to Bob without having cleared local cache:
    // clearAllLocalData must run before Bob's data imports!
    const bobOk = await loginCloudAccount('bob', 'pass123');
    expect(bobOk).toBe(true);
    expect(mockDb.clearAllLocalData).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('attendance_sync_last_user_id')).toBe('u-bob');

    // Explicit logout clears local browser data
    await logoutCloudAccount(true);
    expect(mockDb.clearAllLocalData).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem('attendance_sync_last_user_id')).toBeNull();
  });

  it('auto-pushes offline changes when cloud revision did not change elsewhere, and detects true conflicts', async () => {
    localStorage.setItem('attendance_sync_last_user_id', 'u-alice');
    localStorage.setItem('attendance_sync_dirty', '1');
    localStorage.setItem('attendance_sync_remote_at', '2026-12-16T12:00:00.000Z');
    mockDb.exportBackupData.mockResolvedValue(SAMPLE_BACKUP);

    let cloudUpdatedAt = '2026-12-16T12:00:00.000Z';
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        cloudUpdatedAt = '2026-12-16T12:10:00.000Z';
        return new Response(
          JSON.stringify({
            ok: true,
            storage: 'cloud',
            saved_at: cloudUpdatedAt,
            user: USER_ALICE,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          exists: true,
          storage: 'cloud',
          updated_at: cloudUpdatedAt,
          user: USER_ALICE,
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

    // Simulate true conflict: another device bumped updated_at while dirty is set
    vi.resetModules();
    localStorage.setItem('attendance_sync_last_user_id', 'u-alice');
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

  it('returns 10 recovery codes on signup and signs in on password reset', async () => {
    let authed = false;
    const sampleCodes = Array.from({ length: 10 }, (_, i) => `AAAAA-BBBB${i}`);
    const fetchMock = vi.fn(async (url: string) => {
      if (url === '/api/auth/signup') {
        authed = true;
        return new Response(
          JSON.stringify({ user: USER_ALICE, recoveryCodes: sampleCodes }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/auth/reset-password') {
        authed = true;
        return new Response(
          JSON.stringify({ user: USER_ALICE, remainingRecoveryCodes: 9 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (!authed) {
        return new Response(
          JSON.stringify({ authRequired: true, googleEnabled: false }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          exists: false,
          storage: 'cloud',
          user: USER_ALICE,
          googleEnabled: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const { initFileSync, signUpCloudAccount, resetCloudPassword } = await import(
      './fileSync'
    );
    await initFileSync();

    const signupResult = await signUpCloudAccount('alice', 'pass123');
    expect(signupResult.ok).toBe(true);
    expect(signupResult.recoveryCodes).toEqual(sampleCodes);

    authed = false;
    const resetResult = await resetCloudPassword('alice', sampleCodes[0], 'newpass123');
    expect(resetResult.ok).toBe(true);
    expect(resetResult.remainingRecoveryCodes).toBe(9);
  });

  it('clears stored referral code on login, logout, and server google_signup/clearReferral signals', async () => {
    let authed = false;
    let nextDataExtra: Record<string, unknown> = {};
    const fetchMock = vi.fn((url: string) => {
      if (url === '/api/auth/login') {
        authed = true;
        return Promise.resolve(
          new Response(JSON.stringify({ user: USER_ALICE }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }
      if (url === '/api/auth/logout') {
        authed = false;
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }
      if (!authed) {
        return Promise.resolve(
          new Response(JSON.stringify({ authRequired: true, googleEnabled: true }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }
      const extra = nextDataExtra;
      nextDataExtra = {};
      return Promise.resolve(
        new Response(
          JSON.stringify({
            exists: false,
            storage: 'cloud',
            user: USER_ALICE,
            googleEnabled: true,
            ...extra,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    // Password login clears stale referral code on shared devices
    localStorage.setItem('dayroll_ref_code', 'ALICE123');
    const mod1 = await import('./fileSync');
    await mod1.initFileSync();
    expect(await mod1.loginCloudAccount('alice', 'pass123')).toBe(true);
    expect(localStorage.getItem('dayroll_ref_code')).toBeNull();

    // Logout also clears stored referral code
    localStorage.setItem('dayroll_ref_code', 'BOB99999');
    await mod1.logoutCloudAccount(true);
    expect(localStorage.getItem('dayroll_ref_code')).toBeNull();

    // Server google_signup event clears stored referral code
    vi.resetModules();
    authed = true;
    nextDataExtra = { newSignup: { method: 'google', referralCode: 'ALICE123' } };
    localStorage.setItem('dayroll_ref_code', 'ALICE123');
    const mod2 = await import('./fileSync');
    await mod2.initFileSync();
    expect(localStorage.getItem('dayroll_ref_code')).toBeNull();

    // Server clearReferral (existing Google login) clears stored referral code
    vi.resetModules();
    authed = true;
    nextDataExtra = { clearReferral: true };
    localStorage.setItem('dayroll_ref_code', 'CHARLIE1');
    const mod3 = await import('./fileSync');
    await mod3.initFileSync();
    expect(localStorage.getItem('dayroll_ref_code')).toBeNull();
  });

  it('uses server-confirmed attributedReferralCode on password signup and clears stored referral code on password reset', async () => {
    const fakeWindow: {
      dataLayer?: unknown[];
      gtag?: (...args: unknown[]) => void;
      addEventListener: ReturnType<typeof vi.fn>;
    } = {
      addEventListener: vi.fn(),
    };
    vi.stubGlobal('window', fakeWindow);
    vi.stubGlobal('document', {
      title: 'Dayroll',
      addEventListener: vi.fn(),
      querySelector: () => null,
      createElement: () => ({ async: false, src: '', dataset: {} }),
      head: { appendChild: vi.fn() },
    });

    const analytics = await import('../utils/analytics');
    analytics.resetAnalyticsForTests();
    analytics.initAnalytics('G-TEST9988');

    let authed = false;
    const fetchMock = vi.fn((url: string) => {
      if (url === '/api/auth/signup') {
        authed = true;
        return Promise.resolve(
          new Response(
            JSON.stringify({
              user: USER_ALICE,
              recoveryCodes: ['AAAAA-BBBBB'],
              attributedReferralCode: null,
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (url === '/api/auth/reset-password') {
        authed = true;
        return Promise.resolve(
          new Response(
            JSON.stringify({ user: USER_ALICE, remainingRecoveryCodes: 9 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (!authed) {
        return Promise.resolve(
          new Response(JSON.stringify({ authRequired: true, googleEnabled: false }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            exists: false,
            storage: 'cloud',
            user: USER_ALICE,
            googleEnabled: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    localStorage.setItem('dayroll_ref_code', 'FAKE9999');
    const mod = await import('./fileSync');
    await mod.initFileSync();
    const signupRes = await mod.signUpCloudAccount('alice', 'pass123');
    expect(signupRes.ok).toBe(true);
    expect(localStorage.getItem('dayroll_ref_code')).toBeNull();

    const calls = fakeWindow.dataLayer!.map((entry) =>
      Array.from(entry as ArrayLike<unknown>)
    );
    expect(calls).toContainEqual([
      'event',
      'sign_up',
      {
        method: 'password',
        acquisition_type: 'organic',
        referral_code: 'none',
      },
    ]);

    authed = false;
    localStorage.setItem('dayroll_ref_code', 'STALE123');
    const resetRes = await mod.resetCloudPassword('alice', 'AAAAA-BBBBB', 'newpass123');
    expect(resetRes.ok).toBe(true);
    expect(localStorage.getItem('dayroll_ref_code')).toBeNull();

    analytics.resetAnalyticsForTests();
  });

  it('prevents an in-flight refreshFromRemote from leaking data after logoutCloudAccount', async () => {
    let resolvePendingGet!: (res: Response) => void;
    let getCallCount = 0;

    const fetchMock = vi.fn((url: string) => {
      if (url === '/api/auth/logout') {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        );
      }
      getCallCount += 1;
      if (getCallCount === 1) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              exists: true,
              storage: 'cloud',
              updated_at: '2026-12-16T12:00:00.000Z',
              user: USER_ALICE,
              googleEnabled: false,
              data: SAMPLE_BACKUP,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      return new Promise<Response>((resolve) => {
        resolvePendingGet = resolve;
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const { initFileSync, refreshFromRemote, logoutCloudAccount, useFileSyncState } =
      await import('./fileSync');
    await initFileSync();
    expect(mockDb.importBackupData).toHaveBeenCalledTimes(1);

    // Trigger background refresh that stays pending across logout
    const refreshPromise = refreshFromRemote();
    await logoutCloudAccount(true);

    // Resolve the stale background refresh response AFTER logout wiped local data
    resolvePendingGet(
      new Response(
        JSON.stringify({
          exists: true,
          storage: 'cloud',
          updated_at: '2026-12-16T12:15:00.000Z',
          user: USER_ALICE,
          data: SAMPLE_BACKUP,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    await refreshPromise;

    // Must NOT re-import Alice's data after logout
    expect(mockDb.importBackupData).toHaveBeenCalledTimes(1);
    expect(mockDb.clearAllLocalData).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('attendance_sync_last_user_id')).toBeNull();
    expect(typeof useFileSyncState).toBe('function');
  });

  it('deletes cloud account while preserving state on error and supporting optional local wipe', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth/delete-account') {
        const body = JSON.parse(String(init?.body ?? '{}')) as {
          password?: string;
          confirmation?: string;
        };
        if (body.password === 'wrong') {
          return new Response(JSON.stringify({ error: 'Incorrect password.' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          exists: true,
          storage: 'cloud',
          updated_at: '2026-12-16T12:00:00.000Z',
          user: USER_ALICE,
          googleEnabled: true,
          data: SAMPLE_BACKUP,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const { initFileSync, deleteCloudAccount } = await import('./fileSync');
    await initFileSync();

    // Failed delete keeps local state and user intact
    await expect(
      deleteCloudAccount({ password: 'wrong', clearLocal: true })
    ).rejects.toThrow('Incorrect password.');
    expect(mockDb.clearAllLocalData).not.toHaveBeenCalled();
    expect(localStorage.getItem('attendance_sync_last_user_id')).toBe('u-alice');

    // Successful delete with clearLocal: false keeps IndexedDB intact and sets stay-offline opt-out
    await deleteCloudAccount({ password: 'secret', clearLocal: false });
    expect(mockDb.clearAllLocalData).not.toHaveBeenCalled();
    expect(localStorage.getItem('attendance_sync_last_user_id')).toBeNull();
    expect(localStorage.getItem('attendance_sync_remote_at')).toBeNull();
    expect(localStorage.getItem('attendance_sync_stay_offline')).toBe('1');

    // Re-init and delete with clearLocal: true wipes IndexedDB too
    vi.resetModules();
    localStorage.clear();
    const mod2 = await import('./fileSync');
    await mod2.initFileSync();
    await mod2.deleteCloudAccount({ confirmation: 'DELETE', clearLocal: true });
    expect(mockDb.clearAllLocalData).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('attendance_sync_last_user_id')).toBeNull();
    expect(localStorage.getItem('attendance_sync_stay_offline')).toBe('1');
  });

  it('clears synced cache on 401 expiry when clean, and flags conflict before uploading deleted-account local data to another user', async () => {
    localStorage.setItem('attendance_sync_last_user_id', 'u-alice');
    localStorage.setItem('attendance_sync_remote_at', '2026-12-16T12:00:00.000Z');

    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ authRequired: true, googleEnabled: false }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const { initFileSync } = await import('./fileSync');
    await initFileSync();

    // Clean synced IndexedDB cache is wiped on 401 so next user cannot view it offline
    expect(mockDb.clearAllLocalData).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('attendance_sync_last_user_id')).toBeNull();
    expect(localStorage.getItem('attendance_sync_remote_at')).toBeNull();

    // Simulate dirty offline edits present during 401 -> preserved until user signs in
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.setItem('attendance_sync_last_user_id', 'u-alice');
    localStorage.setItem('attendance_sync_dirty', '1');
    const modDirty = await import('./fileSync');
    await modDirty.initFileSync();
    expect(mockDb.clearAllLocalData).not.toHaveBeenCalled();

    // Simulate deleteCloudAccount({ clearLocal: false }) followed by another user logging into an empty cloud account
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
    mockDb.exportBackupData.mockResolvedValue(SAMPLE_BACKUP);
    const fetchBobEmpty = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === '/api/auth/delete-account') {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (init?.method === 'PUT') {
        return new Response(JSON.stringify({ ok: true, storage: 'cloud' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          exists: false,
          storage: 'cloud',
          user: USER_BOB,
          googleEnabled: false,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchBobEmpty);

    const modConflict = await import('./fileSync');
    await modConflict.initFileSync();
    await modConflict.deleteCloudAccount({ confirmation: 'DELETE', clearLocal: false });

    fetchBobEmpty.mockClear();
    vi.resetModules();
    const modBob = await import('./fileSync');
    await modBob.initFileSync();
    // Must NOT have auto-PUT Alice's leftover local data to Bob's empty cloud account
    expect(fetchBobEmpty).not.toHaveBeenCalledWith(
      '/api/data',
      expect.objectContaining({ method: 'PUT' })
    );

    await modBob.resolveSyncConflict('use-remote');
    expect(mockDb.clearAllLocalData).toHaveBeenCalledTimes(1);
  });

  it('sends If-Match header on cloud PUT, detects 409 conflicts from concurrent edits, and force-overwrites on keep-local', async () => {
    localStorage.setItem('attendance_sync_last_user_id', 'u-alice');
    localStorage.setItem('attendance_sync_remote_at', '2026-12-16T12:00:00.000Z');
    mockDb.exportBackupData.mockResolvedValue(SAMPLE_BACKUP);

    const putHeadersSeen: Array<Record<string, string>> = [];
    let forceConflict = true;

    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        const hdrs = new Headers(init.headers);
        putHeadersSeen.push({
          ifMatch: hdrs.get('If-Match') ?? '',
          ifNoneMatch: hdrs.get('If-None-Match') ?? '',
        });
        if (forceConflict) {
          forceConflict = false;
          return new Response(
            JSON.stringify({
              error: 'Cloud attendance data changed on another device.',
              conflict: true,
              current_updated_at: '2026-12-16T12:30:00.000Z',
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            ok: true,
            storage: 'cloud',
            saved_at: '2026-12-16T12:35:00.000Z',
            user: USER_ALICE,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          exists: true,
          storage: 'cloud',
          updated_at: forceConflict ? '2026-12-16T12:00:00.000Z' : '2026-12-16T12:30:00.000Z',
          user: USER_ALICE,
          data: SAMPLE_BACKUP,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const { initFileSync, retryFileSync, resolveSyncConflict } = await import('./fileSync');
    await initFileSync();

    // First PUT uses If-Match from known remote timestamp and turns 409 into conflict
    await retryFileSync();
    expect(putHeadersSeen[0].ifMatch).toBe('"2026-12-16T12:00:00.000Z"');
    expect(localStorage.getItem('attendance_sync_dirty')).toBe('1');

    // Keeping local changes resolves conflict by omitting If-Match (force overwrite)
    await resolveSyncConflict('keep-local');
    expect(putHeadersSeen[1].ifMatch).toBe('');
    expect(putHeadersSeen[1].ifNoneMatch).toBe('');
    expect(localStorage.getItem('attendance_sync_dirty')).toBeNull();
    expect(localStorage.getItem('attendance_sync_remote_at')).toBe('2026-12-16T12:35:00.000Z');
  });
});
