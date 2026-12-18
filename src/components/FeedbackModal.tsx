import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Bug,
  CheckCircle2,
  Lightbulb,
  Loader2,
  LogIn,
  MessageSquare,
  Send,
  X,
} from 'lucide-react';
import type { CloudAuthUser } from '../db/fileSync';
import { APP_VERSION_SUMMARY } from '../utils/appVersion';
import { isStandaloneDisplayMode } from '../utils/mobileBackNav';

export type FeedbackCategory = 'bug' | 'feature' | 'other';

const MAX_MESSAGE_LENGTH = 1500;
const MIN_MESSAGE_LENGTH = 3;

interface FeedbackModalProps {
  open: boolean;
  user: CloudAuthUser | null;
  onClose: () => void;
  onOpenCloudSignIn: () => void;
}

const CATEGORY_OPTIONS: Array<{
  id: FeedbackCategory;
  label: string;
  icon: typeof Bug;
  placeholder: string;
}> = [
  {
    id: 'bug',
    label: 'Bug report',
    icon: Bug,
    placeholder: 'Describe what happened and how to reproduce it...',
  },
  {
    id: 'feature',
    label: 'Feature idea',
    icon: Lightbulb,
    placeholder: 'What would make Dayroll more useful for you?',
  },
  {
    id: 'other',
    label: 'General',
    icon: MessageSquare,
    placeholder: 'Share your thoughts or suggestions...',
  },
];

