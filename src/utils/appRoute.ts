export type AppRoute = 'app' | 'privacy' | 'terms';

export const APP_NAVIGATE_EVENT = 'dayroll:navigate';

export function resolveAppRoute(pathname: string): AppRoute {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (normalized === '/privacy') return 'privacy';
  if (normalized === '/terms') return 'terms';
  return 'app';
}

export function hasDeleteAccountIntent(search: string): boolean {
  try {
    return new URLSearchParams(search).get('account') === 'delete';
  } catch {
    return false;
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

