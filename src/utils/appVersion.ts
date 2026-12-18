import { version as PACKAGE_VERSION } from '../../package.json';

export interface AppVersionInfo {
  version: string;
  shortLabel: string;
  commit: string;
  buildDate: string;
  fullLabel: string;
}

export interface AppEnvironmentContext {
  isStandalone: boolean;
  isMobile: boolean;
}

/** Formats a raw version string as a display badge (e.g. `v1.0.0`). */
export function formatVersionBadge(rawVersion: string): string {
  const cleaned = rawVersion.trim().replace(/^v+/i, '');
  return cleaned ? `v${cleaned}` : 'v0.0.0';
}

/** Formats a concise version + optional commit summary (e.g. `v1.0.0 (62df9f6)`). */
export function formatVersionSummary(
  version: string,
  commit = ''
): string {
  const badge = formatVersionBadge(version);
  const cleanCommit = commit.trim();
  return cleanCommit ? `${badge} (${cleanCommit})` : badge;
}

/** Builds a normalized AppVersionInfo snapshot from build metadata or overrides. */
export function buildAppVersionInfo(options?: {
  version?: string;
  commit?: string;
  buildDate?: string;
}): AppVersionInfo {
  const rawVersion =
    options?.version !== undefined
      ? options.version
      : typeof __APP_VERSION__ === 'string' && __APP_VERSION__.trim()
        ? __APP_VERSION__.trim()
        : PACKAGE_VERSION;
  const version = rawVersion.trim().replace(/^v+/i, '') || '0.0.0';
  const commit =
    options?.commit !== undefined
      ? options.commit.trim()
      : typeof __APP_COMMIT__ === 'string'
        ? __APP_COMMIT__.trim()
        : '';
  const buildDate =
    options?.buildDate !== undefined
      ? options.buildDate.trim()
      : typeof __APP_BUILD_DATE__ === 'string'
        ? __APP_BUILD_DATE__.trim()
        : '';

  return {
    version,
    shortLabel: formatVersionBadge(version),
    commit,
    buildDate,
    fullLabel: formatVersionSummary(version, commit),
  };
}

/** Describes the current host runtime in plain user-facing wording. */
export function getAppEnvironmentLabel(env: AppEnvironmentContext): string {
  const surface = env.isStandalone ? 'Installed app' : 'Web browser';
  const device = env.isMobile ? 'Mobile' : 'Desktop';
  return `${surface} · ${device}`;
}

/** Formats a complete multi-part detail line for the App & Support card and clipboard copy. */
export function formatVersionDetailLine(
  info: AppVersionInfo,
  env: AppEnvironmentContext
): string {
  const parts: string[] = [];
  if (info.commit) {
    parts.push(`Build ${info.commit}`);
  }
  if (info.buildDate) {
    parts.push(info.buildDate);
  }
  parts.push(getAppEnvironmentLabel(env));
  return parts.join(' · ');
}

/** Formats a single-line summary string suitable for copying to clipboard or feedback reports. */
export function formatVersionClipboardText(
  info: AppVersionInfo,
  env: AppEnvironmentContext
): string {
  const detail = formatVersionDetailLine(info, env);
  return detail ? `Dayroll ${info.fullLabel} · ${detail}` : `Dayroll ${info.fullLabel}`;
}

export const APP_VERSION_INFO = buildAppVersionInfo();
export const APP_VERSION = APP_VERSION_INFO.version;
export const APP_VERSION_LABEL = APP_VERSION_INFO.shortLabel;
export const APP_COMMIT = APP_VERSION_INFO.commit;
export const APP_BUILD_DATE = APP_VERSION_INFO.buildDate;
export const APP_VERSION_SUMMARY = APP_VERSION_INFO.fullLabel;

