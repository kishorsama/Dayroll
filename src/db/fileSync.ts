import { useSyncExternalStore } from 'react';
import {
  clearAllLocalData,
  exportBackupData,
  importBackupData,
} from './database';
import { trackSignUp } from '../utils/analytics';
import {
  clearStoredReferralCode,
  getStoredReferralCode,
} from '../utils/referral';
import { unsubscribeCurrentDevicePushBestEffort } from '../utils/pushNotifications';

export type SyncStorageTarget = 'local-file' | 'cloud' | null;

export type FileSyncStatus =
  | 'checking'
  | 'synced'
  | 'saving'
  | 'locked'
  | 'conflict'
  | 'offline'
  | 'error';

export interface CloudAuthUser {
  id: string;
  username: string;
  email: string | null;
  displayName: string;
  hasPassword?: boolean;
  avatarUrl?: string | null;
  referralCode?: string | null;
}

export interface FileSyncState {
  status: FileSyncStatus;
  storage: SyncStorageTarget;
  error: string | null;
  lastSavedAt: number | null;
  remoteUpdatedAt: string | null;
  stayOfflineOptOut: boolean;
  user: CloudAuthUser | null;
  googleEnabled: boolean;
}

interface RemoteApiGetResponse {
  exists?: boolean;
  storage?: 'local-file' | 'cloud';
  updated_at?: string;
  data?: unknown;
  authRequired?: boolean;
  googleEnabled?: boolean;
  user?: CloudAuthUser | null;
  newSignup?: { method: 'google'; referralCode: string | null } | null;
  clearReferral?: boolean;
  error?: string;
}

interface RemoteApiPutResponse {
  ok?: boolean;
  storage?: 'local-file' | 'cloud';
  saved_at?: string;
  user?: CloudAuthUser | null;
  conflict?: boolean;
  current_updated_at?: string | null;
  error?: string;
}

interface AuthResponse {
  user?: CloudAuthUser;
  recoveryCodes?: string[];
  remainingRecoveryCodes?: number;
  attributedReferralCode?: string | null;
  error?: string;
}

const LEGACY_PASSCODE_KEY = 'attendance_sync_passcode';
const DIRTY_KEY = 'attendance_sync_dirty';
const REMOTE_AT_KEY = 'attendance_sync_remote_at';
const STAY_OFFLINE_KEY = 'attendance_sync_stay_offline';
const LAST_USER_ID_KEY = 'attendance_sync_last_user_id';
const DELETED_LOCAL_KEY = 'attendance_sync_deleted_local';
const REFRESH_COOLDOWN_MS = 4000;
const CLOUD_WRITE_DEBOUNCE_MS = 800;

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

async function clearSyncedCloudCacheOnLock(): Promise<void> {
  if (!readStorage(LAST_USER_ID_KEY) || isDirty()) {
    return;
  }
  await clearAllLocalData();
  removeStorage(REMOTE_AT_KEY);
  removeStorage(LAST_USER_ID_KEY);
  removeStorage(DELETED_LOCAL_KEY);
}

let state: FileSyncState = {
  status: 'checking',
  storage: null,
  error: null,
  lastSavedAt: null,
  remoteUpdatedAt: readStorage(REMOTE_AT_KEY),
  stayOfflineOptOut: hasStayOfflineOptOut(),
  user: null,
  googleEnabled: false,
};

let syncEpoch = 0;
let apiAvailable = false;
let hydrated = false;
let pendingAfterHydrate = false;
let initPromise: Promise<void> | null = null;
let writeQueue: Promise<void> = Promise.resolve();
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let activeRefreshAbort: AbortController | null = null;
let activeWriteAbort: AbortController | null = null;
let syncInFlight = false;
let lastRefreshCheckAt = 0;
let listenersRegistered = false;
let pendingRemote: {
  data: unknown;
  updatedAt: string | null;
  storage: SyncStorageTarget;
  user: CloudAuthUser | null;
  googleEnabled: boolean;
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

async function parseJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function consumeUrlAuthError(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const url = new URL(window.location.href);
    const authErr = url.searchParams.get('auth_error');
    if (!authErr) return null;
    url.searchParams.delete('auth_error');
    window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    return `Sign-in failed (${authErr}).`;
  } catch {
    return null;
  }
}

