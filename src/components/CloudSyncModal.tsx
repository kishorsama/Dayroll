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
  Trash2,
  Upload,
  User,
  X,
} from 'lucide-react';
import {
  deleteCloudAccount,
  getRecoveryCodeCount,
  loginCloudAccount,
  logoutAllDevices,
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
import { handleInternalLinkClick } from '../utils/appRoute';
import { appendReferralToGoogleAuthUrl } from '../utils/referral';
import { UserAvatar } from './UserAvatar';

const POST_AUTH_INTENT_KEY = 'dayroll_post_auth_intent';

interface CloudSyncModalProps {
  open: boolean;
  fileSync: FileSyncState;
  initialIntent?: 'default' | 'delete';
  initialAuthMode?: AuthMode;
  postAuthInviteCode?: string | null;
  postAuthShareCode?: string | null;
  onDismissLockedChange?: (locked: boolean) => void;
  onClose: () => void;
}

export type AuthMode = 'login' | 'signup' | 'reset';

export interface SignupConfirmationPreview {
  displayName: string;
  usernameLabel: string;
  usesUsernameFallback: boolean;
}

export type SignupSubmitStepResult =
  | { action: 'error'; error: string }
  | { action: 'confirm'; preview: SignupConfirmationPreview }
  | { action: 'submit' };

/** Normalizes a username or email using the same rules as the auth API. */
export function normalizeSignupIdentifier(raw: string): {
  identifier: string;
  isEmail: boolean;
} | null {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;

  if (cleaned.includes('@')) {
    if (cleaned.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleaned)) {
      return { identifier: cleaned, isEmail: true };
    }
    return null;
  }

  if (/^[a-z0-9_.-]{3,32}$/.test(cleaned)) {
    return { identifier: cleaned, isEmail: false };
  }
  return null;
}

/** Computes the permanent account name and username preview shown before confirming signup. */
export function getSignupConfirmationPreview(
  rawUsername: string,
  rawDisplayName: string
): SignupConfirmationPreview | null {
  const normalized = normalizeSignupIdentifier(rawUsername);
  if (!normalized) return null;
  const trimmedDisplay = rawDisplayName.trim().slice(0, 60);
  const fallbackName = normalized.isEmail
    ? normalized.identifier.split('@')[0]
    : normalized.identifier;
  return {
    displayName: trimmedDisplay || fallbackName,
    usernameLabel: normalized.isEmail
      ? normalized.identifier
      : `@${normalized.identifier}`,
    usesUsernameFallback: !trimmedDisplay,
  };
}

/** Validates signup inputs and enforces a two-step confirmation before submission. */
export function evaluateSignupSubmitStep(params: {
  username: string;
  displayName: string;
  password: string;
  confirmPending: boolean;
}): SignupSubmitStepResult {
  if (!params.username.trim()) {
    return { action: 'error', error: 'Please enter a username.' };
  }
  const preview = getSignupConfirmationPreview(params.username, params.displayName);
  if (!preview) {
    return {
      action: 'error',
      error:
        'Enter a valid email or username (3-32 characters: letters, numbers, ., _, -).',
    };
  }
  if (!params.password) {
    return { action: 'error', error: 'Please enter your password.' };
  }
  if (params.password.length < 8 || !params.password.trim()) {
    return {
      action: 'error',
      error: 'Password must be at least 8 characters and not blank.',
    };
  }
  if (params.password.length > 128) {
    return {
      action: 'error',
      error: 'Password must be between 8 and 128 characters and not blank.',
    };
  }
  if (!params.confirmPending) {
    return { action: 'confirm', preview };
  }
  return { action: 'submit' };
}

