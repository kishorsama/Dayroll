import { useSyncExternalStore } from 'react';
import { exportBackupData, importBackupData } from './database';

export type SyncStorageTarget = 'local-file' | 'cloud' | null;

export type FileSyncStatus =
  | 'checking'
  | 'synced'
  | 'saving'
  | 'locked'
  | 'conflict'
  | 'offline'
  | 'error';

export interface FileSyncState {
  status: FileSyncStatus;
  storage: SyncStorageTarget;
  error: string | null;
  lastSavedAt: number | null;
  remoteUpdatedAt: string | null;
  stayOfflineOptOut: boolean;
}

interface RemoteApiGetResponse {
  exists?: boolean;
  storage?: 'local-file' | 'cloud';
  updated_at?: string;
  data?: unknown;
  authRequired?: boolean;
  error?: string;
}

interface RemoteApiPutResponse {
  ok?: boolean;
  storage?: 'local-file' | 'cloud';
  saved_at?: string;
  error?: string;
}

const PASSCODE_KEY = 'attendance_sync_passcode';
const DIRTY_KEY = 'attendance_sync_dirty';
const REMOTE_AT_KEY = 'attendance_sync_remote_at';
const STAY_OFFLINE_KEY = 'attendance_sync_stay_offline';
const REFRESH_COOLDOWN_MS = 4000;

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, value);
  } catch {
    // ignore storage errors
  }
}

function removeStorage(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    // ignore storage errors
  }
}

function isDirty(): boolean {
  return readStorage(DIRTY_KEY) === '1';
}

function setDirty(dirty: boolean): void {
  if (dirty) {
    writeStorage(DIRTY_KEY, '1');
  } else {
    removeStorage(DIRTY_KEY);
  }
}

function hasStayOfflineOptOut(): boolean {
  return readStorage(STAY_OFFLINE_KEY) === '1';
}

let state: FileSyncState = {
  status: 'checking',
  storage: null,
  error: null,
  lastSavedAt: null,
  remoteUpdatedAt: readStorage(REMOTE_AT_KEY),
  stayOfflineOptOut: hasStayOfflineOptOut(),
};

let apiAvailable = false;
let hydrated = false;
let pendingAfterHydrate = false;
let initPromise: Promise<void> | null = null;
let writeQueue: Promise<void> = Promise.resolve();
let syncInFlight = false;
let lastRefreshCheckAt = 0;
let listenersRegistered = false;
let pendingRemote: {
  data: unknown;
  updatedAt: string | null;
  storage: SyncStorageTarget;
} | null = null;

const listeners = new Set<() => void>();

function emit(next: FileSyncState) {
  state = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): FileSyncState {
  return state;
}

