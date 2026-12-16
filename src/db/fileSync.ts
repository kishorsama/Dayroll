import { useSyncExternalStore } from 'react';
import { exportBackupData, importBackupData } from './database';

export type FileSyncStatus = 'checking' | 'synced' | 'saving' | 'offline' | 'error';

export interface FileSyncState {
  status: FileSyncStatus;
  error: string | null;
  lastSavedAt: number | null;
}

let state: FileSyncState = {
  status: 'checking',
  error: null,
  lastSavedAt: null,
};

let fileApiAvailable = false;
let hydrated = false;
let pendingAfterHydrate = false;
let initPromise: Promise<void> | null = null;
let writeQueue: Promise<void> = Promise.resolve();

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

async function putCurrentDataToFile(): Promise<void> {
  emit({ ...state, status: 'saving', error: null });
  const payload = await exportBackupData();
  const res = await fetch('/api/data', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    cache: 'no-store',
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const errJson = (await res.json()) as { error?: string };
      if (errJson.error) msg = errJson.error;
    } catch {
      // ignore parse failure
    }
    throw new Error(msg);
  }
  emit({ status: 'synced', error: null, lastSavedAt: Date.now() });
}

export function scheduleFileSync(): void {
  if (!hydrated) {
    pendingAfterHydrate = true;
    return;
  }
  if (!fileApiAvailable) {
    return;
  }

  writeQueue = writeQueue
    .catch(() => {})
    .then(() => putCurrentDataToFile())
    .catch((err) => {
      emit({
        status: 'error',
        error: err instanceof Error ? err.message : 'Failed to save data/attendance.json',
        lastSavedAt: state.lastSavedAt,
      });
    });
}

export async function retryFileSync(): Promise<void> {
  if (!fileApiAvailable) {
    initPromise = null;
    await initFileSync();
    return;
  }
  scheduleFileSync();
  await writeQueue;
}

export function initFileSync(): Promise<void> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      const res = await fetch('/api/data', { cache: 'no-store' });
      if (!res.ok) {
        fileApiAvailable = false;
        hydrated = true;
        emit({ status: 'offline', error: null, lastSavedAt: null });
        return;
      }

      const json = (await res.json()) as {
        exists?: boolean;
        data?: unknown;
      };

      fileApiAvailable = true;

      if (json.exists && json.data) {
        const result = await importBackupData(json.data);
        hydrated = true;
        if (result.subjectsColorMigrated) {
          await putCurrentDataToFile();
        } else {
          emit({ status: 'synced', error: null, lastSavedAt: Date.now() });
        }
      } else {
        const existingLocal = await exportBackupData();
        const hasLocalData =
          existingLocal.subjects.length > 0 ||
          existingLocal.statuses.length > 0 ||
          existingLocal.slotTypes.length > 0 ||
          existingLocal.sessions.length > 0;

        hydrated = true;
        if (hasLocalData) {
          await putCurrentDataToFile();
        } else {
          emit({ status: 'synced', error: null, lastSavedAt: null });
        }
      }

      if (pendingAfterHydrate) {
        pendingAfterHydrate = false;
        scheduleFileSync();
      }
    } catch {
      fileApiAvailable = false;
      hydrated = true;
      emit({ status: 'offline', error: null, lastSavedAt: null });
    }
  })();

  return initPromise;
}

