import { useSyncExternalStore } from 'react';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt: () => Promise<void>;
}

export type PwaInstallPlatform =
  | 'ios-safari'
  | 'ios-browser'
  | 'macos-safari'
  | 'android-firefox'
  | 'android-chromium'
  | 'desktop-chromium'
  | 'desktop-other';

export const PWA_INSTALL_DISMISSED_AT_KEY = 'dayroll_pwa_install_dismissed_at';
export const PWA_INSTALL_SNOOZE_MS = 7 * 24 * 60 * 60 * 1000;
export const PWA_INSTALL_INITIAL_DELAY_MS = 2500;
export const PWA_INSTALL_UNBLOCK_DELAY_MS = 600;

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    const standaloneModes = [
      '(display-mode: standalone)',
      '(display-mode: minimal-ui)',
      '(display-mode: window-controls-overlay)',
    ];
    for (const query of standaloneModes) {
      if (window.matchMedia(query).matches) {
        return true;
      }
    }
  }
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav?.standalone === true) {
    return true;
  }
  if (
    typeof document !== 'undefined' &&
    typeof document.referrer === 'string' &&
    document.referrer.startsWith('android-app://')
  ) {
    return true;
  }
  return false;
}

export function detectInstallPlatform(
  userAgent?: string,
  maxTouchPoints?: number
): PwaInstallPlatform {
  const ua =
    userAgent !== undefined
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : '';
  const touchPoints =
    maxTouchPoints !== undefined
      ? maxTouchPoints
      : typeof navigator !== 'undefined'
        ? navigator.maxTouchPoints || 0
        : 0;

  const isIosDevice =
    /iPad|iPhone|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1);

  if (isIosDevice) {
    const isThirdPartyIosBrowser =
      /CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|GSA\//i.test(ua);
    if (!isThirdPartyIosBrowser && /Safari/i.test(ua)) {
      return 'ios-safari';
    }
    return 'ios-browser';
  }

  if (/Android/i.test(ua)) {
    if (/Firefox|FxiOS/i.test(ua)) {
      return 'android-firefox';
    }
    return 'android-chromium';
  }

  const isMacSafari =
    /Macintosh/i.test(ua) &&
    /Safari/i.test(ua) &&
    !/Chrome|Chromium|Edg|OPR|Firefox|Brave/i.test(ua);
  if (isMacSafari) {
    return 'macos-safari';
  }

  if (/Chrome|Chromium|Edg|OPR|Brave/i.test(ua) && !/Firefox/i.test(ua)) {
    return 'desktop-chromium';
  }

  return 'desktop-other';
}

export function isMobilePlatform(
  platform: PwaInstallPlatform = detectInstallPlatform()
): boolean {
  return (
    platform === 'ios-safari' ||
    platform === 'ios-browser' ||
    platform === 'android-firefox' ||
    platform === 'android-chromium'
  );
}

