import { describe, expect, it, vi } from 'vitest';
import {
  BACK_NAV_MARKER,
  computeActiveBackLayers,
  createBackNavController,
  EXIT_BACK_GRACE_MS,
  pushViewBackStack,
  type BackLayer,
  type BackNavHistoryAdapter,
} from './mobileBackNav';

function createFakeHistory() {
  const entries: unknown[] = [null];
  let index = 0;
  let onPop: ((state: unknown) => void) | null = null;

  const adapter: BackNavHistoryAdapter = {
    get state() {
      return entries[index];
    },
    pushState(data) {
      entries.splice(index + 1);
      entries.push(data);
      index = entries.length - 1;
    },
    go(delta = 0) {
      const target = Math.max(0, Math.min(entries.length - 1, index + delta));
      index = target;
      onPop?.(entries[index]);
    },
  };

  return {
    adapter,
    setPopHandler(fn: (state: unknown) => void) {
      onPop = fn;
    },
    simulateUserBack(): boolean {
      if (index === 0) return false;
      index -= 1;
      onPop?.(entries[index]);
      return true;
    },
    getIndex: () => index,
    getLength: () => entries.length,
    getCurrentState: () => entries[index],
  };
}

describe('mobileBackNav utilities', () => {
  it('orders dismissible layers from sub-views up to topmost popovers', () => {
    const layers = computeActiveBackLayers({
      viewBackStack: ['month', 'dashboard'],
      sidebarDrawerOpen: true,
      tourOpen: true,
      welcomeOpen: false,
      pwaInstallOpen: true,
      backupOpen: true,
      cloudSyncOpen: true,
      manageOpen: true,
      feedbackOpen: true,
      goToDateOpen: true,
      shortcutsOpen: true,
      monthOverflowOpen: true,
      subjectDetailOpen: true,
      popoverOpen: true,
    });

    expect(layers).toEqual([
      'view:month',
      'view:dashboard',
      'sidebar',
      'tour',
      'pwa-install',
      'backup',
      'cloud-sync',
      'manage',
      'feedback',
      'go-to-date',
      'shortcuts',
      'month-overflow',
      'subject-detail',
      'popover',
    ]);
  });

  it('tracks bounded sub-view history and resets cleanly on grid view', () => {
    let stack = pushViewBackStack([], 'month');
    expect(stack).toEqual(['month']);
    stack = pushViewBackStack(stack, 'dashboard');
    expect(stack).toEqual(['month', 'dashboard']);
    stack = pushViewBackStack(stack, 'month');
    expect(stack).toEqual(['dashboard', 'month']);
    stack = pushViewBackStack(stack, 'grid');
    expect(stack).toEqual([]);
  });

  it('dismisses open overlays, mobile drawer, and sub-views one by one on mobile back', () => {
    const fakeHistory = createFakeHistory();
    let nowMs = 10_000;
    const dismissed: BackLayer[][] = [];
    const onExitPrompt = vi.fn();

    const controller = createBackNavController({
      history: fakeHistory.adapter,
      sessionId: 'sess1',
      now: () => nowMs,
      isUserActivationActive: () => true,
      onDismissLayers: (layers) => dismissed.push(layers),
      onExitPrompt,
    });
    fakeHistory.setPopHandler((state) => controller.handlePopState(state));

    // Initial load does not push unactivated history entries
    controller.sync({ activeLayers: [], exitGuardEnabled: true });
    expect(fakeHistory.getLength()).toBe(1);

    // First user tap arms root exit guard
    controller.noteUserInteraction();
    expect(fakeHistory.getIndex()).toBe(1);
    expect(
      (fakeHistory.getCurrentState() as Record<string, { depth: number }>)[BACK_NAV_MARKER]
        .depth
    ).toBe(1);

    // User opens sub-view -> mobile sidebar -> Settings modal
    controller.sync({
      activeLayers: ['view:month', 'sidebar', 'manage'],
      exitGuardEnabled: true,
    });
    expect(fakeHistory.getIndex()).toBe(4);

    // Back #1 closes Settings modal
    expect(fakeHistory.simulateUserBack()).toBe(true);
    expect(dismissed.at(-1)).toEqual(['manage']);
    controller.sync({ activeLayers: ['view:month', 'sidebar'], exitGuardEnabled: true });
    expect(fakeHistory.getIndex()).toBe(3);

    // Back #2 closes mobile sidebar drawer
    expect(fakeHistory.simulateUserBack()).toBe(true);
    expect(dismissed.at(-1)).toEqual(['sidebar']);
    controller.sync({ activeLayers: ['view:month'], exitGuardEnabled: true });
    expect(fakeHistory.getIndex()).toBe(2);

    // Back #3 returns from Month view to Timeline (grid)
    expect(fakeHistory.simulateUserBack()).toBe(true);
    expect(dismissed.at(-1)).toEqual(['view:month']);
    controller.sync({ activeLayers: [], exitGuardEnabled: true });
    expect(fakeHistory.getIndex()).toBe(1);

    // Back #4 at root shows exit confirmation prompt without leaving app
    expect(fakeHistory.simulateUserBack()).toBe(true);
    expect(onExitPrompt).toHaveBeenCalledTimes(1);
    expect(fakeHistory.getIndex()).toBe(0);

    // Touch within exit grace window does NOT re-arm guard (so 2nd back exits cleanly)
    nowMs += 800;
    controller.noteUserInteraction();
    expect(fakeHistory.getIndex()).toBe(0);
    expect(fakeHistory.simulateUserBack()).toBe(false);

    // After grace window expires, next tap re-arms root exit guard
    nowMs += EXIT_BACK_GRACE_MS;
    controller.noteUserInteraction();
    expect(fakeHistory.getIndex()).toBe(1);
  });

  it('reconciles history cleanly when closed via UI buttons and during rapid reopen', () => {
    const fakeHistory = createFakeHistory();
    let deferredGo: (() => void) | null = null;
    const asyncHistory: BackNavHistoryAdapter = {
      get state() {
        return fakeHistory.adapter.state;
      },
      pushState(data, unused, url) {
        fakeHistory.adapter.pushState(data, unused, url);
      },
      go(delta) {
        deferredGo = () => fakeHistory.adapter.go(delta);
      },
    };
    const onDismissLayers = vi.fn();

    const controller = createBackNavController({
      history: asyncHistory,
      sessionId: 'sess2',
      isUserActivationActive: () => true,
      onDismissLayers,
      onExitPrompt: vi.fn(),
    });
    fakeHistory.setPopHandler((state) => controller.handlePopState(state));

    controller.noteUserInteraction();
    controller.sync({ activeLayers: ['manage'], exitGuardEnabled: true });
    expect(fakeHistory.getIndex()).toBe(2);

    // Close modal via Close button -> triggers history.go(-1), no dismiss callback
    controller.sync({ activeLayers: [], exitGuardEnabled: true });
    expect(deferredGo).not.toBeNull();

    // User immediately taps to open Shortcuts before async popstate lands
    controller.sync({ activeLayers: ['shortcuts'], exitGuardEnabled: true });

    // Async popstate lands -> reconciles back up to depth 2 cleanly
    deferredGo!();
    expect(onDismissLayers).not.toHaveBeenCalled();
    expect(fakeHistory.getIndex()).toBe(2);
  });

  it('does not arm root exit guard on desktop non-standalone mode', () => {
    const fakeHistory = createFakeHistory();
    const onDismissLayers = vi.fn();
    const onExitPrompt = vi.fn();

    const controller = createBackNavController({
      history: fakeHistory.adapter,
      sessionId: 'desktop',
      isUserActivationActive: () => true,
      onDismissLayers,
      onExitPrompt,
    });
    fakeHistory.setPopHandler((state) => controller.handlePopState(state));

    controller.noteUserInteraction();
    controller.sync({ activeLayers: [], exitGuardEnabled: false });
    expect(fakeHistory.getIndex()).toBe(0);

    // Desktop modal still closes on browser Back
    controller.sync({ activeLayers: ['shortcuts'], exitGuardEnabled: false });
    expect(fakeHistory.getIndex()).toBe(1);
    expect(fakeHistory.simulateUserBack()).toBe(true);
    expect(onDismissLayers).toHaveBeenCalledWith(['shortcuts']);
    expect(onExitPrompt).not.toHaveBeenCalled();
    expect(fakeHistory.getIndex()).toBe(0);
  });
});
