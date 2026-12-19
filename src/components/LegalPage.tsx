import { useEffect } from 'react';
import {
  ArrowLeft,
  Cloud,
  Database,
  FileText,
  Laptop,
  Lock,
  Moon,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
} from 'lucide-react';
import { handleInternalLinkClick } from '../utils/appRoute';
import { isMobilePlatform } from '../utils/pwaInstall';
import { useTheme, type ThemePreference } from '../utils/theme';

interface LegalPageProps {
  page: 'privacy' | 'terms';
}

const LAST_UPDATED = 'December 19, 2026';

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
                  {
                    id: 'system',
                    label: 'System',
                    Icon: isMobilePlatform() ? Smartphone : Laptop,
                  },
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
                    Attendance &amp; schedule data:
                  </strong>{' '}
                  subjects (names, colors, semester links), attendance statuses, time-slot
                  presets, logged sessions (dates, times, points, optional notes, and
                  repeat schedules), semesters, and app preferences (timeline hours,
                  target percentage, and week start day) are stored locally in your
                  browser&apos;s offline database.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Display &amp; sync preferences:
                  </strong>{' '}
                  your theme choice (System, Light, or Dark), onboarding dismissal state,
                  and basic sync state (such as whether there are unsynced edits or
                  whether you chose to stay offline) are saved in your browser&apos;s
                  local storage.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Referral attribution:
                  </strong>{' '}
                  if you open Dayroll via a referral or app-share link, the short referral
                  code may be temporarily saved in local storage (
                  <code>dayroll_ref_code</code>) until you sign up, sign in, sign out, or
                  delete your account, and a per-session flag (
                  <code>dayroll_ref_tracked</code>) prevents duplicate visit events.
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
                , Dayroll stores only what is needed to sign you in and sync your
                attendance across devices:
              </p>
              <ul className="space-y-2 text-[13px] text-gcal-textMuted leading-relaxed list-disc pl-5">
                <li>
                  <strong className="text-gcal-text font-medium">
                    Account profile:
                  </strong>{' '}
                  your username, display name, account creation date, a one-way encrypted
                  password (for password accounts), and — if you use Google Sign-In — your
                  verified Google email address, Google account identifier, and optional
                  profile photo.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Synced attendance backup:
                  </strong>{' '}
                  a cloud copy of your subjects, statuses, slot presets, sessions,
                  semesters, and app preferences so your devices stay in sync.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Recovery codes:
                  </strong>{' '}
                  for password accounts, hashed copies of your 10 single-use password
                  reset codes (the readable codes are shown only once when generated).
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Sign-in sessions &amp; security:
                  </strong>{' '}
                  strictly necessary sign-in cookies and active session records to keep
                  you logged in, along with temporary rate-limit checks to protect
                  against repeated failed sign-in, password-reset, or deletion attempts.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Device notification subscriptions (optional):
                  </strong>{' '}
                  if you enable Rooms &amp; Clubs device notifications on a device (up to
                  2 devices per account), Dayroll stores your browser push endpoint and
                  encryption keys (<code>p256dh</code>, <code>auth</code>) so alerts can
                  be delivered for room join requests, acceptances, and declines.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Referral codes &amp; attribution:
                  </strong>{' '}
                  each Cloud Account is assigned a short random referral code for optional
                  app-share links. If you create an account after arriving via a referral
                  link, Dayroll records the referrer&apos;s account ID, referral code, and
                  signup timestamp for aggregate attribution tracking.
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
                  <strong className="text-gcal-text font-medium">Google Sign-In:</strong>{' '}
                  Google is contacted only when you click{' '}
                  <em>Continue with Google</em> (or <em>Sync photo</em>), solely to
                  verify your identity and retrieve your basic profile name, email, and
                  optional profile picture.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">Google Analytics:</strong>{' '}
                  Dayroll uses Google Analytics (GA4) to count visitors, active users,
                  basic page views, device/region summaries, and aggregate acquisition
                  events (including organic vs. referral source, UTM tags, and any
                  referrer&apos;s short referral code as an event parameter and user
                  property). Google Analytics uses cookies and receives sanitized visit
                  URLs (with room invite codes, share codes, and unrelated query/hash
                  values stripped) — never your subjects, attendance logs, notes, or
                  account passwords.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Rooms &amp; Clubs (peer sharing):
                  </strong>{' '}
                  If you choose to create or join a Room and are accepted by its creator,
                  other accepted members in that Room can see your username, display name,
                  optional profile photo, subjects (names, colors, and disable states), and
                  status labels/categories. When another member subscribes to one of your
                  subjects, your matching session dates, times, points, and optional
                  session notes are shared with them as suggestions.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    Browser push notification services:
                  </strong>{' '}
                  when you turn on device notifications, encrypted alert payloads (only the
                  notification title, short message, and room link—never your email or
                  attendance logs) are delivered via your browser vendor&apos;s push relay
                  (such as Google FCM, Mozilla, Apple, or Microsoft). Turning off
                  notifications, signing out, or deleting your account removes the
                  subscription from Dayroll.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">
                    No ads or data selling:
                  </strong>{' '}
                  Dayroll displays no ads and never sells or rents your data to advertisers
                  or third-party brokers; apart from Rooms you explicitly join, your data
                  remains private to your account.
                </li>
                <li>
                  <strong className="text-gcal-text font-medium">Hosting &amp; exports:</strong>{' '}
                  Cloud-synced deployments are hosted on Cloudflare solely to serve the
                  app and store your optional backup. Any JSON or CSV backups you export
                  via <em>Backup &amp; Restore</em> stay directly on your device.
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
                permissions page disconnects Google&apos;s link on Google&apos;s side,{' '}
                <strong>
                  but it does not automatically erase attendance data already saved in
                  Dayroll.
                </strong>{' '}
                Use the button below to delete your Dayroll Cloud Account and all stored
                cloud data directly.
              </div>

              <p className="text-[13px] text-gcal-textMuted leading-relaxed">
                Inside Dayroll, open{' '}
                <strong className="text-gcal-text font-medium">
                  Cloud Account &amp; Sync → Delete Cloud Account &amp; Data
                </strong>{' '}
                to permanently delete your cloud account, synced attendance backup,
                profile photo, recovery codes, and active sessions. You can also choose
                whether to erase or keep your offline copy on this browser, and export a
                JSON or CSV backup beforehand via <em>Backup &amp; Restore</em>.
              </p>

              <p className="text-[13px] text-gcal-textMuted leading-relaxed">
                <strong className="text-gcal-text font-medium">
                  Referral attribution retention:
                </strong>{' '}
                when a referrer deletes their account, the link to their account ID on
                referred accounts is permanently cleared (
                <code>referred_by_user_id</code> is set to null). The historical short
                referral code (<code>referred_by_code</code>) is retained on referred
                accounts solely for aggregate referral attribution and cannot be traced
                back to the deleted account record in Dayroll.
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