export function SignupConfirmationCard({
  preview,
  containerRef,
}: {
  preview: SignupConfirmationPreview;
  containerRef?: React.Ref<HTMLDivElement>;
}) {
  return (
    <div
      ref={containerRef}
      role="region"
      aria-label="Confirm permanent account details"
      className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-700/60 space-y-2"
    >
      <div className="flex items-start gap-2 text-[12px] text-amber-950 dark:text-amber-100 leading-relaxed">
        <AlertTriangle className="w-4 h-4 mt-0.5 text-amber-600 dark:text-amber-400 shrink-0" />
        <div>
          <div className="font-semibold">Confirm account name &amp; username</div>
          <p className="mt-0.5">
            Account name and username cannot be changed once created. Tap again to
            confirm.
          </p>
        </div>
      </div>

      <div className="px-2.5 py-2 rounded-xl bg-white/75 dark:bg-black/25 border border-amber-200/80 dark:border-amber-800/50 text-[12px] text-gcal-text space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-gcal-textMuted shrink-0">Account name</span>
          <span className="font-medium truncate">
            {preview.displayName}
            {preview.usesUsernameFallback && (
              <span className="text-gcal-textSubtle font-normal">
                {' '}
                (from username)
              </span>
            )}
          </span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-gcal-textMuted shrink-0">Username</span>
          <span className="font-mono font-medium truncate">
            {preview.usernameLabel}
          </span>
        </div>
      </div>
    </div>
  );
}