export function useFileSyncState(): FileSyncState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function buildAuthHeaders(extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  const passcode = readStorage(PASSCODE_KEY);
  if (passcode) {
    headers.Authorization = `Bearer ${passcode}`;
  }
  return headers;
}

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function putCurrentDataToRemote(targetStorage: SyncStorageTarget): Promise<void> {
  syncInFlight = true;
  emit({
    ...state,
    status: 'saving',
    storage: targetStorage ?? state.storage,
    error: null,
  });
  try {
    const payload = await exportBackupData();
    const res = await fetch('/api/data', {
      method: 'PUT',
      headers: buildAuthHeaders({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
      cache: 'no-store',
    });

    const json = await parseJsonSafe<RemoteApiPutResponse>(res);

    if (res.status === 401) {
      removeStorage(PASSCODE_KEY);
      apiAvailable = false;
      emit({
        status: 'locked',
        storage: 'cloud',
        error: 'Session locked. Please enter your sync passcode again.',
        lastSavedAt: state.lastSavedAt,
        remoteUpdatedAt: state.remoteUpdatedAt,
        stayOfflineOptOut: hasStayOfflineOptOut(),
      });
      return;
    }

    if (!res.ok) {
      throw new Error(json?.error || `HTTP ${res.status}`);
    }

    const storage: SyncStorageTarget =
      json?.storage === 'cloud' ? 'cloud' : targetStorage ?? state.storage ?? 'local-file';
    const savedAtIso = json?.saved_at ?? null;
    if (savedAtIso) {
      writeStorage(REMOTE_AT_KEY, savedAtIso);
    }
    setDirty(false);
    pendingRemote = null;

    emit({
      status: 'synced',
      storage,
      error: null,
      lastSavedAt: Date.now(),
      remoteUpdatedAt: savedAtIso ?? state.remoteUpdatedAt,
      stayOfflineOptOut: hasStayOfflineOptOut(),
    });
  } finally {
    syncInFlight = false;
  }
}

export function scheduleFileSync(): void {
  setDirty(true);

  if (!hydrated) {
    pendingAfterHydrate = true;
    return;
  }
  if (!apiAvailable || state.status === 'conflict') {
    return;
  }

  writeQueue = writeQueue
    .catch(() => {})
    .then(() => putCurrentDataToRemote(state.storage))
    .catch((err) => {
      const targetLabel =
        state.storage === 'cloud' ? 'cloud sync' : 'data/attendance.json';
      emit({
        ...state,
        status: 'error',
        error: err instanceof Error ? err.message : `Failed to save to ${targetLabel}`,
      });
    });
}

export async function retryFileSync(): Promise<void> {
  if (!apiAvailable) {
    initPromise = null;
    await initFileSync();
    return;
  }
  if (state.status === 'conflict') {
    return;
  }
  scheduleFileSync();
  await writeQueue;
}

export async function refreshFromRemote(): Promise<void> {
  if (!apiAvailable || syncInFlight || state.status === 'conflict') return;
  if (isDirty()) return;

  lastRefreshCheckAt = Date.now();
  try {
    const res = await fetch('/api/data', {
      headers: buildAuthHeaders(),
      cache: 'no-store',
    });
    if (!res.ok) return;

    const json = await parseJsonSafe<RemoteApiGetResponse>(res);
    if (!json || !json.exists || !json.data) return;

    const knownRemoteAt = readStorage(REMOTE_AT_KEY);
    if (json.updated_at && knownRemoteAt && json.updated_at === knownRemoteAt) {
      return;
    }
    if (isDirty() || syncInFlight) return;

    await importBackupData(json.data);
    if (json.updated_at) {
      writeStorage(REMOTE_AT_KEY, json.updated_at);
    }

    emit({
      ...state,
      status: 'synced',
      storage: json.storage === 'cloud' ? 'cloud' : state.storage,
      error: null,
      lastSavedAt: Date.now(),
      remoteUpdatedAt: json.updated_at ?? state.remoteUpdatedAt,
    });
  } catch {
    // Ignore transient background refresh errors
  }
}

export async function unlockCloudSync(passcode: string): Promise<boolean> {
  const trimmed = passcode.trim();
  if (!trimmed) {
    emit({
      ...state,
      status: 'locked',
      storage: 'cloud',
      error: 'Please enter your sync passcode.',
    });
    return false;
  }

  removeStorage(STAY_OFFLINE_KEY);
  writeStorage(PASSCODE_KEY, trimmed);
  initPromise = null;
  await initFileSync();

  return state.status === 'synced' || state.status === 'conflict';
}

export function lockCloudSync(): void {
  removeStorage(PASSCODE_KEY);
  apiAvailable = false;
  initPromise = null;
  pendingRemote = null;
  emit({
    status: 'locked',
    storage: 'cloud',
    error: null,
    lastSavedAt: null,
    remoteUpdatedAt: state.remoteUpdatedAt,
    stayOfflineOptOut: hasStayOfflineOptOut(),
  });
}

export function setStayOfflineOptOut(optOut: boolean): void {
  if (optOut) {
    writeStorage(STAY_OFFLINE_KEY, '1');
  } else {
    removeStorage(STAY_OFFLINE_KEY);
  }
  emit({
    ...state,
    stayOfflineOptOut: optOut,
  });
}

export async function resolveSyncConflict(
  choice: 'keep-local' | 'use-remote'
): Promise<void> {
  const targetStorage = pendingRemote?.storage ?? state.storage ?? 'cloud';
  apiAvailable = true;
  hydrated = true;

  if (choice === 'keep-local') {
    await putCurrentDataToRemote(targetStorage);
    return;
  }

  let remoteData = pendingRemote?.data;
  let remoteUpdatedAt = pendingRemote?.updatedAt ?? null;

  if (!remoteData) {
    const res = await fetch('/api/data', {
      headers: buildAuthHeaders(),
      cache: 'no-store',
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = await parseJsonSafe<RemoteApiGetResponse>(res);
    if (!json?.exists || !json.data) {
      throw new Error('Cloud copy is empty.');
    }
    remoteData = json.data;
    remoteUpdatedAt = json.updated_at ?? null;
  }

  await importBackupData(remoteData);
  setDirty(false);
  pendingRemote = null;
  if (remoteUpdatedAt) {
    writeStorage(REMOTE_AT_KEY, remoteUpdatedAt);
  }

  emit({
    status: 'synced',
    storage: targetStorage,
    error: null,
    lastSavedAt: Date.now(),
    remoteUpdatedAt,
    stayOfflineOptOut: hasStayOfflineOptOut(),
  });
}

function registerWindowListeners(): void {
  if (listenersRegistered || typeof window === 'undefined') return;
  listenersRegistered = true;

  window.addEventListener('online', () => {
    if (apiAvailable && isDirty() && state.status !== 'conflict' && !syncInFlight) {
      void retryFileSync();
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (
        document.visibilityState === 'visible' &&
        state.storage === 'cloud' &&
        state.status === 'synced' &&
        !isDirty() &&
        Date.now() - lastRefreshCheckAt > REFRESH_COOLDOWN_MS
      ) {
        void refreshFromRemote();
      }
    });
  }
}

export function initFileSync(): Promise<void> {
  if (initPromise) return initPromise;

  registerWindowListeners();

  initPromise = (async () => {
    const hadSavedPasscode = Boolean(readStorage(PASSCODE_KEY));
    emit({
      ...state,
      status: 'checking',
      error: null,
      stayOfflineOptOut: hasStayOfflineOptOut(),
    });

    try {
      const res = await fetch('/api/data', {
        headers: buildAuthHeaders(),
        cache: 'no-store',
      });

      const json = await parseJsonSafe<RemoteApiGetResponse>(res);

      if (res.status === 401 || json?.authRequired) {
        removeStorage(PASSCODE_KEY);
        apiAvailable = false;
        hydrated = true;
        emit({
          status: 'locked',
          storage: 'cloud',
          error: hadSavedPasscode ? 'Incorrect passcode. Please try again.' : null,
          lastSavedAt: null,
          remoteUpdatedAt: readStorage(REMOTE_AT_KEY),
          stayOfflineOptOut: hasStayOfflineOptOut(),
        });
        return;
      }

      if (res.status === 503) {
        apiAvailable = false;
        hydrated = true;
        emit({
          status: 'error',
          storage: 'cloud',
          error: json?.error || 'Cloud sync backend is not configured yet.',
          lastSavedAt: null,
          remoteUpdatedAt: readStorage(REMOTE_AT_KEY),
          stayOfflineOptOut: hasStayOfflineOptOut(),
        });
        return;
      }

      if (!res.ok || !json) {
        apiAvailable = false;
        hydrated = true;
        emit({
          status: 'offline',
          storage: null,
          error: null,
          lastSavedAt: null,
          remoteUpdatedAt: readStorage(REMOTE_AT_KEY),
          stayOfflineOptOut: hasStayOfflineOptOut(),
        });
        return;
      }

      const remoteTarget: SyncStorageTarget =
        json.storage === 'cloud' ? 'cloud' : 'local-file';
      apiAvailable = true;

      const dirty = isDirty();
      const knownRemoteAt = readStorage(REMOTE_AT_KEY);

      if (json.exists && json.data) {
        if (dirty) {
          const sameRemoteRevision = Boolean(
            json.updated_at && knownRemoteAt && json.updated_at === knownRemoteAt
          );
          if (sameRemoteRevision) {
            hydrated = true;
            await putCurrentDataToRemote(remoteTarget);
          } else {
            pendingRemote = {
              data: json.data,
              updatedAt: json.updated_at ?? null,
              storage: remoteTarget,
            };
            hydrated = true;
            emit({
              status: 'conflict',
              storage: remoteTarget,
              error: null,
              lastSavedAt: state.lastSavedAt,
              remoteUpdatedAt: json.updated_at ?? null,
              stayOfflineOptOut: hasStayOfflineOptOut(),
            });
            return;
          }
        } else {
          const result = await importBackupData(json.data);
          if (json.updated_at) {
            writeStorage(REMOTE_AT_KEY, json.updated_at);
          }
          hydrated = true;
          if (result.subjectsColorMigrated) {
            await putCurrentDataToRemote(remoteTarget);
          } else {
            emit({
              status: 'synced',
              storage: remoteTarget,
              error: null,
              lastSavedAt: Date.now(),
              remoteUpdatedAt: json.updated_at ?? null,
              stayOfflineOptOut: hasStayOfflineOptOut(),
            });
          }
        }
      } else {
        const existingLocal = await exportBackupData();
        const hasLocalData =
          existingLocal.subjects.length > 0 ||
          existingLocal.statuses.length > 0 ||
          existingLocal.slotTypes.length > 0 ||
          existingLocal.sessions.length > 0 ||
          (existingLocal.semesters?.length ?? 0) > 0;

        hydrated = true;
        if (hasLocalData || dirty) {
          await putCurrentDataToRemote(remoteTarget);
        } else {
          setDirty(false);
          emit({
            status: 'synced',
            storage: remoteTarget,
            error: null,
            lastSavedAt: null,
            remoteUpdatedAt: null,
            stayOfflineOptOut: hasStayOfflineOptOut(),
          });
        }
      }

      if (pendingAfterHydrate) {
        pendingAfterHydrate = false;
        scheduleFileSync();
      }
    } catch {
      apiAvailable = false;
      hydrated = true;
      emit({
        status: 'offline',
        storage: null,
        error: null,
        lastSavedAt: null,
        remoteUpdatedAt: readStorage(REMOTE_AT_KEY),
        stayOfflineOptOut: hasStayOfflineOptOut(),
      });
    }
  })();

  return initPromise;
}
