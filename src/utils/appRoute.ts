import { formatRoomCode, normalizeRoomCode } from './rooms';

export type AppRoute = 'app' | 'privacy' | 'terms' | 'invite';

export const APP_NAVIGATE_EVENT = 'dayroll:navigate';

export function parseInviteCodeFromPath(pathname: string): string | null {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  const match = /^\/invite\/([a-zA-Z0-9-]+)$/.exec(normalized);
  if (!match) return null;
  const clean = normalizeRoomCode(match[1]);
  if (clean.length < 6 || clean.length > 16) return null;
  return clean;
}

export function buildRoomInvitePath(code: string): string {
  const formatted = formatRoomCode(code);
  return `/invite/${encodeURIComponent(formatted)}`;
}

export function buildRoomInviteUrl(code: string, origin?: string): string {
  const path = buildRoomInvitePath(code);
  const resolvedOrigin =
    origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  return resolvedOrigin ? `${resolvedOrigin}${path}` : path;
}

export function resolveAppRoute(pathname: string): AppRoute {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/privacy') return 'privacy';
  if (normalized === '/terms') return 'terms';
  if (parseInviteCodeFromPath(normalized)) return 'invite';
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
