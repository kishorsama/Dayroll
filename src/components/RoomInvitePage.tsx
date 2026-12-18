import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Loader2,
  LogIn,
  Moon,
  Sun,
  UserCheck,
  Users,
} from 'lucide-react';
import { initFileSync, useFileSyncState } from '../db/fileSync';
import type { RoomInvitePreview } from '../types';
import { handleInternalLinkClick, navigateApp } from '../utils/appRoute';
import { formatRoomCode } from '../utils/rooms';
import { useTheme } from '../utils/theme';
import { CloudSyncModal } from './CloudSyncModal';
import { RoomIconBadge } from './RoomIconBadge';
import { UserAvatar } from './UserAvatar';

interface RoomInvitePageProps {
  inviteCode: string;
}

export function RoomInvitePage({ inviteCode }: RoomInvitePageProps) {
  const fileSync = useFileSyncState();
  const { isDark, toggleTheme } = useTheme();
  const [preview, setPreview] = useState<RoomInvitePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  const [justRequested, setJustRequested] = useState(false);
  const [cloudSyncOpen, setCloudSyncOpen] = useState(false);

  const formattedCode = formatRoomCode(inviteCode);

  useEffect(() => {
    void initFileSync();
  }, []);

  const fetchPreview = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/rooms/invite/${encodeURIComponent(inviteCode)}`, {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      const json = (await res.json().catch(() => null)) as
        | (RoomInvitePreview & { error?: string })
        | null;
      if (!res.ok || !json?.room) {
        setPreview(null);
        setLoadError(json?.error || 'This invite link is invalid or has expired.');
        return;
      }
      setPreview(json);
    } catch {
      setPreview(null);
      setLoadError('Unable to load this room invite right now.');
    } finally {
      setLoading(false);
    }
  }, [inviteCode]);

  useEffect(() => {
    setJustRequested(false);
    setJoinError(null);
    void fetchPreview();
  }, [fetchPreview, fileSync.user?.id]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.title = preview
      ? `Join ${preview.room.name} — Dayroll`
      : 'Room Invite — Dayroll';
  }, [preview]);

  const isCloudSignedIn =
    fileSync.storage === 'cloud' &&
    Boolean(fileSync.user?.id) &&
    fileSync.status !== 'locked' &&
    fileSync.status !== 'checking';

  const handleRequestJoin = async () => {
    if (!preview || joinBusy) return;
    setJoinBusy(true);
    setJoinError(null);
    try {
      const res = await fetch('/api/rooms/join', {
        method: 'POST',
        cache: 'no-store',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: formattedCode }),
      });
      const json = (await res.json().catch(() => null)) as {
        status?: string;
        error?: string;
      } | null;
      if (!res.ok) {
        if (res.status === 401) {
          setCloudSyncOpen(true);
          return;
        }
        throw new Error(json?.error || `Failed to send join request (HTTP ${res.status})`);
      }
      setJustRequested(true);
      setPreview((prev) =>
        prev
          ? {
              ...prev,
              viewer: { ...prev.viewer, membershipStatus: 'pending' },
            }
          : prev
      );
    } catch (err) {
      setJoinError(
        err instanceof Error ? err.message : 'Failed to send join request.'
      );
    } finally {
      setJoinBusy(false);
    }
  };

  const membershipStatus = preview?.viewer.membershipStatus ?? 'none';

  return (
    <div className="min-h-full bg-gcal-shell text-gcal-text flex flex-col relative overflow-x-hidden">
      {/* Subtle ambient background dots matching Dayroll's calm light/dark palette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-40 dark:opacity-25"
        style={{
          backgroundImage:
            'radial-gradient(rgb(var(--gcal-border)) 1px, transparent 1px)',
          backgroundSize: '24px 24px',
        }}
      />

      {/* Top navigation bar */}
      <header className="relative z-10 border-b border-gcal-borderLight bg-gcal-shell/90 backdrop-blur-sm">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <a
              href="/"
              onClick={(e) => handleInternalLinkClick(e, '/')}
              className="h-9 px-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[13px] font-medium text-gcal-text inline-flex items-center gap-1.5 transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Dayroll</span>
            </a>

            <div className="hidden sm:flex items-center gap-2 pl-1 min-w-0">
              <div className="w-7 h-7 rounded-md bg-gcal-surface border border-gcal-border shadow-xs flex flex-col overflow-hidden shrink-0">
                <div className="h-2 bg-gcal-blueBright w-full" />
                <div className="flex-1 flex items-center justify-center text-[10px] font-semibold text-gcal-blue leading-none tabular-nums">
                  {new Date().getDate()}
                </div>
              </div>
              <span className="text-[16px] font-normal text-gcal-text truncate">
                Dayroll
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isCloudSignedIn && fileSync.user ? (
              <button
                type="button"
                onClick={() => setCloudSyncOpen(true)}
                className="h-8 pl-1.5 pr-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-text inline-flex items-center gap-2 transition-colors"
              >
                <UserAvatar user={fileSync.user} size="xs" />
                <span className="max-w-[130px] truncate">{fileSync.user.displayName}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCloudSyncOpen(true)}
                className="h-8 px-3 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[12px] font-medium text-gcal-blue inline-flex items-center gap-1.5 transition-colors"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign in</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => toggleTheme()}
              title={isDark ? 'Switch to light mode' : 'Switch to night mode'}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to night mode'}
              className="w-8 h-8 rounded-full border border-gcal-border bg-gcal-surface flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Centered Discord-style invite card */}
      <main className="relative z-10 flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-[440px] rounded-[28px] bg-gcal-elevated border border-gcal-borderLight shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 p-6 sm:p-8 text-center">
          {loading ? (
            <div className="py-4 flex flex-col items-center space-y-4 animate-pulse">
              <div className="w-16 h-16 rounded-[20px] bg-gcal-surfaceAlt" />
              <div className="h-3.5 w-44 rounded bg-gcal-surfaceAlt" />
              <div className="h-7 w-52 rounded-lg bg-gcal-surfaceAlt" />
              <div className="flex items-center gap-2">
                <div className="h-7 w-24 rounded-full bg-gcal-surfaceAlt" />
                <div className="h-7 w-28 rounded-full bg-gcal-surfaceAlt" />
              </div>
              <div className="h-11 w-full rounded-full bg-gcal-surfaceAlt mt-2" />
            </div>
          ) : loadError || !preview ? (
            <div className="py-2 flex flex-col items-center space-y-4">
              <div className="w-16 h-16 rounded-[20px] bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900/60 flex items-center justify-center text-red-600 dark:text-red-300">
                <AlertCircle className="w-8 h-8" />
              </div>
              <div className="space-y-1.5">
                <h1 className="text-[20px] font-semibold text-gcal-text">
                  Invite Unavailable
                </h1>
                <p className="text-[13px] text-gcal-textMuted leading-relaxed">
                  {loadError ?? 'This room invite link is invalid or has expired.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateApp('/')}
                className="w-full h-11 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors"
              >
                <span>Open Dayroll</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center">
              <RoomIconBadge
                icon={preview.room.icon}
                iconColor={preview.room.iconColor}
                size="xl"
                className="mb-4 shadow-xs"
              />

              <div className="inline-flex items-center justify-center gap-1.5 text-[13px] text-gcal-textMuted mb-1 max-w-full">
                <UserAvatar user={preview.inviter} size="xs" />
                <span className="truncate">
                  <strong className="font-medium text-gcal-text">
                    {preview.inviter.displayName}
                  </strong>{' '}
                  invited you to join
                </span>
              </div>

              <h1 className="text-[24px] sm:text-[26px] font-semibold text-gcal-text tracking-tight leading-snug max-w-full break-words">
                {preview.room.name}
              </h1>

              {preview.room.description && (
                <p className="text-[13px] text-gcal-textMuted mt-1.5 leading-relaxed max-w-sm">
                  {preview.room.description}
                </p>
              )}

              {/* Stats pills (Discord-inspired pill row with real Dayroll metadata) */}
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <span className="h-7 px-3 rounded-full bg-gcal-surfaceAlt border border-gcal-borderLight text-[12px] font-medium text-gcal-text inline-flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-gcal-green" aria-hidden="true" />
                  <Users className="w-3.5 h-3.5 text-gcal-textMuted" />
                  <span>
                    {preview.room.memberCount}{' '}
                    {preview.room.memberCount === 1 ? 'Member' : 'Members'}
                  </span>
                </span>
                <span className="h-7 px-3 rounded-full bg-gcal-surfaceAlt border border-gcal-borderLight font-mono text-[11.5px] font-medium text-gcal-textMuted inline-flex items-center">
                  {preview.room.code}
                </span>
              </div>

              {joinError && (
                <div className="w-full mt-4 p-3 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 text-[12px] text-red-700 dark:text-red-200 flex items-center gap-2 text-left">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{joinError}</span>
                </div>
              )}

              <div className="w-full mt-6 space-y-3">
                {!isCloudSignedIn ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setCloudSyncOpen(true)}
                      className="w-full h-11 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>Sign in to Accept Invite</span>
                    </button>
                    <p className="text-[11.5px] text-gcal-textSubtle leading-relaxed">
                      Sign in with your Dayroll Cloud account to send a join request to{' '}
                      <strong className="font-medium text-gcal-text">
                        @{preview.inviter.username}
                      </strong>
                      .
                    </p>
                  </>
                ) : membershipStatus === 'accepted' ? (
                  <>
                    <div className="px-3.5 py-2.5 rounded-2xl bg-gcal-greenBg/70 border border-gcal-green/30 text-[12.5px] text-gcal-text inline-flex items-center justify-center gap-2 w-full">
                      <CheckCircle2 className="w-4 h-4 text-gcal-green shrink-0" />
                      <span>You&apos;re already a member of this room.</span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        navigateApp(
                          preview.room.id
                            ? `/?room=${encodeURIComponent(preview.room.id)}`
                            : '/'
                        )
                      }
                      className="w-full h-11 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors shadow-xs"
                    >
                      <span>Open Room in Dayroll</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </>
                ) : membershipStatus === 'pending' ? (
                  <>
                    <div className="px-3.5 py-2.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-[12.5px] text-amber-800 dark:text-amber-200 inline-flex items-center justify-center gap-2 w-full">
                      <Clock className="w-4 h-4 shrink-0" />
                      <span>
                        {justRequested
                          ? 'Join request sent! Waiting for the creator to approve.'
                          : 'Join request pending approval from the room creator.'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateApp('/')}
                      className="w-full h-11 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <span>Continue to Dayroll</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </>
                ) : membershipStatus === 'rejected' ? (
                  <>
                    <div className="px-3.5 py-2.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800/60 text-[12.5px] text-red-700 dark:text-red-200 w-full">
                      Your request to join this room was declined.
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateApp('/')}
                      className="w-full h-11 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors"
                    >
                      <span>Back to Dayroll</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={joinBusy}
                      onClick={() => void handleRequestJoin()}
                      className="w-full h-11 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[14px] font-medium inline-flex items-center justify-center gap-2 transition-colors shadow-xs disabled:opacity-60"
                    >
                      {joinBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <UserCheck className="w-4 h-4" />
                      )}
                      <span>{joinBusy ? 'Sending request...' : 'Accept Invite'}</span>
                    </button>
                    <p className="text-[11.5px] text-gcal-textSubtle leading-relaxed">
                      Only the room creator can approve join requests. Once accepted, your
                      synced subjects and sessions are shared with room members.
                    </p>
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </main>

      <CloudSyncModal
        open={cloudSyncOpen}
        fileSync={fileSync}
        postAuthInviteCode={formattedCode}
        onClose={() => setCloudSyncOpen(false)}
      />
    </div>
  );
}