export function CloudSyncModal({
  open,
  fileSync,
  initialIntent = 'default',
  initialAuthMode = 'login',
  postAuthInviteCode = null,
  postAuthShareCode = null,
  onDismissLockedChange,
  onClose,
}: CloudSyncModalProps) {
  const [authMode, setAuthMode] = useState<AuthMode>(initialAuthMode);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [signupConfirmPending, setSignupConfirmPending] = useState(false);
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
  const [deletePanelOpen, setDeletePanelOpen] = useState(false);
  const [logoutAllPanelOpen, setLogoutAllPanelOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteConfirmation, setDeleteConfirmation] = useState('');
  const [deleteClearLocal, setDeleteClearLocal] = useState(false);
  const [deletedResult, setDeletedResult] = useState<{ clearedLocal: boolean } | null>(null);
  const usernameInputRef = useRef<HTMLInputElement>(null);
  const signupConfirmRef = useRef<HTMLDivElement>(null);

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
    onDismissLockedChange?.(Boolean(open && freshRecoveryCodes));
    return () => onDismissLockedChange?.(false);
  }, [open, freshRecoveryCodes, onDismissLockedChange]);

  useEffect(() => {
    if (open) {
      setAuthMode(initialAuthMode);
      setSignupConfirmPending(false);
    }
  }, [open, initialAuthMode]);

  useEffect(() => {
    if (!open) {
      setUsername('');
      setDisplayName('');
      setPassword('');
      setSignupConfirmPending(false);
      setRecoveryCodeInput('');
      setLocalError(null);
      setShowPassword(false);
      setFreshRecoveryCodes(null);
      setCopiedCodes(false);
      setRemainingCodesCount(null);
      setRegenPromptOpen(false);
      setRegenPassword('');
      setDeletePanelOpen(false);
      setLogoutAllPanelOpen(false);
      setDeletePassword('');
      setDeleteConfirmation('');
      setDeleteClearLocal(false);
      setDeletedResult(null);
      setAuthMode(initialAuthMode);
      return;
    }
    if (fileSync.status === 'locked') {
      requestAnimationFrame(() => usernameInputRef.current?.focus());
    } else if (fileSync.storage === 'cloud' && fileSync.user) {
      if (initialIntent === 'delete') {
        setDeletePanelOpen(true);
      }
      if (fileSync.user.hasPassword) {
        void getRecoveryCodeCount().then((count) => setRemainingCodesCount(count));
      }
    }
  }, [
    open,
    initialIntent,
    initialAuthMode,
    fileSync.status,
    fileSync.storage,
    fileSync.user,
  ]);

  if (!open) return null;

  const displayedError = localError || fileSync.error;

  const clearPostAuthIntent = () => {
    try {
      sessionStorage.removeItem(POST_AUTH_INTENT_KEY);
    } catch {
      // ignore storage errors
    }
  };

  const handleCloseModal = () => {
    clearPostAuthIntent();
    onClose();
  };

  const handleBackdropClose = () => {
    // Require explicit acknowledgment when showing one-time recovery codes
    if (freshRecoveryCodes) return;
    handleCloseModal();
  };

  const signupPreview =
    authMode === 'signup' && signupConfirmPending
      ? getSignupConfirmationPreview(username, displayName)
      : null;

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setLocalError(null);

    if (authMode === 'signup') {
      const step = evaluateSignupSubmitStep({
        username,
        displayName,
        password,
        confirmPending: signupConfirmPending,
      });
      if (step.action === 'error') {
        setSignupConfirmPending(false);
        setLocalError(step.error);
        return;
      }
      if (step.action === 'confirm') {
        setSignupConfirmPending(true);
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => {
            signupConfirmRef.current?.scrollIntoView?.({
              behavior: 'smooth',
              block: 'nearest',
            });
          });
        }
        return;
      }
    } else {
      if (!username.trim()) {
        setLocalError('Please enter a username.');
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
    }

    setBusy(true);
    try {
      if (authMode === 'signup') {
        const res = await signUpCloudAccount(username, password, displayName);
        setSignupConfirmPending(false);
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
          if (initialIntent === 'delete') {
            clearPostAuthIntent();
            setDeletePanelOpen(true);
          } else {
            onClose();
          }
        }
      }
    } finally {
      if (authMode === 'signup') {
        setSignupConfirmPending(false);
      }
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
    clearPostAuthIntent();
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
      clearPostAuthIntent();
      await logoutCloudAccount(true);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleLogoutAll = async () => {
    setLocalError(null);
    setBusy(true);
    try {
      await logoutAllDevices(true);
      clearPostAuthIntent();
      setLogoutAllPanelOpen(false);
      onClose();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Failed to sign out of all devices.'
      );
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const hasPassword = Boolean(fileSync.user?.hasPassword);
    if (hasPassword && !deletePassword) {
      setLocalError('Enter your current password to delete your account.');
      return;
    }
    if (!hasPassword && deleteConfirmation.trim() !== 'DELETE') {
      setLocalError('Type DELETE to confirm account deletion.');
      return;
    }

    setBusy(true);
    try {
      await deleteCloudAccount({
        password: hasPassword ? deletePassword : undefined,
        confirmation: hasPassword ? undefined : deleteConfirmation.trim(),
        clearLocal: deleteClearLocal,
      });
      clearPostAuthIntent();
      setDeletePassword('');
      setDeleteConfirmation('');
      setDeletePanelOpen(false);
      setLogoutAllPanelOpen(false);
      setDeletedResult({ clearedLocal: deleteClearLocal });
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Failed to delete cloud account.'
      );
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

  const legalFooter = (
    <div className="pt-3 border-t border-gcal-borderLight flex items-center justify-center gap-3 text-[11px] text-gcal-textSubtle">
      <a
        href="/privacy"
        onClick={(e) => {
          handleCloseModal();
          handleInternalLinkClick(e, '/privacy');
        }}
        className="hover:text-gcal-blue hover:underline transition-colors"
      >
        Privacy Policy
      </a>
      <span aria-hidden="true">·</span>
      <a
        href="/terms"
        onClick={(e) => {
          handleCloseModal();
          handleInternalLinkClick(e, '/terms');
        }}
        className="hover:text-gcal-blue hover:underline transition-colors"
      >
        Terms of Service
      </a>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/30 dark:bg-black/60"
      onClick={handleBackdropClose}
    >
      <div
        className="w-full max-w-md max-h-[88vh] flex flex-col rounded-[24px] sm:rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-sync-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-gcal-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            {deletedResult ? (
              <CheckCircle2 className="w-5 h-5 text-gcal-green" />
            ) : freshRecoveryCodes ? (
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
            <h2 id="cloud-sync-title" className="text-[18px] font-medium text-gcal-text">
              {deletedResult
                ? 'Cloud Account Deleted'
                : freshRecoveryCodes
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
              onClick={handleCloseModal}
              aria-label="Close"
              className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto gcal-scroll p-4 sm:p-5">

        {deletedResult ? (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-gcal-greenBg/55 border border-gcal-green/25 text-[13px] text-gcal-text leading-relaxed">
              {deletedResult.clearedLocal
                ? 'Your Cloud Account, synced attendance backup, profile photo, recovery codes, sessions, and local browser data on this device have been permanently deleted.'
                : 'Your Cloud Account, synced attendance backup, profile photo, recovery codes, and sessions have been permanently deleted from the cloud. Your local copy remains on this browser for offline use.'}
            </div>
            <button
              type="button"
              onClick={handleCloseModal}
              className="w-full h-11 px-4 rounded-2xl bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
            >
              <Check className="w-4 h-4" />
              <span>Done</span>
            </button>
          </div>
        ) : freshRecoveryCodes ? (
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
                    setSignupConfirmPending(false);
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

                {initialIntent === 'delete' && (
                  <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-700/60 text-[12px] text-amber-950 dark:text-amber-100 leading-relaxed">
                    To delete a Cloud Account and its synced data, sign in to that account
                    first, then select <strong>Delete Cloud Account &amp; Data</strong>.
                  </div>
                )}

                <div
                  role="tablist"
                  className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-gcal-surface border border-gcal-borderLight"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={authMode === 'login'}
                    onClick={() => {
                      setAuthMode('login');
                      setSignupConfirmPending(false);
                      setLocalError(null);
                    }}
                    className={`h-8 rounded-lg text-[13px] font-medium transition-colors ${
                      authMode === 'login'
                        ? 'bg-gcal-selectedBg text-gcal-selectedText'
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
                      setSignupConfirmPending(false);
                      setLocalError(null);
                    }}
                    className={`h-8 rounded-lg text-[13px] font-medium transition-colors ${
                      authMode === 'signup'
                        ? 'bg-gcal-selectedBg text-gcal-selectedText'
                        : 'text-gcal-textMuted hover:text-gcal-text'
                    }`}
                  >
                    Create account
                  </button>
                </div>

                {fileSync.googleEnabled && (
                  <>
                    <a
                      href={appendReferralToGoogleAuthUrl('/api/auth/google')}
                      onClick={(e) => {
                        e.currentTarget.href = appendReferralToGoogleAuthUrl('/api/auth/google');
                        const nextIntent =
                          initialIntent === 'delete'
                            ? 'delete'
                            : postAuthInviteCode
                              ? `invite:${postAuthInviteCode}`
                              : postAuthShareCode
                                ? `share:${postAuthShareCode}`
                                : null;
                        if (nextIntent) {
                          try {
                            sessionStorage.setItem(POST_AUTH_INTENT_KEY, nextIntent);
                          } catch {
                            // ignore storage errors
                          }
                        }
                      }}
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
                <>
                  <div
                    role="note"
                    className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-700/60 text-[12px] text-amber-950 dark:text-amber-100 leading-relaxed flex items-start gap-2"
                  >
                    <AlertTriangle className="w-4 h-4 mt-0.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      Account name and username cannot be changed once created.
                    </span>
                  </div>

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
                      onChange={(e) => {
                        setDisplayName(e.target.value);
                        setSignupConfirmPending(false);
                        setLocalError(null);
                      }}
                      placeholder="e.g. James Bond"
                      autoComplete="name"
                      disabled={busy}
                      className="w-full h-10 px-3.5 rounded-xl border border-gcal-border bg-gcal-surface text-[14px] text-gcal-text focus:outline-none focus:border-gcal-blue focus:ring-2 focus:ring-gcal-blue/20"
                    />
                  </div>
                </>
              )}

              <div>
                <label
                  htmlFor="cloud-sync-username"
                  className="block text-[12px] font-medium text-gcal-text mb-1"
                >
                  Username
                </label>
                <input
                  ref={usernameInputRef}
                  id="cloud-sync-username"
                  type="text"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value);
                    setSignupConfirmPending(false);
                    setLocalError(null);
                  }}
                  placeholder="e.g. 007"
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
                        setSignupConfirmPending(false);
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
                    onChange={(e) => {
                      setPassword(e.target.value);
                      setSignupConfirmPending(false);
                      setLocalError(null);
                    }}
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

              {signupPreview ? (
                <div className="space-y-2.5 pt-1">
                  <SignupConfirmationCard
                    preview={signupPreview}
                    containerRef={signupConfirmRef}
                  />
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setSignupConfirmPending(false);
                        setLocalError(null);
                      }}
                      className="h-11 px-4 rounded-2xl border border-gcal-border bg-gcal-surface hover:bg-gcal-shell disabled:opacity-60 text-gcal-text text-[13px] font-medium transition-colors"
                    >
                      Edit
                    </button>
                    <button
                      type="submit"
                      disabled={busy}
                      className="flex-1 h-11 px-4 rounded-2xl bg-gcal-blue hover:bg-gcal-blueBright disabled:opacity-60 text-gcal-onBlue text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
                    >
                      {busy ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Creating account…</span>
                        </>
                      ) : (
                        <>
                          <Check className="w-4 h-4" />
                          <span>Confirm &amp; create account</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              ) : (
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
              )}
            </form>

            {legalFooter}
          </div>
        ) : fileSync.status === 'conflict' ? (
          <div className="space-y-3.5">
            <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-700/60 text-[13px] text-amber-950 dark:text-amber-100 leading-relaxed">
              {fileSync.remoteUpdatedAt
                ? `This browser has unsynced local changes, and your cloud copy was updated elsewhere (${formatTimestamp(null, fileSync.remoteUpdatedAt)}). Choose which version to keep:`
                : 'This browser already has local attendance data, while your cloud account is currently empty. Choose whether to upload the local data or start fresh:'}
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
                <span>
                  {fileSync.remoteUpdatedAt
                    ? 'Use cloud copy (discard offline edits)'
                    : 'Use empty cloud workspace (discard local data)'}
                </span>
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {fileSync.user && (
              <div className="p-3.5 rounded-2xl bg-gcal-surface border border-gcal-borderLight flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <UserAvatar user={fileSync.user} size="md" />
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium text-gcal-text truncate">
                      {fileSync.user.displayName}
                    </div>
                    <div className="text-[12px] text-gcal-textMuted truncate">
                      {fileSync.user.email ?? `@${fileSync.user.username}`}
                    </div>
                  </div>
                </div>
                {fileSync.googleEnabled &&
                  !fileSync.user.avatarUrl &&
                  !fileSync.user.hasPassword && (
                    <a
                      href="/api/auth/google"
                      className="h-8 px-3 rounded-full border border-gcal-border bg-gcal-shell hover:bg-gcal-hover text-[11.5px] font-medium text-gcal-blue inline-flex items-center gap-1.5 shrink-0 transition-colors"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Sync photo</span>
                    </a>
                  )}
              </div>
            )}

            <div className="rounded-2xl bg-gcal-surface border border-gcal-borderLight divide-y divide-gcal-borderLight">
              <div className="p-3.5 flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  {fileSync.status === 'error' ? (
                    <AlertTriangle className="w-4 h-4 mt-0.5 text-red-600 dark:text-red-400 shrink-0" />
                  ) : fileSync.status === 'saving' ? (
                    <Loader2 className="w-4 h-4 mt-0.5 animate-spin text-gcal-blue shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 mt-0.5 text-gcal-green shrink-0" />
                  )}
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-gcal-text">
                      {fileSync.status === 'error'
                        ? 'Sync error'
                        : fileSync.status === 'saving'
                          ? 'Saving to cloud…'
                          : 'Synced to cloud'}
                    </div>
                    <p className="text-[11.5px] text-gcal-textMuted mt-0.5 truncate">
                      {fileSync.status === 'error'
                        ? displayedError
                        : `Last synced: ${formatTimestamp(
                            fileSync.lastSavedAt,
                            fileSync.remoteUpdatedAt
                          )}`}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleManualRefresh()}
                  className={`h-8 px-3 rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 transition-colors disabled:opacity-60 ${
                    fileSync.status === 'error'
                      ? 'bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue'
                      : 'border border-gcal-border bg-gcal-shell hover:bg-gcal-hover text-gcal-text'
                  }`}
                >
                  {busy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-gcal-blue" />
                  )}
                  <span>{fileSync.status === 'error' ? 'Retry sync' : 'Sync now'}</span>
                </button>
              </div>

              {fileSync.storage === 'cloud' && fileSync.user?.hasPassword && (
                <div className="p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <KeyRound className="w-4 h-4 mt-0.5 text-gcal-blue shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-gcal-text">
                          Password recovery codes
                        </div>
                        <p className="text-[11.5px] text-gcal-textMuted mt-0.5">
                          {remainingCodesCount === null
                            ? 'Checking remaining codes…'
                            : `${remainingCodesCount} of 10 unused`}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setLocalError(null);
                        setRegenPassword('');
                        setRegenPromptOpen((v) => !v);
                      }}
                      className="h-8 px-3 rounded-full border border-gcal-border bg-gcal-shell hover:bg-gcal-hover text-[12px] font-medium text-gcal-text shrink-0 transition-colors"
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
                      className="flex items-center gap-2 pt-2.5 border-t border-gcal-borderLight"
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
                        className="h-8 px-3 rounded-full bg-gcal-blue hover:bg-gcal-blueBright disabled:opacity-60 text-gcal-onBlue text-[12px] font-medium shrink-0 transition-colors"
                      >
                        Confirm
                      </button>
                    </form>
                  )}
                </div>
              )}
            </div>

            {displayedError && fileSync.status !== 'error' && !deletePanelOpen && (
              <p className="text-[12px] font-medium text-red-600 dark:text-red-400">
                {displayedError}
              </p>
            )}

            {fileSync.storage === 'cloud' && fileSync.user && (
              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleLogout()}
                  className="w-full h-10 px-4 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[13px] font-medium flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  <LogOut className="w-4 h-4 text-gcal-textMuted" />
                  <span>Sign out &amp; clear browser data</span>
                </button>

                {!logoutAllPanelOpen ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setLocalError(null);
                      setDeletePanelOpen(false);
                      setLogoutAllPanelOpen(true);
                    }}
                    className="w-full h-9 px-4 rounded-full border border-gcal-borderLight bg-gcal-shell/60 hover:bg-gcal-hover text-gcal-textMuted hover:text-gcal-text text-[12.5px] font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Sign out of all devices</span>
                  </button>
                ) : (
                  <div className="p-3.5 rounded-2xl border border-amber-200 dark:border-amber-700/60 bg-amber-50/70 dark:bg-amber-950/30 space-y-2.5">
                    <div className="text-[12px] text-amber-950 dark:text-amber-100 leading-relaxed">
                      <strong>Sign out of all devices?</strong> This ends every active
                      session on all browsers/phones, clears this browser&apos;s local
                      data, and stops device notifications on all devices.
                    </div>
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setLogoutAllPanelOpen(false)}
                        className="h-8 px-3.5 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[12px] font-medium transition-colors disabled:opacity-60"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleLogoutAll()}
                        className="h-8 px-3.5 rounded-full bg-amber-600 hover:bg-amber-700 text-white text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
                      >
                        {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>Sign out everywhere</span>
                      </button>
                    </div>
                  </div>
                )}

                {!deletePanelOpen ? (
                  <div className="flex justify-center">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setLocalError(null);
                        setLogoutAllPanelOpen(false);
                        setDeletePassword('');
                        setDeleteConfirmation('');
                        setDeletePanelOpen(true);
                      }}
                      className="h-8 px-3.5 rounded-full text-[12px] font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 inline-flex items-center gap-1.5 transition-colors disabled:opacity-60"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Cloud Account &amp; Data</span>
                    </button>
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => void handleDeleteAccountSubmit(e)}
                    className="p-3.5 rounded-2xl border border-red-200 dark:border-red-800/70 bg-red-50/60 dark:bg-red-950/25 space-y-3"
                  >
                    <div className="flex items-start gap-2">
                      <Trash2 className="w-4 h-4 mt-0.5 text-red-600 dark:text-red-400 shrink-0" />
                      <div className="text-[12px] text-red-950 dark:text-red-100 leading-relaxed">
                        <strong>Delete Cloud Account &amp; Data?</strong> This permanently
                        deletes your cloud account, synced attendance backup, profile
                        photo, recovery codes, and active sessions.
                      </div>
                    </div>

                    <label className="flex items-start gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={deleteClearLocal}
                        onChange={(e) => setDeleteClearLocal(e.target.checked)}
                        disabled={busy}
                        className="mt-0.5 rounded border-red-300 text-red-600 focus:ring-red-500"
                      />
                      <span className="text-[12px] text-gcal-text leading-snug">
                        Also erase local attendance data stored in this browser
                        <span className="block text-[11px] text-gcal-textMuted mt-0.5">
                          Leave unchecked to keep an offline copy on this device.
                        </span>
                      </span>
                    </label>

                    {fileSync.user.hasPassword ? (
                      <div>
                        <label
                          htmlFor="cloud-sync-delete-password"
                          className="block text-[11px] font-medium text-gcal-text mb-1"
                        >
                          Confirm current password
                        </label>
                        <input
                          id="cloud-sync-delete-password"
                          type="password"
                          autoFocus
                          value={deletePassword}
                          onChange={(e) => setDeletePassword(e.target.value)}
                          placeholder="Enter your password"
                          autoComplete="current-password"
                          disabled={busy}
                          className="w-full h-9 px-3 rounded-xl border border-red-200 dark:border-red-800/70 bg-gcal-surface text-[13px] text-gcal-text focus:outline-none focus:border-red-500"
                        />
                      </div>
                    ) : (
                      <div>
                        <label
                          htmlFor="cloud-sync-delete-confirm"
                          className="block text-[11px] font-medium text-gcal-text mb-1"
                        >
                          Type <code className="font-mono font-semibold">DELETE</code> to
                          confirm
                        </label>
                        <input
                          id="cloud-sync-delete-confirm"
                          type="text"
                          autoFocus
                          value={deleteConfirmation}
                          onChange={(e) => setDeleteConfirmation(e.target.value)}
                          placeholder="DELETE"
                          autoComplete="off"
                          disabled={busy}
                          className="w-full h-9 px-3 rounded-xl border border-red-200 dark:border-red-800/70 bg-gcal-surface font-mono text-[13px] text-gcal-text focus:outline-none focus:border-red-500"
                        />
                      </div>
                    )}

                    {displayedError && (
                      <p className="text-[12px] font-medium text-red-600 dark:text-red-400">
                        {displayedError}
                      </p>
                    )}

                    <div className="flex items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setLocalError(null);
                          setDeletePassword('');
                          setDeleteConfirmation('');
                          setDeletePanelOpen(false);
      setLogoutAllPanelOpen(false);
                        }}
                        className="h-9 px-3.5 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-text transition-colors"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={busy}
                        className="flex-1 h-9 px-3.5 rounded-full bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        {busy ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>Delete permanently</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {legalFooter}
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
