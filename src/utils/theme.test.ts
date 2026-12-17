import { describe, expect, it, vi } from 'vitest';
import {
  applyThemeToDocument,
  DARK_THEME_COLOR,
  isValidThemePreference,
  LIGHT_THEME_COLOR,
  readStoredThemePreference,
  resolveTheme,
  THEME_STORAGE_KEY,
} from './theme';

describe('theme utilities', () => {
  it('resolves explicit and system preferences accurately', () => {
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('validates theme preference values', () => {
    expect(isValidThemePreference('light')).toBe(true);
    expect(isValidThemePreference('dark')).toBe(true);
    expect(isValidThemePreference('system')).toBe(true);
    expect(isValidThemePreference('auto')).toBe(false);
    expect(isValidThemePreference(null)).toBe(false);
  });

  it('reads stored theme preference safely and defaults to system', () => {
    const memStorage = (val: string | null) => ({
      getItem: (key: string) => (key === THEME_STORAGE_KEY ? val : null),
    });

    expect(readStoredThemePreference(memStorage('dark'))).toBe('dark');
    expect(readStoredThemePreference(memStorage('light'))).toBe('light');
    expect(readStoredThemePreference(memStorage('invalid'))).toBe('system');
    expect(readStoredThemePreference(memStorage(null))).toBe('system');
  });

  it('updates all theme-color meta tags cleanly for system and manual overrides', () => {
    const createMeta = (attrs: Record<string, string>) => ({
      attrs: { ...attrs },
      getAttribute(name: string) {
        return this.attrs[name] ?? null;
      },
      setAttribute(name: string, val: string) {
        this.attrs[name] = val;
      },
    });

    const lightMeta = createMeta({
      name: 'theme-color',
      content: LIGHT_THEME_COLOR,
      media: '(prefers-color-scheme: light)',
    });
    const darkMeta = createMeta({
      name: 'theme-color',
      content: DARK_THEME_COLOR,
      media: '(prefers-color-scheme: dark)',
    });
    const schemeMeta = createMeta({
      name: 'color-scheme',
      content: 'light dark',
    });
    const classes = new Set<string>();
    const fakeDocument = {
      documentElement: {
        classList: {
          toggle(cls: string, force?: boolean) {
            if (force) classes.add(cls);
            else classes.delete(cls);
            return force ?? false;
          },
        },
        style: {
          colorScheme: '',
          backgroundColor: '',
        },
      },
      querySelectorAll(selector: string) {
        return selector === 'meta[name="theme-color"]' ? [lightMeta, darkMeta] : [];
      },
      querySelector(selector: string) {
        return selector === 'meta[name="color-scheme"]' ? schemeMeta : null;
      },
    };

    vi.stubGlobal('document', fakeDocument);
    try {
      applyThemeToDocument('light', 'light');
      expect(lightMeta.attrs.content).toBe(LIGHT_THEME_COLOR);
      expect(darkMeta.attrs.content).toBe(LIGHT_THEME_COLOR);
      expect(schemeMeta.attrs.content).toBe('light');

      applyThemeToDocument('dark', 'system');
      expect(lightMeta.attrs.content).toBe(LIGHT_THEME_COLOR);
      expect(darkMeta.attrs.content).toBe(DARK_THEME_COLOR);
      expect(fakeDocument.documentElement.style.backgroundColor).toBe(DARK_THEME_COLOR);
      expect(schemeMeta.attrs.content).toBe('dark');
      expect(classes.has('dark')).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

