import { describe, expect, it } from 'vitest';
import {
  isValidThemePreference,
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
});

