import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  Copy,
  Download,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Upload,
  User,
  X,
} from 'lucide-react';
import {
  getRecoveryCodeCount,
  loginCloudAccount,
  logoutCloudAccount,
  refreshFromRemote,
  regenerateRecoveryCodes,
  resetCloudPassword,
  resolveSyncConflict,
  retryFileSync,
  setStayOfflineOptOut,
  signUpCloudAccount,
  type FileSyncState,
} from '../db/fileSync';
import { UserAvatar } from './UserAvatar';

interface CloudSyncModalProps {
  open: boolean;
  fileSync: FileSyncState;
  onClose: () => void;
}

type AuthMode = 'login' | 'signup' | 'reset';

export function CloudSyncModal({ open, fileSync, onClose }: CloudSyncModalProps) {
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [recoveryCodeInput, setRecoveryCodeInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [freshRecoveryCodes, setFreshRecoveryCodes] = useState<{
    codes: string[];
    closeAfterConfirm: boolean;
  } | null>(null);
  const [copiedCodes, setCopiedCodes] = useState(false);
  const [remainingCodesCount, setRemainingCodesCount] = useState<number | null>(null);
  const [regenPromptOpen, setRegenPromptOpen] = useState(false);
  const [regenPassword, setRegenPassword] = useState('');
  const usernameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !freshRecoveryCodes) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, freshRecoveryCodes]);

  useEffect(() => {
    if (!open) {
      setPassword('');
      setRecoveryCodeInput('');
      setLocalError(null);
      setShowPassword(false);
      setFreshRecoveryCodes(null);
      setCopiedCodes(false);
      setRemainingCodesCount(null);
      setRegenPromptOpen(false);
      setRegenPassword('');
      setAuthMode('login');
      return;
    }
    if (fileSync.status === 'locked') {
      requestAnimationFrame(() => usernameInputRef.current?.focus());
    } else if (fileSync.storage === 'cloud' && fileSync.user?.hasPassword) {
      void getRecoveryCodeCount().then((count) => setRemainingCodesCount(count));
    }
  }, [open, fileSync.status, fileSync.storage, fileSync.user?.hasPassword]);

  if (!open) return null;

  const displayedError = localError || fileSync.error;

  const handleBackdropClose = () => {
    // Require explicit acknowledgment when showing one-time recovery codes
    if (freshRecoveryCodes) return;
    onClose();
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);

    if (!username.trim()) {
      setLocalError('Please enter a username or email.');
      return;
    }

    if (authMode === 'reset') {
      if (!recoveryCodeInput.trim()) {
        setLocalError('Please enter one of your 10 recovery codes.');
        return;
      }
      if (password.length < 8 || !password.trim()) {
        setLocalError('New password must be at least 8 characters and not blank.');
        return;
      }
      setBusy(true);
      try {
        const res = await resetCloudPassword(username, recoveryCodeInput, password);
        if (res.ok) {
          setPassword('');
          setRecoveryCodeInput('');
          setAuthMode('login');
          if (typeof res.remainingRecoveryCodes === 'number') {
            setRemainingCodesCount(res.remainingRecoveryCodes);
          }
          onClose();
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    if (!password) {
      setLocalError('Please enter your password.');
      return;
    }
    if (authMode === 'signup' && (password.length < 8 || !password.trim())) {
      setLocalError('Password must be at least 8 characters and not blank.');
      return;
    }

    setBusy(true);
    try {
      if (authMode === 'signup') {
        const res = await signUpCloudAccount(username, password, displayName);
        if (res.ok) {
          setPassword('');
          if (res.recoveryCodes && res.recoveryCodes.length > 0) {
            setRemainingCodesCount(res.recoveryCodes.length);
            setFreshRecoveryCodes({
              codes: res.recoveryCodes,
              closeAfterConfirm: true,
            });
          } else {
            onClose();
          }
        }
      } else {
        const ok = await loginCloudAccount(username, password);
        if (ok) {
          setPassword('');
          onClose();
        }
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCopyCodes = async () => {
    if (!freshRecoveryCodes) return;
    const text = freshRecoveryCodes.codes.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCodes(true);
      setTimeout(() => setCopiedCodes(false), 2000);
    } catch {
      setLocalError('Could not copy automatically. Please use Download .txt instead.');
    }
  };

  const handleDownloadCodes = () => {
    if (!freshRecoveryCodes) return;
    const accountLabel = fileSync.user?.username || username.trim() || 'account';
    const content = [
      'Dayroll — Recovery Codes',
      `Account: ${accountLabel}`,
      `Generated: ${new Date().toISOString()}`,
      '',
      'Each code can be used ONCE to reset your password if you forget it.',
      'Keep these somewhere safe:',
      '',
      ...freshRecoveryCodes.codes.map((c, idx) => `${String(idx + 1).padStart(2, ' ')}. ${c}`),
      '',
    ].join('\n');

    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `attendance-recovery-codes-${accountLabel}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleConfirmSavedCodes = () => {
    const shouldClose = freshRecoveryCodes?.closeAfterConfirm ?? false;
    setFreshRecoveryCodes(null);
    setCopiedCodes(false);
    if (shouldClose && fileSync.status !== 'conflict') {
      onClose();
    }
  };

  const handleRegenerateCodes = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setLocalError(null);
    if (!regenPassword) {
      setLocalError('Enter your current password to regenerate recovery codes.');
      return;
    }
    setBusy(true);
    try {
      const codes = await regenerateRecoveryCodes(regenPassword);
      setRemainingCodesCount(codes.length);
      setRegenPromptOpen(false);
      setRegenPassword('');
      setFreshRecoveryCodes({
        codes,
        closeAfterConfirm: false,
      });
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Failed to regenerate recovery codes.'
      );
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
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 dark:bg-black/60"
      onClick={handleBackdropClose}
    >
      <div
        className="w-full max-w-md rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 p-5 max-h-[92vh] overflow-y-auto gcal-scroll"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-sync-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            {freshRecoveryCodes ? (
              <ShieldCheck className="w-5 h-5 text-gcal-green" />
            ) : fileSync.status === 'locked' ? (
              authMode === 'reset' ? (
                <KeyRound className="w-5 h-5 text-gcal-blue" />
              ) : (
                <User className="w-5 h-5 text-gcal-blue" />
              )
            ) : fileSync.status === 'conflict' ? (
              <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" />
            ) : (
              <Cloud className="w-5 h-5 text-gcal-blue" />
            )}
            <h2 id="cloud-sync-title" className="text-[17px] font-medium text-gcal-text">
              {freshRecoveryCodes
                ? 'Save Your 10 Recovery Codes'
                : fileSync.status === 'locked'
                  ? authMode === 'signup'
                    ? 'Create Cloud Account'
                    : authMode === 'reset'
                      ? 'Reset Password'
                      : 'Sign in to Sync'
                  : fileSync.status === 'conflict'
                    ? 'Sync Conflict Detected'
                    : 'Cloud Account & Sync'}
            </h2>
          </div>

          {!freshRecoveryCodes && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {freshRecoveryCodes ? (
          <div className="space-y-3.5">
            <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-700/60 text-[12px] text-amber-950 dark:text-amber-100 leading-relaxed">
              Save these <strong>10 single-use codes</strong> somewhere safe. If you
              forget your password, each code lets you reset it once.{' '}
              <strong>They will not be shown again.</strong>
            </div>

            <div className="grid grid-cols-2 gap-2 p-3 rounded-2xl bg-gcal-shell border border-gcal-borderLight font-mono text-[13px] text-gcal-text">
              {freshRecoveryCodes.codes.map((code, idx) => (
                <div
                  key={code}
                  className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-gcal-surface border border-gcal-borderLight"
                >
                  <span className="text-[11px] text-gcal-textSubtle w-4 text-right">
                    {idx + 1}.
                  </span>
                  <span className="tracking-wide font-medium">{code}</span>
                </div>
              ))}
            </div>

            {displayedError && (
              <p className="text-[12px] font-medium text-red-600 dark:text-red-400">
                {displayedError}
              </p>
            )}

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => void handleCopyCodes()}
                className="h-10 px-3 rounded-2xl border border-gcal-border bg-gcal-surface hover:bg-gcal-shell text-gcal-text text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors"
              >
                {copiedCodes ? (
                  <>
                    <Check className="w-4 h-4 text-gcal-green" />
                    <span>Copied!</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>Copy all 10</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleDownloadCodes}
                className="h-10 px-3 rounded-2xl border border-gcal-border bg-gcal-surface hover:bg-gcal-shell text-gcal-text text-[13px] font-medium flex items-center justify-center gap-1.5 transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>Download .txt</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleConfirmSavedCodes}
              className="w-full h-11 px-4 rounded-2xl bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
            >
              <Check className="w-4 h-4" />
              <span>I saved them — Continue</span>
            </button>
          </div>
        ) : fileSync.status === 'locked' ? (
          <div className="space-y-3.5">
            {authMode === 'reset' ? (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setLocalError(null);
                    setPassword('');
                  }}
                  className="inline-flex items-center gap-1.5 text-[12px] font-medium text-gcal-blue hover:underline"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back to Sign in</span>
                </button>
                <p className="text-[13px] text-gcal-textMuted leading-relaxed">
                  Enter one of the 10 recovery codes you saved when creating your account
                  to set a new password.
                </p>
              </>
            ) : (
              <>
                <p className="text-[13px] text-gcal-textMuted leading-relaxed">
                  Sign in so your attendance stays backed up and synced across your phone
                  and laptop.
                </p>

                <div
                  role="tablist"
                  className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-gcal-shell border border-gcal-borderLight"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMode === 'login'}
                    onClick={() => {
                      setAuthMode('login');
                      setLocalError(null);
                    }}
                    className={`h-9 rounded-xl text-[13px] font-medium transition-colors ${
                      authMode === 'login'
                        ? 'bg-gcal-surface text-gcal-text shadow-xs'
                        : 'text-gcal-textMuted hover:text-gcal-text'
                    }`}
                  >
                    Sign in
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMode === 'signup'}
                    onClick={() => {
                      setAuthMode('signup');
                      setLocalError(null);
                    }}
                    className={`h-9 rounded-xl text-[13px] font-medium transition-colors ${
                      authMode === 'signup'
                        ? 'bg-gcal-surface text-gcal-text shadow-xs'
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
                      className="w-full h-11 px-4 rounded-2xl border border-gcal-border bg-gcal-surface hover:bg-gcal-shell text-gcal-text text-[13px] font-medium flex items-center justify-center gap-2.5 transition-colors"
                    >
                      <svg
                        className="w-4 h-4 shrink-0"
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                      >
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
              </>
            )}

            <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-3">
              {authMode === 'signup' && (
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
                    className="w-full h-10 px-3.5 rounded-xl border border-gcal-border bg-gcal-surface text-[14px] text-gcal-text focus:outline-none focus:border-gcal-blue focus:ring-2 focus:ring-gcal-blue/20"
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
                  className="w-full h-10 px-3.5 rounded-xl border border-gcal-border bg-gcal-surface text-[14px] text-gcal-text focus:outline-none focus:border-gcal-blue focus:ring-2 focus:ring-gcal-blue/20"
                />
              </div>

              {authMode === 'reset' && (
                <div>
                  <label
                    htmlFor="cloud-sync-recovery-code"
                    className="block text-[12px] font-medium text-gcal-text mb-1"
                  >
                    Recovery code
                  </label>
                  <input
                    id="cloud-sync-recovery-code"
                    type="text"
                    value={recoveryCodeInput}
                    onChange={(e) => setRecoveryCodeInput(e.target.value)}
                    placeholder="e.g. K7P9M-3X4WQ"
                    autoComplete="one-time-code"
                    disabled={busy}
                    className="w-full h-10 px-3.5 rounded-xl border border-gcal-border bg-gcal-surface font-mono text-[14px] uppercase text-gcal-text focus:outline-none focus:border-gcal-blue focus:ring-2 focus:ring-gcal-blue/20"
                  />
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="cloud-sync-password"
                    className="block text-[12px] font-medium text-gcal-text"
                  >
                    {authMode === 'reset' ? 'New password' : 'Password'}
                  </label>
                  {authMode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setAuthMode('reset');
                        setLocalError(null);
                        setPassword('');
                      }}
                      className="text-[12px] font-medium text-gcal-blue hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="cloud-sync-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={
                      authMode === 'login' ? 'Enter password' : 'At least 8 characters'
                    }
                    autoComplete={
                      authMode === 'login' ? 'current-password' : 'new-password'
                    }
                    disabled={busy}
                    className="w-full h-10 pl-3.5 pr-10 rounded-xl border border-gcal-border bg-gcal-surface text-[14px] text-gcal-text focus:outline-none focus:border-gcal-blue focus:ring-2 focus:ring-gcal-blue/20"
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
                <p className="text-[12px] font-medium text-red-600 dark:text-red-400">
                  {displayedError}
                </p>
              )}

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full h-11 px-4 rounded-2xl bg-gcal-blue hover:bg-gcal-blueBright disabled:opacity-60 text-gcal-onBlue text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  {busy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {authMode === 'signup'
                          ? 'Creating account…'
                          : authMode === 'reset'
                            ? 'Resetting password…'
                            : 'Signing in…'}
                      </span>
                    </>
                  ) : (
                    <>
                      {authMode === 'reset' ? (
                        <KeyRound className="w-4 h-4" />
                      ) : (
                        <LogIn className="w-4 h-4" />
                      )}
                      <span>
                        {authMode === 'signup'
                          ? 'Create account & sync'
                          : authMode === 'reset'
                            ? 'Reset password & sign in'
                            : 'Sign in & sync'}
                      </span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleStayOffline}
                  disabled={busy}
                  className="w-full h-10 px-4 rounded-2xl border border-gcal-border bg-gcal-surface hover:bg-gcal-shell text-gcal-textMuted text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  <CloudOff className="w-4 h-4" />
                  <span>Use offline on this device</span>
                </button>
              </div>
            </form>
          </div>
        ) : fileSync.status === 'conflict' ? (
          <div className="space-y-3.5">
            <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-700/60 text-[13px] text-amber-950 dark:text-amber-100 leading-relaxed">
              This browser has unsynced local changes, and your cloud copy was updated
              elsewhere
              {fileSync.remoteUpdatedAt
                ? ` (${formatTimestamp(null, fileSync.remoteUpdatedAt)})`
                : ''}
              . Choose which version to keep:
            </div>

            {displayedError && (
              <p className="text-[12px] font-medium text-red-600 dark:text-red-400">
                {displayedError}
              </p>
            )}

            <div className="space-y-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResolveConflict('keep-local')}
                className="w-full h-11 px-4 rounded-2xl bg-gcal-blue hover:bg-gcal-blueBright disabled:opacity-60 text-gcal-onBlue text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>Keep this device &amp; upload to cloud</span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => void handleResolveConflict('use-remote')}
                className="w-full h-11 px-4 rounded-2xl border border-gcal-border bg-gcal-surface hover:bg-gcal-shell disabled:opacity-60 text-gcal-text text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Use cloud copy (discard offline edits)</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            {fileSync.user && (
              <div className="px-3.5 py-2.5 rounded-2xl bg-gcal-blueTint/35 border border-gcal-blue/15 flex items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 min-w-0">
                  <UserAvatar user={fileSync.user} size="md" />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-gcal-text truncate">
                      {fileSync.user.displayName}
                    </div>
                    <div className="text-[11px] text-gcal-textMuted truncate">
                      {fileSync.user.email ?? `@${fileSync.user.username}`}
                    </div>
                  </div>
                </div>
                {fileSync.googleEnabled &&
                  !fileSync.user.avatarUrl &&
                  !fileSync.user.hasPassword && (
                    <a
                      href="/api/auth/google"
                      className="h-7 px-2.5 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[11px] font-medium text-gcal-blue inline-flex items-center gap-1 shrink-0 transition-colors"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Sync photo</span>
                    </a>
                  )}
              </div>
            )}

            <div className="px-3.5 py-3 rounded-2xl bg-gcal-shell border border-gcal-borderLight flex items-start gap-2.5 text-[13px]">
              {fileSync.status === 'error' ? (
                <AlertTriangle className="w-4 h-4 mt-0.5 text-red-600 dark:text-red-400 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 mt-0.5 text-gcal-green shrink-0" />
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

            {fileSync.storage === 'cloud' && fileSync.user?.hasPassword && (
              <div className="px-3.5 py-2.5 rounded-2xl bg-gcal-surface border border-gcal-borderLight space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-[12px] font-medium text-gcal-text flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-gcal-blue shrink-0" />
                      <span>Password recovery codes</span>
                    </div>
                    <p className="text-[11px] text-gcal-textMuted mt-0.5">
                      {remainingCodesCount === null
                        ? 'Checking remaining codes…'
                        : `${remainingCodesCount} of 10 unused`}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setLocalError(null);
                      setRegenPassword('');
                      setRegenPromptOpen((v) => !v);
                    }}
                    className="h-8 px-3 rounded-xl border border-gcal-border bg-gcal-shell hover:bg-gcal-hover text-[12px] font-medium text-gcal-text shrink-0 transition-colors"
                  >
                    {regenPromptOpen
                      ? 'Cancel'
                      : remainingCodesCount === 0
                        ? 'Generate 10'
                        : 'Regenerate'}
                  </button>
                </div>

                {regenPromptOpen && (
                  <form
                    onSubmit={(e) => void handleRegenerateCodes(e)}
                    className="flex items-center gap-2 pt-2 border-t border-gcal-borderLight"
                  >
                    <input
                      type="password"
                      autoFocus
                      value={regenPassword}
                      onChange={(e) => setRegenPassword(e.target.value)}
                      placeholder="Confirm current password"
                      autoComplete="current-password"
                      disabled={busy}
                      className="flex-1 min-w-0 h-8 px-2.5 rounded-lg border border-gcal-border bg-gcal-shell text-[12px] text-gcal-text focus:outline-none focus:border-gcal-blue"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="h-8 px-3 rounded-lg bg-gcal-blue hover:bg-gcal-blueBright disabled:opacity-60 text-gcal-onBlue text-[12px] font-medium shrink-0 transition-colors"
                    >
                      Confirm
                    </button>
                  </form>
                )}
              </div>
            )}

            {displayedError && fileSync.status !== 'error' && (
              <p className="text-[12px] font-medium text-red-600 dark:text-red-400">
                {displayedError}
              </p>
            )}

            <div className="space-y-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleManualRefresh()}
                className="w-full h-11 px-4 rounded-2xl bg-gcal-blue hover:bg-gcal-blueBright disabled:opacity-60 text-gcal-onBlue text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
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
                  className="w-full h-10 px-4 rounded-2xl border border-gcal-border bg-gcal-surface hover:bg-gcal-shell text-gcal-textMuted text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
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
