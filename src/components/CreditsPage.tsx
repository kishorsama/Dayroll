import { useEffect } from 'react';
import {
  ArrowLeft,
  ExternalLink,
  Heart,
  Laptop,
  Moon,
  Smartphone,
  Sun,
} from 'lucide-react';
import { handleInternalLinkClick } from '../utils/appRoute';
import { isMobilePlatform } from '../utils/pwaInstall';
import { useTheme, type ThemePreference } from '../utils/theme';

interface Contributor {
  name: string;
  handle: string;
  githubUrl: string;
  role: string;
  description: string;
}

const CONTRIBUTORS: readonly Contributor[] = [
  {
    name: 'Adarsh',
    handle: '@adarsh456',
    githubUrl: 'https://github.com/adarsh456',
    role: 'AI Credits, Early Feedback & Testing',
    description:
      'Provided AI credits that helped build and ship Dayroll, shared early-stage feedback, and helped test the app across different stages of development.',
  },
  {
    name: 'Omkar',
    handle: '@omkar-90',
    githubUrl: 'https://github.com/omkar-90',
    role: 'AI Credits, Early Feedback & Testing',
    description:
      'Provided AI credits that helped build and ship Dayroll, shared early-stage feedback, and helped test the app across different stages of development.',
  },
  {
    name: 'Jitu',
    handle: '@Jitendra-Baravkar',
    githubUrl: 'https://github.com/Jitendra-Baravkar',
    role: 'Feedback, Testing & Feature Ideas',
    description:
      'Shared comprehensive feedback throughout development, proposed the idea for Rooms & Clubs, and helped test the app across different stages.',
  },
];

export function CreditsPage() {
  const { preference, isDark, setThemePreference, toggleTheme } = useTheme();

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = 'Credits — Dayroll';
    }
    if (typeof window !== 'undefined') {
      window.scrollTo(0, 0);
    }
  }, []);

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
        <section className="rounded-[24px] bg-gcal-surface border border-gcal-borderLight shadow-xs p-5 sm:p-7 space-y-3">
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gcal-blueTint/60 text-gcal-blue text-[11px] font-medium">
            <Heart className="w-3.5 h-3.5" />
            <span>Credits</span>
          </span>
          <h1 className="text-[24px] sm:text-[28px] font-normal tracking-tight text-gcal-text">
            Credits
          </h1>
          <p className="text-[14px] text-gcal-textMuted leading-relaxed">
            Thank you to everyone who helped make Dayroll possible.
          </p>
        </section>

        <section className="rounded-[24px] bg-gcal-surface border border-gcal-borderLight shadow-xs p-5 sm:p-7 space-y-4">
          <h2 className="text-[16px] font-medium text-gcal-text">
            Contributors &amp; Supporters
          </h2>

          <div className="space-y-3">
            {CONTRIBUTORS.map((person) => (
              <div
                key={person.handle}
                className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
                    <span className="text-[15px] font-medium text-gcal-text">
                      {person.name}
                    </span>
                    <a
                      href={person.githubUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[12.5px] font-mono text-gcal-blue hover:underline"
                    >
                      <span>{person.handle}</span>
                      <ExternalLink className="w-3 h-3 shrink-0" />
                    </a>
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full bg-gcal-blueTint/55 text-gcal-blue text-[11px] font-medium">
                    {person.role}
                  </span>
                </div>
                <p className="text-[13px] text-gcal-textMuted leading-relaxed">
                  {person.description}
                </p>
              </div>
            ))}
          </div>
        </section>

        <p className="px-2 text-[12.5px] text-gcal-textSubtle text-center leading-relaxed">
          Have feedback or an idea to help improve Dayroll? You can send it anytime from{' '}
          <strong className="font-medium text-gcal-textMuted">
            App &amp; Support → Send Feedback
          </strong>
          .
        </p>
      </main>
    </div>
  );
}

export default CreditsPage;