export function readInstallPromptDismissedAt(
  storage?: Pick<Storage, 'getItem'> | null
): number | null {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof localStorage !== 'undefined'
          ? localStorage
          : null;
    const raw = target?.getItem(PWA_INSTALL_DISMISSED_AT_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function writeInstallPromptDismissedAt(
  timestampMs: number | null,
  storage?: Pick<Storage, 'setItem' | 'removeItem'> | null
): void {
  try {
    const target =
      storage !== undefined
        ? storage
        : typeof localStorage !== 'undefined'
          ? localStorage
          : null;
    if (!target) return;
    if (timestampMs === null) {
      target.removeItem(PWA_INSTALL_DISMISSED_AT_KEY);
    } else {
      target.setItem(PWA_INSTALL_DISMISSED_AT_KEY, String(timestampMs));
    }
  } catch {
    // Ignore storage errors (e.g. private browsing)
  }
}

export interface AutoInstallBannerContext {
  isStandalone: boolean;
  installedInSession: boolean;
  hasNativePrompt: boolean;
  platform: PwaInstallPlatform;
  dismissedAtMs: number | null;
  nowMs: number;
  snoozeMs?: number;
  isBlockedByUi: boolean;
  delayElapsed: boolean;
}

/**
 * Determines whether the non-blocking PWA install notification banner should be
 * shown automatically without interrupting onboarding or active dialogs.
 */
export function shouldAutoShowInstallBanner(ctx: AutoInstallBannerContext): boolean {
  if (ctx.isStandalone || ctx.installedInSession) {
    return false;
  }
  if (ctx.isBlockedByUi || !ctx.delayElapsed) {
    return false;
  }
  const snoozeMs = ctx.snoozeMs ?? PWA_INSTALL_SNOOZE_MS;
  if (ctx.dismissedAtMs !== null && ctx.nowMs - ctx.dismissedAtMs < snoozeMs) {
    return false;
  }
  if (ctx.hasNativePrompt) {
    return true;
  }
  return (
    ctx.platform === 'ios-safari' ||
    ctx.platform === 'ios-browser' ||
    ctx.platform === 'android-firefox'
  );
}

export function canOfferManualInstall(
  platform: PwaInstallPlatform,
  hasNativePrompt: boolean,
  isStandalone: boolean,
  installedInSession: boolean
): boolean {
  if (isStandalone || installedInSession) {
    return false;
  }
  return hasNativePrompt || platform !== 'desktop-other';
}

export interface PwaInstallSnapshot {
  isStandalone: boolean;
  installedInSession: boolean;
  hasNativePrompt: boolean;
  prompting: boolean;
  platform: PwaInstallPlatform;
  dismissedAtMs: number | null;
}

let deferredPromptEvent: BeforeInstallPromptEvent | null = null;
let listenersAttached = false;
let detachDisplayModeListener: (() => void) | null = null;
const subscribers = new Set<() => void>();

let currentSnapshot: PwaInstallSnapshot = {
  isStandalone: isStandalonePwa(),
  installedInSession: false,
  hasNativePrompt: false,
  prompting: false,
  platform: detectInstallPlatform(),
  dismissedAtMs: readInstallPromptDismissedAt(),
};

function emitChange(): void {
  for (const listener of subscribers) {
    listener();
  }
}

function updateSnapshot(patch: Partial<PwaInstallSnapshot>): void {
  const next: PwaInstallSnapshot = { ...currentSnapshot, ...patch };
  if (
    next.isStandalone === currentSnapshot.isStandalone &&
    next.installedInSession === currentSnapshot.installedInSession &&
    next.hasNativePrompt === currentSnapshot.hasNativePrompt &&
    next.prompting === currentSnapshot.prompting &&
    next.platform === currentSnapshot.platform &&
    next.dismissedAtMs === currentSnapshot.dismissedAtMs
  ) {
    return;
  }
  currentSnapshot = next;
  emitChange();
}

function onBeforeInstallPrompt(ev: Event): void {
  const promptEvent = ev as BeforeInstallPromptEvent;
  if (typeof promptEvent.prompt !== 'function') {
    return;
  }
  promptEvent.preventDefault();
  deferredPromptEvent = promptEvent;
  updateSnapshot({
    hasNativePrompt: true,
    isStandalone: isStandalonePwa(),
  });
}

function onAppInstalled(): void {
  deferredPromptEvent = null;
  writeInstallPromptDismissedAt(null);
  updateSnapshot({
    hasNativePrompt: false,
    installedInSession: true,
    prompting: false,
    dismissedAtMs: null,
    isStandalone: isStandalonePwa(),
  });
}

function onDisplayModeChange(): void {
  updateSnapshot({ isStandalone: isStandalonePwa() });
}

function onStorageChange(e: StorageEvent): void {
  if (e.key === PWA_INSTALL_DISMISSED_AT_KEY || e.key === null) {
    updateSnapshot({ dismissedAtMs: readInstallPromptDismissedAt() });
  }
}

export function ensurePwaInstallListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;

  window.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  window.addEventListener('appinstalled', onAppInstalled);
  window.addEventListener('storage', onStorageChange);

  if (typeof window.matchMedia === 'function') {
    const media = window.matchMedia('(display-mode: standalone)');
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', onDisplayModeChange);
      detachDisplayModeListener = () =>
        media.removeEventListener('change', onDisplayModeChange);
    } else if (typeof media.addListener === 'function') {
      media.addListener(onDisplayModeChange);
      detachDisplayModeListener = () =>
        media.removeListener(onDisplayModeChange);
    }
  }
}

export function initPwaInstallMonitor(): void {
  ensurePwaInstallListeners();
  updateSnapshot({
    isStandalone: isStandalonePwa(),
    platform: detectInstallPlatform(),
    dismissedAtMs: readInstallPromptDismissedAt(),
  });
}

export async function triggerNativeInstallPrompt(): Promise<
  'accepted' | 'dismissed' | 'unavailable'
> {
  const promptEvent = deferredPromptEvent;
  if (!promptEvent) {
    return 'unavailable';
  }
  deferredPromptEvent = null;
  updateSnapshot({ hasNativePrompt: false, prompting: true });

  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    if (choice.outcome === 'accepted') {
      writeInstallPromptDismissedAt(null);
      updateSnapshot({
        installedInSession: true,
        prompting: false,
        dismissedAtMs: null,
      });
      return 'accepted';
    }
    const now = Date.now();
    writeInstallPromptDismissedAt(now);
    updateSnapshot({ prompting: false, dismissedAtMs: now });
    return 'dismissed';
  } catch {
    updateSnapshot({ prompting: false });
    return 'unavailable';
  }
}

export function dismissInstallPrompt(nowMs = Date.now()): void {
  writeInstallPromptDismissedAt(nowMs);
  updateSnapshot({ dismissedAtMs: nowMs });
}

function subscribe(listener: () => void): () => void {
  ensurePwaInstallListeners();
  subscribers.add(listener);
  return () => {
    subscribers.delete(listener);
  };
}

function getSnapshot(): PwaInstallSnapshot {
  ensurePwaInstallListeners();
  return currentSnapshot;
}

export function usePwaInstall() {
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  const canManualInstall = canOfferManualInstall(
    snapshot.platform,
    snapshot.hasNativePrompt,
    snapshot.isStandalone,
    snapshot.installedInSession
  );
  return {
    ...snapshot,
    canManualInstall,
    triggerNativeInstallPrompt,
    dismissInstallPrompt,
  };
}

export function resetPwaInstallForTests(): void {
  if (typeof window !== 'undefined' && listenersAttached) {
    window.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
    window.removeEventListener('appinstalled', onAppInstalled);
    window.removeEventListener('storage', onStorageChange);
    detachDisplayModeListener?.();
    detachDisplayModeListener = null;
    listenersAttached = false;
  }
  deferredPromptEvent = null;
  currentSnapshot = {
    isStandalone: isStandalonePwa(),
    installedInSession: false,
    hasNativePrompt: false,
    prompting: false,
    platform: detectInstallPlatform(),
    dismissedAtMs: readInstallPromptDismissedAt(),
  };
  emitChange();
}
