import type { ViewMode } from '../types';

export const BACK_NAV_MARKER = '__dayrollNav';
export const EXIT_BACK_GRACE_MS = 2200;

export type BackLayer =
  | `view:${Exclude<ViewMode, 'grid'>}`
  | 'sidebar'
  | 'tour'
  | 'welcome'
  | 'pwa-install'
  | 'backup'
  | 'cloud-sync'
  | 'rooms'
  | 'manage'
  | 'feedback'
  | 'go-to-date'
  | 'shortcuts'
  | 'month-overflow'
  | 'subject-detail'
  | 'suggestion-popover'
  | 'suggestion-overlap'
  | 'popover';

export interface ActiveBackLayersInput {
  viewBackStack: Array<Exclude<ViewMode, 'grid'>>;
  sidebarDrawerOpen: boolean;
  tourOpen: boolean;
  welcomeOpen: boolean;
  pwaInstallOpen?: boolean;
  backupOpen: boolean;
  cloudSyncOpen: boolean;
  roomsOpen?: boolean;
  manageOpen: boolean;
  feedbackOpen?: boolean;
  goToDateOpen: boolean;
  shortcutsOpen: boolean;
  monthOverflowOpen: boolean;
  subjectDetailOpen?: boolean;
  suggestionPopoverOpen?: boolean;
  suggestionOverlapOpen?: boolean;
  popoverOpen: boolean;
}

/**
 * Computes the ordered stack of dismissible in-app navigation layers from
 * bottom-most (sub-views) to top-most (modals/popovers).
 */
export function computeActiveBackLayers(input: ActiveBackLayersInput): BackLayer[] {
  const layers: BackLayer[] = input.viewBackStack.map(
    (view) => `view:${view}` as BackLayer
  );
  if (input.sidebarDrawerOpen) layers.push('sidebar');
  if (input.tourOpen) layers.push('tour');
  if (input.welcomeOpen) layers.push('welcome');
  if (input.pwaInstallOpen) layers.push('pwa-install');
  if (input.backupOpen) layers.push('backup');
  if (input.cloudSyncOpen) layers.push('cloud-sync');
  if (input.roomsOpen) layers.push('rooms');
  if (input.manageOpen) layers.push('manage');
  if (input.feedbackOpen) layers.push('feedback');
  if (input.goToDateOpen) layers.push('go-to-date');
  if (input.shortcutsOpen) layers.push('shortcuts');
  if (input.monthOverflowOpen) layers.push('month-overflow');
  if (input.subjectDetailOpen) layers.push('subject-detail');
  if (input.suggestionPopoverOpen) layers.push('suggestion-popover');
  if (input.suggestionOverlapOpen) layers.push('suggestion-overlap');
  if (input.popoverOpen) layers.push('popover');
  return layers;
}

/**
 * Updates the sub-view back stack for explicit user navigation between views.
 * Navigating back to the root `'grid'` view clears the sub-view stack.
 */
export function pushViewBackStack(
  prev: Array<Exclude<ViewMode, 'grid'>>,
  nextView: ViewMode
): Array<Exclude<ViewMode, 'grid'>> {
  if (nextView === 'grid') {
    return prev.length === 0 ? prev : [];
  }
  const filtered = prev.filter((v) => v !== nextView);
  return [...filtered, nextView];
}

export function isStandaloneDisplayMode(): boolean {
  if (typeof window === 'undefined') return false;
  const standaloneMedia =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches;
  const iosStandalone =
    (window.navigator as { standalone?: boolean } | undefined)?.standalone === true;
  return Boolean(standaloneMedia || iosStandalone);
}

interface NavMarkerPayload {
  sessionId: string;
  depth: number;
}

export interface BackNavHistoryAdapter {
  readonly state: unknown;
  pushState(data: unknown, unused: string, url?: string | URL | null): void;
  go(delta?: number): void;
}

export interface BackNavControllerOptions {
  history: BackNavHistoryAdapter;
  sessionId?: string;
  now?: () => number;
  isUserActivationActive?: () => boolean;
  onDismissLayers: (layersToDismiss: BackLayer[]) => void;
  onExitPrompt: () => void;
}

export interface BackNavSyncState {
  activeLayers: BackLayer[];
  exitGuardEnabled: boolean;
}

function readMarkerDepth(state: unknown, sessionId: string): number {
  if (!state || typeof state !== 'object') return 0;
  const marker = (state as Record<string, unknown>)[BACK_NAV_MARKER];
  if (!marker || typeof marker !== 'object') return 0;
  const payload = marker as Partial<NavMarkerPayload>;
  if (payload.sessionId !== sessionId) return 0;
  return typeof payload.depth === 'number' && Number.isFinite(payload.depth) && payload.depth >= 0
    ? payload.depth
    : 0;
}