function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError');
}

function enqueueRemoteWrite(): void {
  const scheduledEpoch = syncEpoch;
  writeQueue = writeQueue
    .catch(() => {})
    .then(() => putCurrentDataToRemote(state.storage, scheduledEpoch))
    .catch((err) => {
      if (scheduledEpoch !== syncEpoch || isAbortError(err)) {
        return;
      }
      const targetLabel =
        state.storage === 'cloud' ? 'cloud sync' : 'data/attendance.json';
      emit({
        ...state,
        status: 'error',
        error: err instanceof Error ? err.message : `Failed to save to ${targetLabel}`,
      });
    });
}

function clearDebounceTimer(): void {
  if (debounceTimer !== null) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
}

async function putCurrentDataToRemote(
  targetStorage: SyncStorageTarget,
  expectedEpoch = syncEpoch,
  options: { forceOverwrite?: boolean } = {}
): Promise<void> {
  if (expectedEpoch !== syncEpoch) return;

  syncInFlight = true;
  emit({
    ...state,
    status: 'saving',
    storage: targetStorage ?? state.storage,
    error: null,
  });

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  activeWriteAbort = controller;

  try {
    const payload = await exportBackupData();
    if (expectedEpoch !== syncEpoch) return;

    const effectiveStorage = targetStorage ?? state.storage;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (effectiveStorage === 'cloud' && !options.forceOverwrite) {
      const knownRemoteAt = readStorage(REMOTE_AT_KEY);
      if (knownRemoteAt) {
        headers['If-Match'] = `"${knownRemoteAt}"`;
      } else {
        headers['If-None-Match'] = '*';
      }
    }

    const res = await fetch('/api/data', {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload),
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller?.signal,
    });
    if (expectedEpoch !== syncEpoch) return;

    const json = await parseJsonSafe<RemoteApiPutResponse & { googleEnabled?: boolean }>(
      res
    );
    if (expectedEpoch !== syncEpoch) return;

    if (res.status === 401) {
      apiAvailable = false;
      emit({
        status: 'locked',
        storage: 'cloud',
        error: 'Session expired. Please sign in again to sync.',
        lastSavedAt: state.lastSavedAt,
        remoteUpdatedAt: state.remoteUpdatedAt,
        stayOfflineOptOut: hasStayOfflineOptOut(),
        user: null,
        googleEnabled: Boolean(json?.googleEnabled ?? state.googleEnabled),
      });
      return;
    }

    if (res.status === 409) {
      let latestData: unknown = undefined;
      let latestUpdatedAt: string | null = json?.current_updated_at ?? null;
      let latestUser = state.user;
      let latestGoogleEnabled = state.googleEnabled;

      try {
        const latestRes = await fetch('/api/data', {
          cache: 'no-store',
          credentials: 'same-origin',
          signal: controller?.signal,
        });
        if (expectedEpoch !== syncEpoch) return;
        if (latestRes.ok) {
          const latestJson = await parseJsonSafe<RemoteApiGetResponse>(latestRes);
          if (expectedEpoch !== syncEpoch) return;
          if (latestJson) {
            latestData = latestJson.exists ? latestJson.data ?? null : null;
            latestUpdatedAt = latestJson.updated_at ?? latestUpdatedAt;
            latestUser = latestJson.user ?? latestUser;
            latestGoogleEnabled = Boolean(latestJson.googleEnabled ?? latestGoogleEnabled);
          }
        }
      } catch {
        // Fall back to resolving on user action if background GET fails
      }

      pendingRemote = {
        data: latestData,
        updatedAt: latestUpdatedAt,
        storage: 'cloud',
        user: latestUser,
        googleEnabled: latestGoogleEnabled,
      };
      setDirty(true);
      emit({
        status: 'conflict',
        storage: 'cloud',
        error: null,
        lastSavedAt: state.lastSavedAt,
        remoteUpdatedAt: latestUpdatedAt,
        stayOfflineOptOut: hasStayOfflineOptOut(),
        user: latestUser,
        googleEnabled: latestGoogleEnabled,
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
    removeStorage(DELETED_LOCAL_KEY);
    pendingRemote = null;

    emit({
      status: 'synced',
      storage,
      error: null,
      lastSavedAt: Date.now(),
      remoteUpdatedAt: savedAtIso ?? state.remoteUpdatedAt,
      stayOfflineOptOut: hasStayOfflineOptOut(),
      user: json?.user ?? state.user,
      googleEnabled: state.googleEnabled,
    });
  } finally {
    if (activeWriteAbort === controller) {
      activeWriteAbort = null;
    }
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

  if (state.storage === 'cloud') {
    clearDebounceTimer();
    emit({ ...state, status: 'saving', error: null });
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      enqueueRemoteWrite();
    }, CLOUD_WRITE_DEBOUNCE_MS);
    return;
  }

  enqueueRemoteWrite();
}

export async function retryFileSync(): Promise<void> {
  clearDebounceTimer();
  if (!apiAvailable) {
    initPromise = null;
    await initFileSync();
    return;
  }
  if (state.status === 'conflict') {
    return;
  }
  setDirty(true);
  enqueueRemoteWrite();
  await writeQueue;
}

export async function refreshFromRemote(): Promise<void> {
  if (!apiAvailable || syncInFlight || debounceTimer !== null || state.status === 'conflict') {
    return;
  }
  if (isDirty()) return;

  const epoch = syncEpoch;
  activeRefreshAbort?.abort();
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  activeRefreshAbort = controller;
  lastRefreshCheckAt = Date.now();

  try {
    const res = await fetch('/api/data', {
      cache: 'no-store',
      credentials: 'same-origin',
      signal: controller?.signal,
    });
    if (epoch !== syncEpoch) return;

    if (res.status === 401) {
      const errJson = await parseJsonSafe<RemoteApiGetResponse>(res);
      if (epoch !== syncEpoch) return;
      apiAvailable = false;
      await clearSyncedCloudCacheOnLock();
      if (epoch !== syncEpoch) return;
      emit({
        status: 'locked',
        storage: 'cloud',
        error: null,
        lastSavedAt: null,
        remoteUpdatedAt: null,
        stayOfflineOptOut: hasStayOfflineOptOut(),
        user: null,
        googleEnabled: Boolean(errJson?.googleEnabled ?? state.googleEnabled),
      });
      return;
    }
    if (!res.ok) return;

    const json = await parseJsonSafe<RemoteApiGetResponse>(res);
    if (epoch !== syncEpoch) return;
    if (!json || !json.exists || !json.data) return;

    const knownRemoteAt = readStorage(REMOTE_AT_KEY);
    if (json.updated_at && knownRemoteAt && json.updated_at === knownRemoteAt) {
      return;
    }
    if (isDirty() || syncInFlight || debounceTimer !== null || epoch !== syncEpoch) return;

    await importBackupData(json.data);
    if (epoch !== syncEpoch) return;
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
      user: json.user ?? state.user,
      googleEnabled: Boolean(json.googleEnabled ?? state.googleEnabled),
    });
  } catch {
    // Ignore transient background refresh or abort errors
  } finally {
    if (activeRefreshAbort === controller) {
      activeRefreshAbort = null;
    }
  }
}

