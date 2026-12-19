import { formatRoomCode, normalizeRoomCode } from './rooms';

export type AppRoute = 'app' | 'privacy' | 'terms' | 'credits' | 'invite' | 'share';

export const APP_NAVIGATE_EVENT = 'dayroll:navigate';

function parsePrefixedCodeFromPath(pathname: string, prefix: 'invite' | 'share'): string | null {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  const match = new RegExp(`^/${prefix}/([a-zA-Z0-9-]+)$`).exec(normalized);
  if (!match) return null;
  const clean = normalizeRoomCode(match[1]);
  if (clean.length < 6 || clean.length > 16) return null;
  return clean;
}

function buildPrefixedCodePath(prefix: 'invite' | 'share', code: string): string {
  const formatted = formatRoomCode(code);
  return `/${prefix}/${encodeURIComponent(formatted)}`;
}

function buildPrefixedCodeUrl(
  prefix: 'invite' | 'share',
  code: string,
  origin?: string
): string {
  const path = buildPrefixedCodePath(prefix, code);
  const resolvedOrigin =
    origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  return resolvedOrigin ? `${resolvedOrigin}${path}` : path;
}

export function parseInviteCodeFromPath(pathname: string): string | null {
  return parsePrefixedCodeFromPath(pathname, 'invite');
}

export function buildRoomInvitePath(code: string): string {
  return buildPrefixedCodePath('invite', code);
}

export function buildRoomInviteUrl(code: string, origin?: string): string {
  return buildPrefixedCodeUrl('invite', code, origin);
}

export function parseShareCodeFromPath(pathname: string): string | null {
  return parsePrefixedCodeFromPath(pathname, 'share');
}

export function buildSharePath(code: string): string {
  return buildPrefixedCodePath('share', code);
}

export function buildShareUrl(code: string, origin?: string): string {
  return buildPrefixedCodeUrl('share', code, origin);
}

export function resolveAppRoute(pathname: string): AppRoute {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/privacy') return 'privacy';
  if (normalized === '/terms') return 'terms';
  if (normalized === '/credits') return 'credits';
  if (parseInviteCodeFromPath(normalized)) return 'invite';
  if (parseShareCodeFromPath(normalized)) return 'share';
  return 'app';
}

export function hasDeleteAccountIntent(search: string): boolean {
  try {
    return new URLSearchParams(search).get('account') === 'delete';
  } catch {
    return false;
  }
}

export function getRoomOpenIntent(search: string): string | null {
  try {
    const raw = new URLSearchParams(search).get('room')?.trim() ?? '';
    return raw && raw.length <= 128 ? raw : null;
  } catch {
    return null;
  }
}

export function navigateApp(to: string): void {
  if (typeof window === 'undefined') return;
  const target = new URL(to, window.location.origin);
  const nextUrl = target.pathname + target.search + target.hash;
  const currentUrl =
    window.location.pathname + window.location.search + window.location.hash;
  if (nextUrl !== currentUrl) {
    window.history.pushState({}, '', nextUrl);
  }
  window.dispatchEvent(new CustomEvent(APP_NAVIGATE_EVENT));
}

export function handleInternalLinkClick(
  e: React.MouseEvent<HTMLAnchorElement>,
  to: string
): void {
  if (
    e.defaultPrevented ||
    e.button !== 0 ||
    e.metaKey ||
    e.ctrlKey ||
    e.shiftKey ||
    e.altKey
  ) {
    return;
  }
  e.preventDefault();
  navigateApp(to);
}