export function FeedbackModal({
  open,
  user,
  onClose,
  onOpenCloudSignIn,
}: FeedbackModalProps) {
  const [category, setCategory] = useState<FeedbackCategory>('bug');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submittedId, setSubmittedId] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSubmittedId(null);
    if (user) {
      const id = window.setTimeout(() => textareaRef.current?.focus(), 40);
      return () => window.clearTimeout(id);
    }
  }, [open, user]);

  if (!open) return null;

  const activeCategory =
    CATEGORY_OPTIONS.find((opt) => opt.id === category) ?? CATEGORY_OPTIONS[0];
  const trimmedLength = message.trim().length;
  const canSubmit =
    Boolean(user) &&
    !busy &&
    trimmedLength >= MIN_MESSAGE_LENGTH &&
    trimmedLength <= MAX_MESSAGE_LENGTH;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || busy) return;

    const trimmed = message.trim();
    if (trimmed.length < MIN_MESSAGE_LENGTH) {
      setError(`Please enter at least ${MIN_MESSAGE_LENGTH} characters.`);
      return;
    }
    if (trimmed.length > MAX_MESSAGE_LENGTH) {
      setError(`Feedback must be ${MAX_MESSAGE_LENGTH} characters or fewer.`);
      return;
    }

    setBusy(true);
    setError(null);
    try {
      const standalone = isStandaloneDisplayMode();
      const context = {
        path: typeof window !== 'undefined' ? window.location.pathname : '/',
        viewport:
          typeof window !== 'undefined'
            ? `${window.innerWidth}x${window.innerHeight}`
            : undefined,
        displayMode: standalone ? 'standalone' : 'browser',
        standalone,
        appVersion: APP_VERSION_SUMMARY,
      };

      const res = await fetch('/api/feedback', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category,
          message: trimmed,
          context,
        }),
      });

      let data: { ok?: boolean; id?: string; error?: string } = {};
      try {
        data = (await res.json()) as { ok?: boolean; id?: string; error?: string };
      } catch {
        // ignore JSON parse error
      }

      if (!res.ok) {
        setError(
          data.error ||
            (res.status === 429
              ? 'Daily feedback limit reached (5 per 24 hours). Please try again later.'
              : 'Could not send feedback right now. Please try again.')
        );
        return;
      }

      setSubmittedId(data.id ?? 'sent');
      setMessage('');
    } catch {
      setError('Network error — check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/30 dark:bg-black/60"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="feedback-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 overflow-hidden"
      >
        <div className="px-5 sm:px-6 pt-5 pb-3.5 border-b border-gcal-border flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-gcal-blueTint/55 text-gcal-blue flex items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="feedback-modal-title"
                className="text-[18px] font-medium text-gcal-text leading-tight"
              >
                Send Feedback
              </h2>
              <p className="text-[12px] text-gcal-textSubtle">
                Report bugs or suggest improvements for Dayroll
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close feedback dialog"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 sm:p-6">
          {!user ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50 text-[13px] text-gcal-textMuted leading-relaxed">
                Sign in to Cloud Sync to send feedback. Requiring an account helps prevent
                spam (up to 5 submissions per 24 hours).
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-4 rounded-xl border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[13px] font-medium text-gcal-text transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCloudSignIn();
                  }}
                  className="h-9 px-4 rounded-xl bg-gcal-blue hover:opacity-90 text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-opacity"
                >
                  <LogIn className="w-4 h-4" />
                  <span>Sign in to Cloud Sync</span>
                </button>
              </div>
            </div>
          ) : submittedId ? (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <div className="text-[14px] font-medium text-gcal-text">
                    Feedback received — thank you!
                  </div>
                  <div className="text-[12px] text-gcal-textMuted mt-0.5">
                    Your note has been saved and forwarded to the developer.
                  </div>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSubmittedId(null)}
                  className="h-9 px-4 rounded-xl border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[13px] font-medium text-gcal-text transition-colors"
                >
                  Send another
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-9 px-4 rounded-xl bg-gcal-blue hover:opacity-90 text-white text-[13px] font-medium transition-opacity"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <div className="flex items-center justify-between text-[12px] text-gcal-textSubtle">
                <span>
                  Sending as{' '}
                  <strong className="font-medium text-gcal-text">
                    @{user.username}
                  </strong>
                </span>
                <span>Limit: 5 / 24h</span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {CATEGORY_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = category === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCategory(opt.id)}
                      className={`h-9 px-2.5 rounded-xl border text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                        active
                          ? 'border-gcal-blue bg-gcal-blueTint/60 text-gcal-blue'
                          : 'border-gcal-border bg-gcal-surface text-gcal-textMuted hover:bg-gcal-hover'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{opt.label}</span>
                    </button>
                  );
                })}
              </div>

              <div>
                <textarea
                  ref={textareaRef}
                  value={message}
                  onChange={(e) => {
                    if (e.target.value.length <= MAX_MESSAGE_LENGTH) {
                      setMessage(e.target.value);
                    } else {
                      setMessage(e.target.value.slice(0, MAX_MESSAGE_LENGTH));
                    }
                    if (error) setError(null);
                  }}
                  rows={5}
                  maxLength={MAX_MESSAGE_LENGTH}
                  placeholder={activeCategory.placeholder}
                  className="w-full p-3 rounded-2xl border border-gcal-border bg-gcal-surface text-gcal-text text-[13px] placeholder:text-gcal-textSubtle focus:outline-none focus:border-gcal-blue resize-y min-h-[120px]"
                />
                <div className="mt-1 flex items-center justify-between text-[11px] text-gcal-textSubtle">
                  <span>Include steps or context if reporting a bug</span>
                  <span
                    className={
                      trimmedLength > MAX_MESSAGE_LENGTH * 0.9
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : ''
                    }
                  >
                    {message.length} / {MAX_MESSAGE_LENGTH}
                  </span>
                </div>
              </div>

              {error && (
                <div className="p-3 rounded-xl border border-red-500/30 bg-red-500/10 text-[12px] text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={busy}
                  className="h-9 px-4 rounded-xl border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[13px] font-medium text-gcal-text transition-colors disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="h-9 px-4 rounded-xl bg-gcal-blue hover:opacity-90 text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-opacity disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {busy ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Sending...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-3.5 h-3.5" />
                      <span>Send Feedback</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

