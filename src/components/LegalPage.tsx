import { useEffect } from 'react';
import {
  ArrowLeft,
  Cloud,
  Database,
  FileText,
  Lock,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
  Trash2,
} from 'lucide-react';
import { handleInternalLinkClick, type AppRoute } from '../utils/appRoute';
import { useTheme, type ThemePreference } from '../utils/theme';

interface LegalPageProps {
  page: Exclude<AppRoute, 'app'>;
}

const LAST_UPDATED = 'December 17, 2026';

export function LegalPage({ page }: LegalPageProps) {
  const { preference, isDark, setThemePreference, toggleTheme } = useTheme();
  const isPrivacy = page === 'privacy';

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = isPrivacy
        ? 'Privacy Policy — Dayroll'
        : 'Terms of Service — Dayroll';
    }
    if (typeof window !== 'undefined') {
      window.scrollTo(0, 0);
    }
  }, [isPrivacy]);

  return (
    <div className="min-h-full bg-gcal-shell text-gcal-text flex flex-col">
      {/* Top navigation bar */}
      <header className="sticky top-0 z-20 border-b border-gcal-borderLight bg-gcal-shell/95 backdrop-blur-sm">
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
            <nav
              aria-label="Legal pages"
              className="inline-flex items-center rounded-full border border-gcal-border bg-gcal-surface p-0.5"
            >
              <a
                href="/privacy"
                onClick={(e) => handleInternalLinkClick(e, '/privacy')}
                className={`h-7 px-3 rounded-full text-[12px] font-medium inline-flex items-center transition-colors ${
                  isPrivacy
                    ? 'bg-gcal-selectedBg text-gcal-selectedText'
                    : 'text-gcal-textMuted hover:bg-gcal-hover'
                }`}
              >
                Privacy
              </a>
              <a
                href="/terms"
                onClick={(e) => handleInternalLinkClick(e, '/terms')}
                className={`h-7 px-3 rounded-full text-[12px] font-medium inline-flex items-center transition-colors ${
                  !isPrivacy
                    ? 'bg-gcal-selectedBg text-gcal-selectedText'
                    : 'text-gcal-textMuted hover:bg-gcal-hover'
                }`}
              >
                Terms
              </a>
            </nav>

            <button
              type="button"
              onClick={() => toggleTheme()}
              title={isDark ? 'Switch to light mode' : 'Switch to night mode'}
              aria-label={isDark ? 'Switch to light mode' : 'Switch to night mode'}
              className="sm:hidden w-8 h-8 rounded-full border border-gcal-border bg-gcal-surface flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover transition-colors"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <div
              role="radiogroup"
              aria-label="Theme preference"
              className="hidden sm:inline-flex items-center rounded-full border border-gcal-border p-0.5 bg-gcal-surface"
            >
              {(
                [
                  { id: 'system', label: 'System', Icon: Monitor },
                  { id: 'light', label: 'Light', Icon: Sun },
                  { id: 'dark', label: 'Dark', Icon: Moon },
                ] as const
              ).map(({ id, label, Icon }) => {
                const active = preference === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    title={label}
                    aria-label={label}
                    onClick={() => setThemePreference(id as ThemePreference)}
                    className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                      active
                        ? 'bg-gcal-selectedBg text-gcal-selectedText'
                        : 'text-gcal-textMuted hover:bg-gcal-hover'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-10 space-y-5">
        {isPrivacy ? (
          <>
            <section className="rounded-[24px] bg-gcal-surface border border-gcal-borderLight shadow-xs p-5 sm:p-7 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gcal-blueTint/60 text-gcal-blue text-[11px] font-medium">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Privacy Policy</span>
                </span>
                <span className="text-[12px] text-gcal-textSubtle">
                  Last updated: {LAST_UPDATED}
                </span>
              </div>
              <h1 className="text-[24px] sm:text-[28px] font-normal tracking-tight text-gcal-text">
                Dayroll Privacy Policy
              </h1>
              <p className="text-[14px] text-gcal-textMuted leading-relaxed">
                Dayroll is an offline-first attendance tracker. By default, your timetable
                and attendance logs stay locally on your device. Creating a Cloud Account
                or signing in with Google is completely optional and is used only to back up
                and sync your data across your own devices.
              </p>
            </section>

            <section className="rounded-[24px] bg-gcal-surface border border-gcal-borderLight shadow-xs p-5 sm:p-7 space-y-4">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-gcal-blue shrink-0" />
                <h2 className="text-[17px] font-medium text-gcal-text">
                  1. Data Stored Locally in Your Browser
                </h2>
              </div>
              <p className="text-[13px] text-gcal-textMuted leading-relaxed">
                Even without signing in, Dayroll stores your workspace in your browser so
                the app works offline:
              </p>
              <ul className="space-y-2 text-[13px] text-gcal-textMuted leading-relaxed list-disc pl-5">
                <li>
                  <strong className="text-gcal-text font-medium">
                    IndexedDB (<code className="text-[12px]">attendance_tracker_db</code>):
                  </strong>{' '}
                  subjects (names, colors, semester links, disable state), attendance
                  statuses (labels, counting categories, colors), slot presets (names,
                  start/end times, weighting modes), logged sessions (dates, times,
                  points, optional notes, repeat rules), semesters, and app preferences
                  (timeline hours, target percentage, week start day, active semester).
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Browser <code className="text-[12px]">localStorage</code>:
                  </strong>{' '}
                  display theme preference (System, Light, or Dark), quick-start card
                  dismissal state, and sync status metadata (such as unsynced-change flag,
                  stay-offline choice, last sync timestamp, and last signed-in user ID to
                  prevent data mixing between accounts on a shared browser).
                </li>
              </ul>
            </section>

            <section className="rounded-[24px] bg-gcal-surface border border-gcal-borderLight shadow-xs p-5 sm:p-7 space-y-4">
              <div className="flex items-center gap-2">
                <Cloud className="w-4 h-4 text-gcal-blue shrink-0" />
                <h2 className="text-[17px] font-medium text-gcal-text">
                  2. Data Stored in the Cloud (Optional Cloud Account Only)
                </h2>
              </div>
              <p className="text-[13px] text-gcal-textMuted leading-relaxed">
                If you choose to create a Cloud Account or click{' '}
                <strong className="text-gcal-text font-medium">
                  Continue with Google
                </strong>
                , Dayroll stores your account and sync snapshot in{' '}
                <strong className="text-gcal-text font-medium">Cloudflare D1</strong>{' '}
                across these records:
              </p>
              <ul className="space-y-2 text-[13px] text-gcal-textMuted leading-relaxed list-disc pl-5">
                <li>
                  <strong className="text-gcal-text font-medium">
                    Account profile (<code className="text-[12px]">users</code>):
                  </strong>{' '}
                  internal account UUID, username, display name, creation timestamp,
                  salted PBKDF2-SHA256 password hash (for password accounts), and — if you
                  use Google Sign-In — your verified Google email address and Google
                  subject ID (<code className="text-[12px]">google_sub</code>).
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Synced snapshot (<code className="text-[12px]">user_attendance</code>):
                  </strong>{' '}
                  a JSON copy of your subjects, statuses, slot presets, sessions,
                  semesters, and app preferences, plus the last-updated timestamp.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Profile photo cache (<code className="text-[12px]">user_avatars</code>):
                  </strong>{' '}
                  when signing in with Google, Dayroll may cache your Google profile
                  image (up to 512 KB) in D1 and serve it only to your authenticated
                  session.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Recovery codes (<code className="text-[12px]">recovery_codes</code>):
                  </strong>{' '}
                  for password accounts, salted SHA-256 hashes of your 10 single-use
                  password reset codes (plaintext codes are shown only once when generated
                  and never stored).
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Sessions &amp; abuse protection (
                    <code className="text-[12px]">auth_sessions</code>,{' '}
                    <code className="text-[12px]">auth_rate_limits</code>):
                  </strong>{' '}
                  active session IDs/expiry (30-day TTL) and temporary rate-limit counters
                  to block brute-force login, password-reset, or account-deletion
                  attempts.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">Cookies:</strong> an{' '}
                  <code className="text-[12px]">HttpOnly</code>,{' '}
                  <code className="text-[12px]">SameSite=Lax</code> session cookie (
                  <code className="text-[12px]">att_session</code>) to keep you signed
                  in, plus a temporary 10-minute CSRF state cookie (
                  <code className="text-[12px]">att_oauth_state</code>) used only during
                  the Google Sign-In redirect.
                </li>
              </ul>
            </section>

            <section className="rounded-[24px] bg-gcal-surface border border-gcal-borderLight shadow-xs p-5 sm:p-7 space-y-3">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-gcal-blue shrink-0" />
                <h2 className="text-[17px] font-medium text-gcal-text">
                  3. Third-Party Services, Ads &amp; Data Sharing
                </h2>
              </div>
              <ul className="space-y-2 text-[13px] text-gcal-textMuted leading-relaxed list-disc pl-5">
                <li>
                  <strong className="text-gcal-text font-medium">Google OAuth:</strong>{' '}
                  Google is contacted only when you click{' '}
                  <em>Continue with Google</em> (or <em>Sync photo</em>). Dayroll requests
                  only <code className="text-[12px]">openid email profile</code> scopes to
                  identify your account, display name, verified email, and optional
                  profile photo.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    No ads or tracking:
                  </strong>{' '}
                  Dayroll displays no ads, loads no third-party analytics or tracking
                  scripts, and never sells or shares your data with third parties.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">Infrastructure:</strong>{' '}
                  Cloud-synced deployments run on Cloudflare Workers and Cloudflare D1
                  solely to deliver the application and store your optional sync backup.
                  Any JSON or CSV exports you download via Backup &amp; Restore stay on
                  your own device.
                </li>
              </ul>
            </section>

            <section
              id="delete-data"
              className="rounded-[24px] bg-gcal-surface border border-gcal-borderLight shadow-xs p-5 sm:p-7 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
                <h2 className="text-[17px] font-medium text-gcal-text">
                  4. Deleting Your Account &amp; Data
                </h2>
              </div>

              <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-700/60 text-[13px] text-amber-950 dark:text-amber-100 leading-relaxed">
                <strong>Connected with Google?</strong> Clicking{' '}
                <strong>&ldquo;Delete all&rdquo;</strong> in your Google Account
                permissions page revokes Google&apos;s OAuth link on Google&apos;s servers,{' '}
                <strong>
                  but it does not automatically erase attendance data already saved in
                  Dayroll.
                </strong>{' '}
                Use the button below to delete your Dayroll Cloud Account and all stored
                cloud records directly.
              </div>

              <p className="text-[13px] text-gcal-textMuted leading-relaxed">
                Inside Dayroll, open{' '}
                <strong className="text-gcal-text font-medium">
                  Cloud Account &amp; Sync → Delete Cloud Account &amp; Data
                </strong>{' '}
                to permanently delete your account row, synced attendance snapshot, cached
                profile photo, recovery codes, active sessions, and user-specific rate
                limit records from Cloudflare D1. You can also choose whether to erase
                or keep your local offline IndexedDB data on this browser, and export a
                JSON or CSV backup beforehand via <em>Backup &amp; Restore</em>.
              </p>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <a
                  href="/?account=delete"
                  onClick={(e) => handleInternalLinkClick(e, '/?account=delete')}
                  className="h-10 px-4 rounded-2xl bg-red-600 hover:bg-red-700 text-white text-[13px] font-medium inline-flex items-center gap-2 transition-colors"
                >
                  <Trash2 className="w-4 h-4" />
                  <span>Open Cloud Account &amp; Delete Data</span>
                </a>
                <a
                  href="/"
                  onClick={(e) => handleInternalLinkClick(e, '/')}
                  className="h-10 px-4 rounded-2xl border border-gcal-border bg-gcal-shell hover:bg-gcal-hover text-gcal-text text-[13px] font-medium inline-flex items-center gap-2 transition-colors"
                >
                  <span>Return to Dayroll</span>
                </a>
              </div>
            </section>
          </>
        ) : (
          <>
            <section className="rounded-[24px] bg-gcal-surface border border-gcal-borderLight shadow-xs p-5 sm:p-7 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gcal-blueTint/60 text-gcal-blue text-[11px] font-medium">
                  <FileText className="w-3.5 h-3.5" />
                  <span>Terms of Service</span>
                </span>
                <span className="text-[12px] text-gcal-textSubtle">
                  Last updated: {LAST_UPDATED}
                </span>
              </div>
              <h1 className="text-[24px] sm:text-[28px] font-normal tracking-tight text-gcal-text">
                Dayroll Terms of Service
              </h1>
              <p className="text-[14px] text-gcal-textMuted leading-relaxed">
                By using Dayroll — whether offline in your browser or with an optional
                Cloud Account — you agree to these simple terms.
              </p>
            </section>

            <section className="rounded-[24px] bg-gcal-surface border border-gcal-borderLight shadow-xs p-5 sm:p-7 space-y-4 text-[13px] text-gcal-textMuted leading-relaxed">
              <div className="space-y-1.5">
                <h2 className="text-[16px] font-medium text-gcal-text">
                  1. Purpose &amp; Academic Responsibility
                </h2>
                <p>
                  Dayroll is a personal attendance tracking and scheduling tool. Because
                  institutions calculate attendance rules, medical exemptions, and minimum
                  thresholds differently, Dayroll calculations are informational only —
                  always verify your official academic attendance records with your
                  institution.
                </p>
              </div>

              <div className="space-y-1.5">
                <h2 className="text-[16px] font-medium text-gcal-text">
                  2. Your Content &amp; Backups
                </h2>
                <p>
                  You retain full ownership of all attendance schedules, notes, and
                  backups you create. You may export your data in JSON or CSV format at any
                  time via Backup &amp; Restore, and we recommend keeping periodic
                  exports for critical academic records.
                </p>
              </div>

              <div className="space-y-1.5">
                <h2 className="text-[16px] font-medium text-gcal-text">
                  3. Accounts &amp; Acceptable Use
                </h2>
                <p>
                  If you create a Cloud Account, you are responsible for keeping your
                  password, 10 recovery codes, and signed-in devices secure. You agree not
                  to abuse, disrupt, overload, scrape, or attempt to bypass authentication,
                  payload limits, or rate-limiting controls.
                </p>
              </div>

              <div className="space-y-1.5">
                <h2 className="text-[16px] font-medium text-gcal-text">
                  4. Availability &amp; Disclaimer
                </h2>
                <p>
                  Dayroll is provided &ldquo;as is&rdquo; on a best-effort basis without
                  warranties of uninterrupted availability or fitness for a particular
                  purpose. You may stop using Dayroll or permanently delete your Cloud
                  Account and synced data at any time.
                </p>
              </div>

              <div className="pt-2 flex flex-wrap items-center gap-2.5">
                <a
                  href="/privacy"
                  onClick={(e) => handleInternalLinkClick(e, '/privacy')}
                  className="h-9 px-3.5 rounded-full border border-gcal-border bg-gcal-shell hover:bg-gcal-hover text-gcal-text text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-gcal-blue" />
                  <span>Read Privacy Policy</span>
                </a>
                <a
                  href="/?account=delete"
                  onClick={(e) => handleInternalLinkClick(e, '/?account=delete')}
                  className="h-9 px-3.5 rounded-full border border-red-200 dark:border-red-800/60 bg-red-50/70 dark:bg-red-950/30 hover:bg-red-100/80 dark:hover:bg-red-950/50 text-red-700 dark:text-red-300 text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Cloud Account &amp; Data</span>
                </a>
              </div>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