async function submitAuthEndpoint(
  endpoint: '/api/auth/login' | '/api/auth/signup' | '/api/auth/reset-password',
  payload: Record<string, unknown>
): Promise<{
  ok: boolean;
  recoveryCodes?: string[];
  remainingRecoveryCodes?: number;
  attributedReferralCode?: string | null;
}> {
  emit({
    ...state,
    error: null,
  });

  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
      credentials: 'same-origin',
    });

    const json = await parseJsonSafe<AuthResponse>(res);
    if (!res.ok || !json?.user) {
      emit({
        ...state,
        status: 'locked',
        storage: 'cloud',
        error: json?.error || `Authentication failed (HTTP ${res.status}).`,
      });
      return { ok: false };
    }

    syncEpoch += 1;
    activeRefreshAbort?.abort();
    activeRefreshAbort = null;
    activeWriteAbort?.abort();
    activeWriteAbort = null;
    removeStorage(STAY_OFFLINE_KEY);
    initPromise = null;
    await initFileSync();
    return {
      ok: state.status === 'synced' || state.status === 'conflict',
      recoveryCodes: json.recoveryCodes,
      remainingRecoveryCodes: json.remainingRecoveryCodes,
      attributedReferralCode: json.attributedReferralCode,
    };
  } catch (err) {
    emit({
      ...state,
      status: 'locked',
      storage: 'cloud',
      error: err instanceof Error ? err.message : 'Network error during sign-in.',
    });
    return { ok: false };
  }
}