function createMarkerState(sessionId: string, depth: number): Record<string, NavMarkerPayload> {
  return {
    [BACK_NAV_MARKER]: {
      sessionId,
      depth,
    },
  };
}

/**
 * Coordinates browser history entries with React modal/drawer/sub-view state
 * and an optional mobile single-step root exit guard, without calling
 * `pushState` inside `popstate` (preserving Chrome user-activation integrity).
 */
export function createBackNavController(options: BackNavControllerOptions) {
  const sessionId =
    options.sessionId ??
    `dayroll_${Math.random().toString(36).slice(2, 10)}`;
  const now = options.now ?? (() => Date.now());
  const isUserActivationActive =
    options.isUserActivationActive ??
    (() => {
      if (typeof navigator === 'undefined') return true;
      const ua = (navigator as Navigator & { userActivation?: { isActive?: boolean } })
        .userActivation;
      return ua ? Boolean(ua.isActive) : true;
    });

  let currentDepth = readMarkerDepth(options.history.state, sessionId);
  let inFlightBackTarget: number | null = null;
  let hasUserActivation = false;
  let guardArmed = false;
  let exitGraceUntil = 0;
  let latestState: BackNavSyncState = {
    activeLayers: [],
    exitGuardEnabled: false,
  };

  const getDesiredDepth = (): number => {
    if (!hasUserActivation) return currentDepth;
    const guardCount = latestState.exitGuardEnabled && guardArmed ? 1 : 0;
    return latestState.activeLayers.length + guardCount;
  };

  const reconcile = () => {
    if (inFlightBackTarget !== null) {
      return;
    }

    const desiredDepth = getDesiredDepth();
    if (desiredDepth > currentDepth) {
      // Push entries only when user activation is present so Chrome doesn't skip them.
      if (!hasUserActivation || !isUserActivationActive()) {
        return;
      }
      while (currentDepth < desiredDepth) {
        const nextDepth = currentDepth + 1;
        options.history.pushState(createMarkerState(sessionId, nextDepth), '');
        currentDepth = nextDepth;
      }
      return;
    }

    if (desiredDepth < currentDepth) {
      const delta = desiredDepth - currentDepth;
      inFlightBackTarget = desiredDepth;
      options.history.go(delta);
    }
  };

  const sync = (nextState: BackNavSyncState) => {
    latestState = {
      activeLayers: [...nextState.activeLayers],
      exitGuardEnabled: nextState.exitGuardEnabled,
    };
    if (!latestState.exitGuardEnabled) {
      guardArmed = false;
    } else if (
      hasUserActivation &&
      !guardArmed &&
      now() >= exitGraceUntil &&
      isUserActivationActive()
    ) {
      guardArmed = true;
    }
    reconcile();
  };

  const noteUserInteraction = () => {
    if (!isUserActivationActive()) {
      return;
    }
    hasUserActivation = true;
    if (
      latestState.exitGuardEnabled &&
      !guardArmed &&
      now() >= exitGraceUntil
    ) {
      guardArmed = true;
    }
    reconcile();
  };

  const handlePopState = (eventState: unknown) => {
    const nextDepth = readMarkerDepth(eventState, sessionId);
    const prevDepth = currentDepth;
    currentDepth = nextDepth;

    if (inFlightBackTarget !== null) {
      inFlightBackTarget = null;
      reconcile();
      return;
    }

    // Genuine user Back gesture / button press.
    const stepsDropped = Math.max(1, prevDepth - nextDepth);
    const layers = latestState.activeLayers;

    if (nextDepth === 0) {
      guardArmed = false;
    }

    if (layers.length > 0) {
      const dismissCount = Math.min(stepsDropped, layers.length);
      const toDismiss = layers.slice(layers.length - dismissCount).reverse();
      const remainingLayersCount = layers.length - dismissCount;
      // Keep React state mirror aligned immediately in case another pop arrives quickly.
      latestState = {
        ...latestState,
        activeLayers: layers.slice(0, remainingLayersCount),
      };
      if (nextDepth <= remainingLayersCount) {
        guardArmed = false;
      }
      options.onDismissLayers(toDismiss);
      return;
    }

    if (latestState.exitGuardEnabled) {
      guardArmed = false;
      exitGraceUntil = now() + EXIT_BACK_GRACE_MS;
      options.onExitPrompt();
    }
  };

  return {
    sync,
    noteUserInteraction,
    handlePopState,
    getCurrentDepth: () => currentDepth,
    isGuardArmed: () => guardArmed,
  };
}
