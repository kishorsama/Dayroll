import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  Upload,
  User,
  X,
} from 'lucide-react';
import {
  loginCloudAccount,
  logoutCloudAccount,
  refreshFromRemote,
  resolveSyncConflict,
  retryFileSync,
  setStayOfflineOptOut,
  signUpCloudAccount,
  type FileSyncState,
} from '../db/fileSync';

interface CloudSyncModalProps {
  open: boolean;
  fileSync: FileSyncState;
  onClose: () => void;
}

type AuthTab = 'login' | 'signup';

export function CloudSyncModal({ open, fileSync, onClose }: CloudSyncModalProps) {
  const [authTab, setAuthTab] = useState<AuthTab>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const usernameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setPassword('');
      setLocalError(null);
      setShowPassword(false);
      return;
    }
    if (fileSync.status === 'locked') {
      requestAnimationFrame(() => usernameInputRef.current?.focus());
    }
  }, [open, fileSync.status]);

  if (!open) return null;

  const displayedError = localError || fileSync.error;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!username.trim()) {
      setLocalError('Please enter a username or email.');
      return;
    }
    if (!password) {
      setLocalError('Please enter your password.');
      return;
    }

    setBusy(true);
    try {
      const ok =
        authTab === 'signup'
          ? await signUpCloudAccount(username, password, displayName)
          : await loginCloudAccount(username, password);
      if (ok) {
        setPassword('');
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

  const handleLogout = async () => {
    setLocalError(null);
    setBusy(true);
    try {
      await logoutCloudAccount(true);
      onClose();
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
    return 'Not synced yet';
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
              <User className="w-5 h-5 text-gcal-blue" />
            ) : fileSync.status === 'conflict' ? (
              <AlertTriangle className="w-5 h-5 text-amber-600" />
            ) : (
              <Cloud className="w-5 h-5 text-gcal-blue" />
            )}
            <h2 id="cloud-sync-title" className="text-[17px] font-medium text-gcal-text">
              {fileSync.status === 'locked'
                ? authTab === 'signup'
                  ? 'Create Cloud Account'
                  : 'Sign in to Sync'
                : fileSync.status === 'conflict'
                  ? 'Sync Conflict Detected'
                  : 'Cloud Account & Sync'}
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
          <div className="space-y-3.5">
            <p className="text-[13px] text-gcal-textMuted leading-relaxed">
              Sign in so your attendance stays backed up and synced across your phone and
              laptop.
            </p>

            {/* Sign in / Create account pill switcher */}
            <div
              role="tablist"
              className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-gcal-shell border border-gcal-borderLight"
            >
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'login'}
                onClick={() => {
                  setAuthTab('login');
                  setLocalError(null);
                }}
                className={`h-9 rounded-xl text-[13px] font-medium transition-colors ${
                  authTab === 'login'
                    ? 'bg-white text-gcal-text shadow-xs'
                    : 'text-gcal-textMuted hover:text-gcal-text'
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={authTab === 'signup'}
                onClick={() => {
                  setAuthTab('signup');
                  setLocalError(null);
                }}
                className={`h-9 rounded-xl text-[13px] font-medium transition-colors ${
                  authTab === 'signup'
                    ? 'bg-white text-gcal-text shadow-xs'
                    : 'text-gcal-textMuted hover:text-gcal-text'
                }`}
              >
                Create account
              </button>
            </div>

            {fileSync.googleEnabled && (
              <>
                <a
                  href="/api/auth/google"
                  className="w-full h-11 px-4 rounded-2xl border border-gcal-border bg-white hover:bg-gcal-shell text-gcal-text text-[13px] font-medium flex items-center justify-center gap-2.5 transition-colors"
                >
                  <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 24c3.3 0 6.08-1.09 8.11-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.23 1.16-3.25 0-6.01-2.19-6.99-5.14H1.01v3.14C3.03 21.15 7.21 24 12 24Z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.01 14.01c-.25-.73-.39-1.51-.39-2.31s.14-1.58.39-2.31V6.25H1.01C.37 7.53 0 8.97 0 10.5c0 1.53.37 2.97 1.01 4.25l4-3.14Z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.29 0 12 0 7.21 0 3.03 2.85 1.01 6.25l4 3.14C5.99 6.94 8.75 4.75 12 4.75Z"
                    />
                  </svg>
                  <span>Continue with Google</span>
                </a>
                <div className="flex items-center gap-3 text-[11px] text-gcal-textSubtle uppercase tracking-wider">
                  <div className="flex-1 h-px bg-gcal-borderLight" />
                  <span>or</span>
                  <div className="flex-1 h-px bg-gcal-borderLight" />
                </div>
              </>
            )}

            <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-3">
              {authTab === 'signup' && (
                <div>
                  <label
                    htmlFor="cloud-sync-display-name"
                    className="block text-[12px] font-medium text-gcal-text mb-1"
                  >
                    Name <span className="text-gcal-textSubtle font-normal">(optional)</span>
                  </label>
                  <input
                    id="cloud-sync-display-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Kishor"
                    autoComplete="name"
                    disabled={busy}
                    className="w-full h-10 px-3.5 rounded-xl border border-gcal-border bg-white text-[14px] text-gcal-text focus:outline-none focus:border-gcal-blue focus:ring-2 focus:ring-gcal-blue/20"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="cloud-sync-username"
                  className="block text-[12px] font-medium text-gcal-text mb-1"
                >
                  Username or email
                </label>
                <input
                  ref={usernameInputRef}
                  id="cloud-sync-username"
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. kishor or name@college.edu"
                  autoComplete="username"
                  disabled={busy}
                  className="w-full h-10 px-3.5 rounded-xl border border-gcal-border bg-white text-[14px] text-gcal-text focus:outline-none focus:border-gcal-blue focus:ring-2 focus:ring-gcal-blue/20"
                />
              </div>

              <div>
                <label
                  htmlFor="cloud-sync-password"
                  className="block text-[12px] font-medium text-gcal-text mb-1"
                >
                  Password
                </label>
                <div className="relative">
                  <input
                    id="cloud-sync-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={authTab === 'signup' ? 'At least 6 characters' : 'Enter password'}
                    autoComplete={authTab === 'signup' ? 'new-password' : 'current-password'}
                    disabled={busy}
                    className="w-full h-10 pl-3.5 pr-10 rounded-xl border border-gcal-border bg-white text-[14px] text-gcal-text focus:outline-none focus:border-gcal-blue focus:ring-2 focus:ring-gcal-blue/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
                  >
                    {showPassword ? (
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
                      <span>
                        {authTab === 'signup' ? 'Creating account…' : 'Signing in…'}
                      </span>
                    </>
                  ) : (
                    <>
                      <LogIn className="w-4 h-4" />
                      <span>
                        {authTab === 'signup' ? 'Create account & sync' : 'Sign in & sync'}
                      </span>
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
          </div>
        )}

        {fileSync.status === 'conflict' && (
          <div className="space-y-3.5">
            <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-[13px] text-amber-950 leading-relaxed">
              This browser has unsynced local changes, and your cloud copy was updated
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
            {fileSync.user && (
              <div className="px-3.5 py-2.5 rounded-2xl bg-gcal-blueTint/35 border border-gcal-blue/15 flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-full bg-gcal-blue text-white flex items-center justify-center text-[13px] font-semibold shrink-0">
                  {fileSync.user.displayName.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-gcal-text truncate">
                    {fileSync.user.displayName}
                  </div>
                  <div className="text-[11px] text-gcal-textMuted truncate">
                    {fileSync.user.email ?? `@${fileSync.user.username}`}
                  </div>
                </div>
              </div>
            )}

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
                      ? 'Saving to cloud…'
                      : 'Synced to cloud'}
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

              {fileSync.storage === 'cloud' && fileSync.user && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLogout()}
                  className="w-full h-10 px-4 rounded-2xl border border-gcal-border bg-white hover:bg-gcal-shell text-gcal-textMuted text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Sign out &amp; clear browser data</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