export async function loginCloudAccount(
  username: string,
  password: string
): Promise<boolean> {
  const result = await submitAuthEndpoint('/api/auth/login', { username, password });
  if (result.ok) {
    clearStoredReferralCode();
  }
  return result.ok;
}

export async function signUpCloudAccount(
  username: string,
  password: string,
  displayName?: string
): Promise<{ ok: boolean; recoveryCodes?: string[] }> {
  const referralCode = getStoredReferralCode();
  const payload: Record<string, unknown> = { username, password, displayName };
  if (referralCode) {
    payload.referralCode = referralCode;
  }
  const result = await submitAuthEndpoint('/api/auth/signup', payload);
  if (result.ok) {
    const attributedCode =
      result.attributedReferralCode !== undefined
        ? result.attributedReferralCode
        : referralCode;
    trackSignUp('password', attributedCode);
    clearStoredReferralCode();
  }
  return result;
}

export async function resetCloudPassword(
  username: string,
  recoveryCode: string,
  newPassword: string
): Promise<{ ok: boolean; remainingRecoveryCodes?: number }> {
  const result = await submitAuthEndpoint('/api/auth/reset-password', {
    username,
    recoveryCode,
    newPassword,
  });
  if (result.ok) {
    clearStoredReferralCode();
  }
  return result;
}

export async function getRecoveryCodeCount(): Promise<number | null> {
  try {
    const res = await fetch('/api/auth/recovery-codes', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (!res.ok) return null;
    const json = await parseJsonSafe<{ remainingCount?: number }>(res);
    return typeof json?.remainingCount === 'number' ? json.remainingCount : null;
  } catch {
    return null;
  }
}

export async function regenerateRecoveryCodes(
  currentPassword: string
): Promise<string[]> {
  const res = await fetch('/api/auth/recovery-codes/regenerate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPassword }),
    cache: 'no-store',
    credentials: 'same-origin',
  });
  const json = await parseJsonSafe<{ recoveryCodes?: string[]; error?: string }>(res);
  if (!res.ok || !Array.isArray(json?.recoveryCodes)) {
    throw new Error(json?.error || `Failed to regenerate recovery codes (HTTP ${res.status}).`);
  }
  return json.recoveryCodes;
}

export async function logoutCloudAccount(clearLocal = true): Promise<void> {
  syncEpoch += 1;
  clearDebounceTimer();
  activeRefreshAbort?.abort();
  activeRefreshAbort = null;
  activeWriteAbort?.abort();
  activeWriteAbort = null;

  apiAvailable = false;
  initPromise = null;
  pendingRemote = null;

  await writeQueue.catch(() => {});

  // Unsubscribe this device before revoking the session cookie so the server can delete it too
  await unsubscribeCurrentDevicePushBestEffort({ notifyServer: true });

  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      cache: 'no-store',
      credentials: 'same-origin',
    });
  } catch {
    // Proceed with local sign-out even if offline
  }

  if (clearLocal) {
    await clearAllLocalData();
    setDirty(false);
    removeStorage(REMOTE_AT_KEY);
    removeStorage(LAST_USER_ID_KEY);
    removeStorage(DELETED_LOCAL_KEY);
  }
  clearStoredReferralCode();

  emit({
    status: 'locked',
    storage: 'cloud',
    error: null,
    lastSavedAt: null,
    remoteUpdatedAt: null,
    stayOfflineOptOut: hasStayOfflineOptOut(),
    user: null,
    googleEnabled: state.googleEnabled,
  });
}

