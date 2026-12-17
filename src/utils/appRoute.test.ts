import { describe, expect, it } from 'vitest';
import { hasDeleteAccountIntent, resolveAppRoute } from './appRoute';

describe('appRoute helpers', () => {
  it('resolves /, /privacy, and /terms routes with optional trailing slashes', () => {
    expect(resolveAppRoute('/')).toBe('app');
    expect(resolveAppRoute('/index.html')).toBe('app');
    expect(resolveAppRoute('/privacy')).toBe('privacy');
    expect(resolveAppRoute('/privacy/')).toBe('privacy');
    expect(resolveAppRoute('/terms')).toBe('terms');
    expect(resolveAppRoute('/terms/')).toBe('terms');
    expect(resolveAppRoute('/unknown')).toBe('app');
  });

  it('detects account=delete query intent', () => {
    expect(hasDeleteAccountIntent('?account=delete')).toBe(true);
    expect(hasDeleteAccountIntent('?foo=bar&account=delete')).toBe(true);
    expect(hasDeleteAccountIntent('?account=other')).toBe(false);
    expect(hasDeleteAccountIntent('')).toBe(false);
  });
});

