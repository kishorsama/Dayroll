import { describe, expect, it } from 'vitest';
import { version as PACKAGE_VERSION } from '../../package.json';
import {
  APP_VERSION,
  APP_VERSION_LABEL,
  buildAppVersionInfo,
  formatVersionBadge,
  formatVersionClipboardText,
  formatVersionDetailLine,
  formatVersionSummary,
  getAppEnvironmentLabel,
} from './appVersion';

describe('appVersion helpers', () => {
  it('matches package.json version by default', () => {
    expect(APP_VERSION).toBe(PACKAGE_VERSION);
    expect(APP_VERSION_LABEL).toBe(`v${PACKAGE_VERSION}`);
  });

  it('normalizes version badges and optional commit hashes', () => {
    expect(formatVersionBadge('1.2.3')).toBe('v1.2.3');
    expect(formatVersionBadge('v1.2.3')).toBe('v1.2.3');
    expect(formatVersionBadge('')).toBe('v0.0.0');

    expect(formatVersionSummary('1.2.3', 'abc1234')).toBe('v1.2.3 (abc1234)');
    expect(formatVersionSummary('1.2.3', '')).toBe('v1.2.3');
  });

  it('builds environment-specific labels and clipboard summaries', () => {
    const info = buildAppVersionInfo({
      version: '2.1.0',
      commit: '62df9f6',
      buildDate: '2026-12-19',
    });

    expect(getAppEnvironmentLabel({ isStandalone: true, isMobile: true })).toBe(
      'Installed app · Mobile'
    );
    expect(getAppEnvironmentLabel({ isStandalone: false, isMobile: false })).toBe(
      'Web browser · Desktop'
    );

    expect(
      formatVersionDetailLine(info, { isStandalone: true, isMobile: true })
    ).toBe('Build 62df9f6 · 2026-12-19 · Installed app · Mobile');

    expect(
      formatVersionClipboardText(info, { isStandalone: false, isMobile: false })
    ).toBe('Dayroll v2.1.0 (62df9f6) · Build 62df9f6 · 2026-12-19 · Web browser · Desktop');
  });
});