export async function logoutAllDevices(clearLocal = true): Promise<void> {
  const res = await fetch('/api/auth/logout-all', {
    method: 'POST',
    cache: 'no-store',
    credentials: 'same-origin',
  });
  const json = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
  if (!res.ok || !json?.ok) {
    throw new Error(json?.error || `Failed to sign out of all devices (HTTP ${res.status}).`);
  }

  syncEpoch += 1;
  clearDebounceTimer();
  activeRefreshAbort?.abort();
  activeRefreshAbort = null;
  activeWriteAbort?.abort();
  activeWriteAbort = null;

  apiAvailable = false;
  initPromise = null;
  pendingRemote = null;

  await writeQueue.catch(() => {});

  // Server already revoked every push subscription row for this user
  await unsubscribeCurrentDevicePushBestEffort({ notifyServer: false });

  if (clearLocal) {
    await clearAllLocalData();
    setDirty(false);
    removeStorage(REMOTE_AT_KEY);
    removeStorage(LAST_USER_ID_KEY);
    removeStorage(DELETED_LOCAL_KEY);
  }
  clearStoredReferralCode();

  emit({
    status: 'locked',
    storage: 'cloud',
    error: null,
    lastSavedAt: null,
    remoteUpdatedAt: null,
    stayOfflineOptOut: hasStayOfflineOptOut(),
    user: null,
    googleEnabled: state.googleEnabled,
  });
}

export interface DeleteCloudAccountOptions {
  password?: string;
  confirmation?: string;
  clearLocal?: boolean;
}

