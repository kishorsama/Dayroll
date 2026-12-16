import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import {
  lockCloudSync,
  refreshFromRemote,
  resolveSyncConflict,
  retryFileSync,
  setStayOfflineOptOut,
  unlockCloudSync,
  type FileSyncState,
} from '../db/fileSync';

interface CloudSyncModalProps {
  open: boolean;
  fileSync: FileSyncState;
  onClose: () => void;
}

export function CloudSyncModal({ open, fileSync, onClose }: CloudSyncModalProps) {
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setPasscode('');
      setLocalError(null);
      setShowPasscode(false);
      return;
    }
    if (fileSync.status === 'locked') {
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open, fileSync.status]);

  if (!open) return null;

  const displayedError = localError || fileSync.error;

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setBusy(true);
    try {
      const ok = await unlockCloudSync(passcode);
      if (ok) {
        setPasscode('');
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleStayOffline = () => {
    setStayOfflineOptOut(true);
    onClose();
  };

  const handleResolveConflict = async (choice: 'keep-local' | 'use-remote') => {
    setLocalError(null);
    setBusy(true);
    try {
      await resolveSyncConflict(choice);
      onClose();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Failed to resolve sync conflict.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleManualRefresh = async () => {
    setLocalError(null);
    setBusy(true);
    try {
      if (fileSync.status === 'error') {
        await retryFileSync();
      } else {
        await refreshFromRemote();
      }
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setBusy(false);
    }
  };

  const formatTimestamp = (ts: number | null, iso: string | null) => {
    if (ts) return new Date(ts).toLocaleString();
    if (iso) {
      const d = new Date(iso);
      if (!Number.isNaN(d.getTime())) return d.toLocaleString();
    }
    return 'Just now';
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-[28px] bg-white shadow-gcal-popover ring-1 ring-black/[0.04] p-5"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-sync-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            {fileSync.status === 'locked' ? (
              <Lock className="w-5 h-5 text-gcal-blue" />
            ) : fileSync.status === 'conflict' ? (
              <AlertTriangle className="w-5 h-5 text-amber-600" />
            ) : (
              <Cloud className="w-5 h-5 text-gcal-blue" />
            )}
            <h2 id="cloud-sync-title" className="text-[17px] font-medium text-gcal-text">
              {fileSync.status === 'locked'
                ? 'Unlock Cloud Sync'
                : fileSync.status === 'conflict'
                  ? 'Sync Conflict Detected'
                  : 'Cloud Sync'}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {fileSync.status === 'locked' && (
          <form onSubmit={(e) => void handleUnlock(e)} className="space-y-3.5">
            <p className="text-[13px] text-gcal-textMuted leading-relaxed">
              Enter your personal sync passcode to load and save your attendance across
              devices. This browser remembers it once unlocked.
            </p>

            <div>
              <label
                htmlFor="cloud-sync-passcode"
                className="block text-[12px] font-medium text-gcal-text mb-1.5"
              >
                Sync Passcode
              </label>
              <div className="relative">
                <input
                  ref={inputRef}
                  id="cloud-sync-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter your SYNC_PASSCODE"
                  autoComplete="current-password"
                  disabled={busy}
                  className="w-full h-11 pl-3.5 pr-10 rounded-xl border border-gcal-border bg-white text-[14px] text-gcal-text focus:outline-none focus:border-gcal-blue focus:ring-2 focus:ring-gcal-blue/20"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((v) => !v)}
                  aria-label={showPasscode ? 'Hide passcode' : 'Show passcode'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
                >
                  {showPasscode ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {displayedError && (
              <p className="text-[12px] font-medium text-red-600">{displayedError}</p>
            )}

            <div className="flex flex-col gap-2 pt-1">
              <button
                type="submit"
                disabled={busy}
                className="w-full h-11 px-4 rounded-2xl bg-gcal-blue hover:bg-gcal-blueBright disabled:opacity-60 text-white text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
              >
                {busy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Unlocking…</span>
                  </>
                ) : (
                  <>
                    <Cloud className="w-4 h-4" />
                    <span>Unlock &amp; Sync</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleStayOffline}
                disabled={busy}
                className="w-full h-10 px-4 rounded-2xl border border-gcal-border bg-white hover:bg-gcal-shell text-gcal-textMuted text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <CloudOff className="w-4 h-4" />
                <span>Use offline on this device</span>
              </button>
            </div>
          </form>
        )}

        {fileSync.status === 'conflict' && (
          <div className="space-y-3.5">
            <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-[13px] text-amber-950 leading-relaxed">
              This browser has unsynced local changes, and the cloud copy was updated
              elsewhere
              {fileSync.remoteUpdatedAt
                ? ` (${formatTimestamp(null, fileSync.remoteUpdatedAt)})`
                : ''}
              . Choose which version to keep:
            </div>

            {displayedError && (
              <p className="text-[12px] font-medium text-red-600">{displayedError}</p>
            )}

            <div className="space-y-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResolveConflict('keep-local')}
                className="w-full h-11 px-4 rounded-2xl bg-gcal-blue hover:bg-gcal-blueBright disabled:opacity-60 text-white text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>Keep this device &amp; upload to cloud</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResolveConflict('use-remote')}
                className="w-full h-11 px-4 rounded-2xl border border-gcal-border bg-white hover:bg-gcal-shell disabled:opacity-60 text-gcal-text text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Use cloud copy (discard offline edits)</span>
              </button>
            </div>
          </div>
        )}

        {fileSync.status !== 'locked' && fileSync.status !== 'conflict' && (
          <div className="space-y-3.5">
            <div className="px-3.5 py-3 rounded-2xl bg-gcal-shell border border-gcal-borderLight flex items-start gap-2.5 text-[13px]">
              {fileSync.status === 'error' ? (
                <AlertTriangle className="w-4 h-4 mt-0.5 text-red-600 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 mt-0.5 text-[#0b8043] shrink-0" />
              )}
              <div className="min-w-0">
                <div className="font-medium text-gcal-text">
                  {fileSync.status === 'error'
                    ? 'Sync error'
                    : fileSync.status === 'saving'
                      ? 'Saving to Cloudflare D1…'
                      : 'Synced with Cloudflare D1'}
                </div>
                <p className="text-[12px] text-gcal-textMuted mt-0.5">
                  {fileSync.status === 'error'
                    ? displayedError
                    : `Last synced: ${formatTimestamp(
                        fileSync.lastSavedAt,
                        fileSync.remoteUpdatedAt
                      )}`}
                </p>
              </div>
            </div>

            {displayedError && fileSync.status !== 'error' && (
              <p className="text-[12px] font-medium text-red-600">{displayedError}</p>
            )}

            <div className="space-y-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleManualRefresh()}
                className="w-full h-11 px-4 rounded-2xl bg-gcal-blue hover:bg-gcal-blueBright disabled:opacity-60 text-white text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
              >
                {busy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                <span>{fileSync.status === 'error' ? 'Retry sync' : 'Sync now'}</span>
              </button>

              {fileSync.storage === 'cloud' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    lockCloudSync();
                    onClose();
                  }}
                  className="w-full h-10 px-4 rounded-2xl border border-gcal-border bg-white hover:bg-gcal-shell text-gcal-textMuted text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  <Lock className="w-4 h-4" />
                  <span>Lock this browser (forget passcode)</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

