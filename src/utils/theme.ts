import { useSyncExternalStore } from 'react';

export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'attendance_theme_preference';
export const LIGHT_THEME_COLOR = '#f8fafd';
export const DARK_THEME_COLOR = '#131314';

export function isValidThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean
): ResolvedTheme {
  if (preference === 'dark') return 'dark';
  if (preference === 'light') return 'light';
  return systemPrefersDark ? 'dark' : 'light';
}

export function readStoredThemePreference(
  storage?: Pick<Storage, 'getItem'> | null
): ThemePreference {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof window !== 'undefined'
          ? window.localStorage
          : null;
    const raw = target?.getItem(THEME_STORAGE_KEY);
    return isValidThemePreference(raw) ? raw : 'system';
  } catch {
    return 'system';
  }
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function applyThemeToDocument(
  resolved: ResolvedTheme,
  preference?: ThemePreference
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', resolved === 'dark');
  root.classList.toggle('light', resolved === 'light');
  root.style.colorScheme = resolved;
  const themeColor =
    resolved === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR;
  root.style.backgroundColor = themeColor;
  const themeMetas = document.querySelectorAll('meta[name="theme-color"]');
  themeMetas.forEach((meta) => {
    const media = meta.getAttribute('media');
    if (preference === 'system' && media) {
      if (media.includes('dark')) {
        meta.setAttribute('content', DARK_THEME_COLOR);
        return;
      }
      if (media.includes('light')) {
        meta.setAttribute('content', LIGHT_THEME_COLOR);
        return;
      }
    }
    meta.setAttribute('content', themeColor);
  });
  const schemeMeta = document.querySelector('meta[name="color-scheme"]');
  if (schemeMeta) {
    schemeMeta.setAttribute('content', resolved);
  }
}

interface ThemeSnapshot {
  preference: ThemePreference;
  resolvedTheme: ResolvedTheme;
}

let currentSnapshot: ThemeSnapshot = {
  preference: readStoredThemePreference(),
  resolvedTheme: resolveTheme(readStoredThemePreference(), getSystemPrefersDark()),
};

const listeners = new Set<() => void>();
let listenersAttached = false;

function refreshSnapshot(): void {
  const preference = readStoredThemePreference();
  const resolvedTheme = resolveTheme(preference, getSystemPrefersDark());
  applyThemeToDocument(resolvedTheme, preference);
  if (
    currentSnapshot.preference !== preference ||
    currentSnapshot.resolvedTheme !== resolvedTheme
  ) {
    currentSnapshot = { preference, resolvedTheme };
    for (const listener of listeners) {
      listener();
    }
  }
}

function ensureGlobalListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;
  applyThemeToDocument(currentSnapshot.resolvedTheme, currentSnapshot.preference);

  if (typeof window.matchMedia === 'function') {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onMediaChange = () => refreshSnapshot();
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onMediaChange);
    } else if (typeof media.addListener === 'function') {
      media.addListener(onMediaChange);
    }
  }

  window.addEventListener('storage', (e) => {
    if (e.key === THEME_STORAGE_KEY || e.key === null) {
      refreshSnapshot();
    }
  });
}

export function setThemePreference(preference: ThemePreference): void {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      if (preference === 'system') {
        window.localStorage.removeItem(THEME_STORAGE_KEY);
      } else {
        window.localStorage.setItem(THEME_STORAGE_KEY, preference);
      }
    }
  } catch {
    // Ignore storage quota/privacy-mode errors; still update active session theme.
  }

  const resolvedTheme = resolveTheme(preference, getSystemPrefersDark());
  applyThemeToDocument(resolvedTheme, preference);
  currentSnapshot = { preference, resolvedTheme };
  for (const listener of listeners) {
    listener();
  }
}

export function toggleTheme(): ResolvedTheme {
  const next: ResolvedTheme =
    currentSnapshot.resolvedTheme === 'dark' ? 'light' : 'dark';
  setThemePreference(next);
  return next;
}

function subscribe(listener: () => void): () => void {
  ensureGlobalListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ThemeSnapshot {
  ensureGlobalListeners();
  return currentSnapshot;
}

export function useTheme() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return {
    preference: snapshot.preference,
    resolvedTheme: snapshot.resolvedTheme,
    isDark: snapshot.resolvedTheme === 'dark',
    setThemePreference,
    toggleTheme,
  };
}

