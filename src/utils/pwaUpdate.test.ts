import { describe, expect, it, vi } from 'vitest';
import {
  SW_CHECK_THROTTLE_MS,
  activateWaitingSwUpdate,
  checkForSwUpdateNow,
  observeServiceWorkerUpdates,
  shouldCheckForSwUpdate,
  type SwContainerLike,
  type SwRegistrationLike,
  type SwWorkerLike,
} from './pwaUpdate';

function makeFakeWorker(initialState = 'installing'): SwWorkerLike & {
  emitState: (nextState: string) => void;
} {
  const listeners = new Set<() => void>();
  const worker: SwWorkerLike & { emitState: (nextState: string) => void } = {
    state: initialState,
    postMessage: vi.fn(),
    addEventListener: (_type, fn) => listeners.add(fn),
    removeEventListener: (_type, fn) => listeners.delete(fn),
    emitState: (nextState) => {
      worker.state = nextState;
      for (const fn of [...listeners]) fn();
    },
  };
  return worker;
}

function makeFakeRegistration(): SwRegistrationLike & {
  emitUpdateFound: () => void;
} {
  const listeners = new Set<() => void>();
  const reg: SwRegistrationLike & { emitUpdateFound: () => void } = {
    installing: null,
    waiting: null,
    update: vi.fn(async () => {}),
    addEventListener: (_type, fn) => listeners.add(fn),
    removeEventListener: (_type, fn) => listeners.delete(fn),
    emitUpdateFound: () => {
      for (const fn of [...listeners]) fn();
    },
  };
  return reg;
}

describe('pwaUpdate helpers', () => {
  it('allows checks when online, visible, idle, and outside throttle window', () => {
    expect(
      shouldCheckForSwUpdate({
        nowMs: 30_000,
        lastCheckedAtMs: 0,
        isOnline: true,
        isVisible: true,
        isInstalling: false,
      })
    ).toBe(true);
  });

  it('skips checks while throttled, offline, hidden, or installing', () => {
    expect(
      shouldCheckForSwUpdate({
        nowMs: SW_CHECK_THROTTLE_MS - 1,
        lastCheckedAtMs: 0,
        isOnline: true,
        isVisible: true,
        isInstalling: false,
      })
    ).toBe(false);

    expect(
      shouldCheckForSwUpdate({
        nowMs: 60_000,
        lastCheckedAtMs: 0,
        isOnline: false,
        isVisible: true,
        isInstalling: false,
      })
    ).toBe(false);

    expect(
      shouldCheckForSwUpdate({
        nowMs: 60_000,
        lastCheckedAtMs: 0,
        isOnline: true,
        isVisible: false,
        isInstalling: false,
      })
    ).toBe(false);

    expect(
      shouldCheckForSwUpdate({
        nowMs: 60_000,
        lastCheckedAtMs: 0,
        isOnline: true,
        isVisible: true,
        isInstalling: true,
      })
    ).toBe(false);
  });

  it('notifies immediately when an update is already waiting with an active controller', () => {
    const reg = makeFakeRegistration();
    const waiting = makeFakeWorker('installed');
    reg.waiting = waiting;
    const onUpdateAvailable = vi.fn();

    const detach = observeServiceWorkerUpdates({
      registration: reg,
      hasController: () => true,
      onUpdateAvailable,
    });

    expect(onUpdateAvailable).toHaveBeenCalledWith(waiting);
    detach();
  });

  it('detects background updatefound installs while ignoring first-time installs', () => {
    const reg = makeFakeRegistration();
    const onUpdateAvailable = vi.fn();
    let controlled = false;

    const detach = observeServiceWorkerUpdates({
      registration: reg,
      hasController: () => controlled,
      onUpdateAvailable,
    });

    // First install (no controller yet) -> should not show update prompt
    const firstWorker = makeFakeWorker('installing');
    reg.installing = firstWorker;
    reg.emitUpdateFound();
    firstWorker.emitState('installed');
    expect(onUpdateAvailable).not.toHaveBeenCalled();

    // Subsequent update while active controller exists -> should show prompt
    controlled = true;
    const nextWorker = makeFakeWorker('installing');
    reg.installing = nextWorker;
    reg.emitUpdateFound();
    reg.waiting = nextWorker;
    nextWorker.emitState('installed');
    expect(onUpdateAvailable).toHaveBeenCalledTimes(1);
    expect(onUpdateAvailable).toHaveBeenCalledWith(nextWorker);

    detach();
  });

  it('reports offline, up_to_date, and update_ready for manual checks', async () => {
    const reg = makeFakeRegistration();
    const offline = await checkForSwUpdateNow({
      registration: reg,
      isProd: true,
      isOnline: false,
    });
    expect(offline).toEqual({ status: 'offline' });

    const upToDate = await checkForSwUpdateNow({
      registration: reg,
      isProd: true,
      isOnline: true,
    });
    expect(upToDate).toEqual({ status: 'up_to_date' });
    expect(reg.update).toHaveBeenCalledTimes(1);

    const installingWorker = makeFakeWorker('installing');
    reg.update = vi.fn(async () => {
      reg.installing = installingWorker;
      queueMicrotask(() => {
        reg.waiting = installingWorker;
        installingWorker.emitState('installed');
      });
    });

    const updateReady = await checkForSwUpdateNow({
      registration: reg,
      isProd: true,
      isOnline: true,
    });
    expect(updateReady).toEqual({ status: 'update_ready', worker: installingWorker });
  });

  it('activates a waiting worker via SKIP_WAITING and reloads on controllerchange or fallback', () => {
    vi.useFakeTimers();
    const listeners = new Set<() => void>();
    const container: SwContainerLike = {
      addEventListener: (_type, fn) => listeners.add(fn),
      removeEventListener: (_type, fn) => listeners.delete(fn),
    };

    const worker1 = makeFakeWorker('installed');
    const reload1 = vi.fn();
    activateWaitingSwUpdate(worker1, { container, reload: reload1, fallbackMs: 2500 });
    expect(worker1.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
    expect(reload1).not.toHaveBeenCalled();

    for (const fn of [...listeners]) fn();
    expect(reload1).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(3000);
    expect(reload1).toHaveBeenCalledTimes(1);

    const worker2 = makeFakeWorker('installed');
    const reload2 = vi.fn();
    activateWaitingSwUpdate(worker2, { container, reload: reload2, fallbackMs: 2500 });
    vi.advanceTimersByTime(2500);
    expect(reload2).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });
});