export async function deleteCloudAccount(
  options: DeleteCloudAccountOptions
): Promise<void> {
  const res = await fetch('/api/auth/delete-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      password: options.password,
      confirmation: options.confirmation,
    }),
    cache: 'no-store',
    credentials: 'same-origin',
  });

  const json = await parseJsonSafe<{ ok?: boolean; error?: string }>(res);
  if (!res.ok || !json?.ok) {
    throw new Error(json?.error || `Failed to delete account (HTTP ${res.status}).`);
  }

  syncEpoch += 1;
  clearDebounceTimer();
  activeRefreshAbort?.abort();
  activeRefreshAbort = null;
  activeWriteAbort?.abort();
  activeWriteAbort = null;

  apiAvailable = false;
  initPromise = null;
  pendingRemote = null;

  await writeQueue.catch(() => {});

  // Server already deleted push subscriptions for this user on account deletion
  await unsubscribeCurrentDevicePushBestEffort({ notifyServer: false });

  if (options.clearLocal) {
    await clearAllLocalData();
    setDirty(false);
    removeStorage(DELETED_LOCAL_KEY);
  } else {
    writeStorage(DELETED_LOCAL_KEY, '1');
  }
  removeStorage(REMOTE_AT_KEY);
  removeStorage(LAST_USER_ID_KEY);
  clearStoredReferralCode();
  writeStorage(STAY_OFFLINE_KEY, '1');

  emit({
    status: 'locked',
    storage: 'cloud',
    error: null,
    lastSavedAt: null,
    remoteUpdatedAt: null,
    stayOfflineOptOut: true,
    user: null,
    googleEnabled: state.googleEnabled,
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
  const epoch = syncEpoch;
  const targetStorage = pendingRemote?.storage ?? state.storage ?? 'cloud';
  apiAvailable = true;
  hydrated = true;

  if (choice === 'keep-local') {
    await putCurrentDataToRemote(targetStorage, epoch, { forceOverwrite: true });
    return;
  }

  let remoteData: unknown = pendingRemote?.data ?? null;
  let remoteExists = Boolean(pendingRemote?.data);
  let remoteUpdatedAt = pendingRemote?.updatedAt ?? null;
  let remoteUser = pendingRemote?.user ?? state.user;

  if (!pendingRemote || pendingRemote.data === undefined) {
    const res = await fetch('/api/data', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    if (epoch !== syncEpoch) return;
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = await parseJsonSafe<RemoteApiGetResponse>(res);
    if (epoch !== syncEpoch) return;
    remoteExists = Boolean(json?.exists && json.data);
    remoteData = remoteExists ? json!.data : null;
    remoteUpdatedAt = json?.updated_at ?? null;
    remoteUser = json?.user ?? remoteUser;
  }

  if (remoteExists && remoteData) {
    await importBackupData(remoteData);
  } else {
    await clearAllLocalData();
  }
  if (epoch !== syncEpoch) return;
  setDirty(false);
  removeStorage(DELETED_LOCAL_KEY);
  pendingRemote = null;
  if (remoteUpdatedAt) {
    writeStorage(REMOTE_AT_KEY, remoteUpdatedAt);
  } else {
    removeStorage(REMOTE_AT_KEY);
  }

  emit({
    status: 'synced',
    storage: targetStorage,
    error: null,
    lastSavedAt: Date.now(),
    remoteUpdatedAt,
    stayOfflineOptOut: hasStayOfflineOptOut(),
    user: remoteUser,
    googleEnabled: state.googleEnabled,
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
      if (document.visibilityState === 'hidden') {
        if (apiAvailable && debounceTimer !== null && state.status !== 'conflict') {
          clearDebounceTimer();
          enqueueRemoteWrite();
        }
        return;
      }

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

  removeStorage(LEGACY_PASSCODE_KEY);
  registerWindowListeners();

  initPromise = (async () => {
    const epoch = syncEpoch;
    const urlAuthError = consumeUrlAuthError();

    emit({
      ...state,
      status: 'checking',
      error: null,
      stayOfflineOptOut: hasStayOfflineOptOut(),
    });

    try {
      const res = await fetch('/api/data', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (epoch !== syncEpoch) return;

      const json = await parseJsonSafe<RemoteApiGetResponse>(res);
      if (epoch !== syncEpoch) return;

      if (res.status === 401 || json?.authRequired) {
        apiAvailable = false;
        hydrated = true;
        await clearSyncedCloudCacheOnLock();
        if (epoch !== syncEpoch) return;
        emit({
          status: 'locked',
          storage: 'cloud',
          error: urlAuthError,
          lastSavedAt: null,
          remoteUpdatedAt: readStorage(REMOTE_AT_KEY),
          stayOfflineOptOut: hasStayOfflineOptOut(),
          user: null,
          googleEnabled: Boolean(json?.googleEnabled),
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
          user: null,
          googleEnabled: Boolean(json?.googleEnabled),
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
          user: null,
          googleEnabled: false,
        });
        return;
      }

      const remoteTarget: SyncStorageTarget =
        json.storage === 'cloud' ? 'cloud' : 'local-file';
      const currentUser = json.user ?? null;
      const googleEnabled = Boolean(json.googleEnabled);
      apiAvailable = true;

      if (json.newSignup?.method === 'google') {
        trackSignUp('google', json.newSignup.referralCode ?? null);
        clearStoredReferralCode();
      } else if (json.clearReferral) {
        clearStoredReferralCode();
      }

      // Prevent leaking a previous user's IndexedDB cache into a newly signed-in account
      if (remoteTarget === 'cloud' && currentUser) {
        const previousUserId = readStorage(LAST_USER_ID_KEY);
        if (previousUserId && previousUserId !== currentUser.id) {
          await clearAllLocalData();
          if (epoch !== syncEpoch) return;
          setDirty(false);
          removeStorage(REMOTE_AT_KEY);
          removeStorage(DELETED_LOCAL_KEY);
        }
        writeStorage(LAST_USER_ID_KEY, currentUser.id);
      }

      const dirty = isDirty();
      const knownRemoteAt = readStorage(REMOTE_AT_KEY);

      if (json.exists && json.data) {
        if (dirty) {
          const sameRemoteRevision = Boolean(
            json.updated_at && knownRemoteAt && json.updated_at === knownRemoteAt
          );
          if (sameRemoteRevision) {
            hydrated = true;
            emit({
              ...state,
              storage: remoteTarget,
              user: currentUser,
              googleEnabled,
            });
            await putCurrentDataToRemote(remoteTarget, epoch);
          } else {
            pendingRemote = {
              data: json.data,
              updatedAt: json.updated_at ?? null,
              storage: remoteTarget,
              user: currentUser,
              googleEnabled,
            };
            hydrated = true;
            emit({
              status: 'conflict',
              storage: remoteTarget,
              error: null,
              lastSavedAt: state.lastSavedAt,
              remoteUpdatedAt: json.updated_at ?? null,
              stayOfflineOptOut: hasStayOfflineOptOut(),
              user: currentUser,
              googleEnabled,
            });
            return;
          }
        } else {
          const result = await importBackupData(json.data);
          if (epoch !== syncEpoch) return;
          if (json.updated_at) {
            writeStorage(REMOTE_AT_KEY, json.updated_at);
          }
          hydrated = true;
          if (result.subjectsColorMigrated) {
            emit({
              ...state,
              storage: remoteTarget,
              user: currentUser,
              googleEnabled,
            });
            await putCurrentDataToRemote(remoteTarget, epoch);
          } else {
            emit({
              status: 'synced',
              storage: remoteTarget,
              error: null,
              lastSavedAt: Date.now(),
              remoteUpdatedAt: json.updated_at ?? null,
              stayOfflineOptOut: hasStayOfflineOptOut(),
              user: currentUser,
              googleEnabled,
            });
          }
        }
      } else {
        const existingLocal = await exportBackupData();
        if (epoch !== syncEpoch) return;
        const hasLocalData =
          existingLocal.subjects.length > 0 ||
          existingLocal.statuses.length > 0 ||
          existingLocal.slotTypes.length > 0 ||
          existingLocal.sessions.length > 0 ||
          (existingLocal.semesters?.length ?? 0) > 0;

        hydrated = true;
        const hasDeletedOriginLocal = readStorage(DELETED_LOCAL_KEY) === '1';
        if (hasLocalData && hasDeletedOriginLocal) {
          pendingRemote = {
            data: null,
            updatedAt: null,
            storage: remoteTarget,
            user: currentUser,
            googleEnabled,
          };
          emit({
            status: 'conflict',
            storage: remoteTarget,
            error: null,
            lastSavedAt: state.lastSavedAt,
            remoteUpdatedAt: null,
            stayOfflineOptOut: hasStayOfflineOptOut(),
            user: currentUser,
            googleEnabled,
          });
          return;
        }
        if (hasLocalData || dirty) {
          emit({
            ...state,
            storage: remoteTarget,
            user: currentUser,
            googleEnabled,
          });
          await putCurrentDataToRemote(remoteTarget, epoch);
        } else {
          setDirty(false);
          removeStorage(DELETED_LOCAL_KEY);
          emit({
            status: 'synced',
            storage: remoteTarget,
            error: null,
            lastSavedAt: null,
            remoteUpdatedAt: null,
            stayOfflineOptOut: hasStayOfflineOptOut(),
            user: currentUser,
            googleEnabled,
          });
        }
      }

      if (epoch === syncEpoch && pendingAfterHydrate) {
        pendingAfterHydrate = false;
        scheduleFileSync();
      }
    } catch {
      if (epoch !== syncEpoch) return;
      apiAvailable = false;
      hydrated = true;
      emit({
        status: 'offline',
        storage: null,
        error: null,
        lastSavedAt: null,
        remoteUpdatedAt: readStorage(REMOTE_AT_KEY),
        stayOfflineOptOut: hasStayOfflineOptOut(),
        user: null,
        googleEnabled: false,
      });
    }
  })();

  return initPromise;
}
