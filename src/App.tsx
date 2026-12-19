import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Plus, Users } from 'lucide-react';
import { AppTourOverlay, type TourStep } from './components/AppTourOverlay';
import { BackupModal } from './components/BackupModal';
import { CloudSyncModal } from './components/CloudSyncModal';
import { DashboardView } from './components/DashboardView';
import { FeedbackModal } from './components/FeedbackModal';
import { GoToDateModal } from './components/GoToDateModal';
import {
  HorizontalTimeline,
  type TimelineCreateRequest,
  type TimelineDraftSelection,
  type TimelineEditRequest,
  type TimelineSessionUpdateRequest,
  type TimelineSuggestionInspectRequest,
} from './components/HorizontalTimeline';
import { ManageModal, type ManageTab } from './components/ManageModal';
import { MonthView } from './components/MonthView';
import { OnboardingWelcomeCard } from './components/OnboardingWelcomeCard';
import { PwaInstallBanner } from './components/PwaInstallBanner';
import { PwaInstallModal } from './components/PwaInstallModal';
import { PwaUpdateBanner } from './components/PwaUpdateBanner';
import { RoomsModal } from './components/RoomsModal';
import { SessionPopover, type SessionPopoverState } from './components/SessionPopover';
import { ShortcutsModal } from './components/ShortcutsModal';
import { Sidebar } from './components/Sidebar';
import { SubjectDetailModal } from './components/SubjectDetailModal';
import {
  SuggestionOverlapModal,
  type OverlapResolutionChoice,
  type SuggestionOverlapState,
} from './components/SuggestionOverlapModal';
import {
  SuggestionPopover,
  type SuggestionPopoverState,
} from './components/SuggestionPopover';
import { TopBar } from './components/TopBar';
import { UndoSnackbar, type UndoToastItem } from './components/UndoSnackbar';
import { createId, db, exportBackupData, importBackupData } from './db/database';
import { initFileSync, retryFileSync, scheduleFileSync, useFileSyncState } from './db/fileSync';
import { useRooms } from './hooks/useRooms';
import {
  addSubject,
  applyStarterTemplate,
  deleteRecurringSessions,
  deleteSemester,
  deleteSession,
  deleteSessions,
  deleteSlotType,
  deleteStatus,
  deleteSubjectAndSessions,
  ensurePendingStatus,
  reconcileRecurringSeries,
  renameSubject,
  reorderStatuses,
  restoreSession,
  restoreSessions,
  revertStarterTemplate,
  saveRecurringSessions,
  saveSemester,
  saveSession,
  saveSlotType,
  saveStatus,
  setSubjectDisable,
  updateAppSettings,
  updateRecurringSessions,
  updateSubjectColor,
  updateSubjectSemester,
  useAttendanceData,
  type DeleteStatusResolution,
  type RecurrenceScope,
} from './hooks/useAttendanceData';
import type {
  AppSettings,
  RecurrenceRule,
  Semester,
  Session,
  SlotType,
  Status,
  Subject,
  ViewMode,
} from './types';
import {
  filterSessionsBySemester,
  filterSubjectsBySemester,
  findPendingStatus,
  isDateInSemester,
  isPendingStatus,
  sortStatuses,
} from './utils/attendance';
import { trackShareApp } from './utils/analytics';
import { shareApp } from './utils/referral';
import { pickNextSubjectColor } from './utils/colors';
import { planSeriesReconciliation } from './utils/recurrence';
import { isEditableEventTarget, resolveGlobalShortcut } from './utils/shortcuts';
import {
  buildPresetTemplatePayload,
  getPresetTemplateById,
  resolveTemplateAnchorDate,
  SEM8_TEMPLATE_ID,
} from './utils/presetTemplates';
import {
  readOnboardingDismissed,
  shouldShowWelcomeOnboarding,
  STARTER_STATUS_PRESETS,
  STARTER_SUBJECT_PRESETS,
  writeOnboardingDismissed,
} from './utils/starterTemplate';
import {
  createInitialTourDemoSeed,
  deriveTourDemoData,
  type TourDemoRawState,
} from './utils/tourDemo';
import {
  APP_NAVIGATE_EVENT,
  getRoomOpenIntent,
  hasDeleteAccountIntent,
} from './utils/appRoute';
import { usePwaInstall } from './utils/pwaInstall';
import {
  computeActiveBackLayers,
  createBackNavController,
  EXIT_BACK_GRACE_MS,
  isStandaloneDisplayMode,
  pushViewBackStack,
  type BackLayer,
} from './utils/mobileBackNav';
import {
  addDays,
  computePointsAfterSessionUpdate,
  formatLocalDate,
  formatShortDateLabel,
  getWeekDates,
  parseLocalDate,
  shiftMonths,
} from './utils/time';

export function App() {
  const {
    isLoaded: isAttendanceLoaded,
    subjects,
    visibleSubjects,
    statuses,
    slotTypes,
    sessions,
    semesters,
    activeSemester,
    settings,
    summary,
    semesterSummaries,
    dailyStatsMap,
    sessionsByDate,
    subjectMap,
    statusMap,
    slotTypeMap,
  } = useAttendanceData();

  const [todayDate] = useState(() => new Date());
  const todayStr = formatLocalDate(todayDate);
  const fileSync = useFileSyncState();

  useEffect(() => {
    void initFileSync();
  }, []);

  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [navView, setNavView] = useState<{
    mode: ViewMode;
    backStack: Array<Exclude<ViewMode, 'grid'>>;
  }>({ mode: 'grid', backStack: [] });
  const viewMode = navView.mode;
  const setViewMode = useCallback((nextMode: ViewMode) => {
    setNavView((prev) => ({ ...prev, mode: nextMode }));
  }, []);
  const [monthOverflowOpen, setMonthOverflowOpen] = useState(false);
  const [closeMonthOverflowSignal, setCloseMonthOverflowSignal] = useState(0);
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [isDrawerLayout, setIsDrawerLayout] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );
  const [isSmallMobile, setIsSmallMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : false
  );
  const [isCoarsePointer, setIsCoarsePointer] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches
      : false
  );
  const wasDesktopRef = useRef<boolean>(
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const desktopSidebarPrefRef = useRef<boolean>(sidebarOpen);

  useEffect(() => {
    const onResize = () => {
      const isDesktop = window.innerWidth >= 1024;
      setIsDrawerLayout(!isDesktop);
      setIsSmallMobile(window.innerWidth < 640);
      if (wasDesktopRef.current && !isDesktop) {
        // Auto-collapse sidebar when shrinking below desktop width so mobile drawer doesn't block screen
        setSidebarOpen(false);
      } else if (!wasDesktopRef.current && isDesktop) {
        setSidebarOpen(desktopSidebarPrefRef.current);
      }
      wasDesktopRef.current = isDesktop;
    };
    window.addEventListener('resize', onResize);

    const coarseQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)')
        : null;
    const onPointerChange = (ev: MediaQueryListEvent) => setIsCoarsePointer(ev.matches);
    coarseQuery?.addEventListener?.('change', onPointerChange);

    return () => {
      window.removeEventListener('resize', onResize);
      coarseQuery?.removeEventListener?.('change', onPointerChange);
    };
  }, []);

  const [popoverState, setPopoverState] = useState<SessionPopoverState | null>(null);
  const [suggestionPopoverState, setSuggestionPopoverState] =
    useState<SuggestionPopoverState | null>(null);
  const [suggestionOverlapState, setSuggestionOverlapState] =
    useState<SuggestionOverlapState | null>(null);
  const [draftSelection, setDraftSelection] = useState<TimelineDraftSelection | null>(null);
  const [manageState, setManageState] = useState<{
    open: boolean;
    tab: ManageTab;
    focusSubjectId?: string | null;
  }>({
    open: false,
    tab: 'slots',
    focusSubjectId: null,
  });
  const [roomsOpen, setRoomsOpen] = useState(false);
  const [roomsInitialRoomId, setRoomsInitialRoomId] = useState<string | null>(null);
  const [backupOpen, setBackupOpen] = useState(false);
  const [cloudSyncOpen, setCloudSyncOpen] = useState(false);
  const [cloudSyncIntent, setCloudSyncIntent] = useState<'default' | 'delete'>('default');
  const [pendingDeleteIntent, setPendingDeleteIntent] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    let postAuth = false;
    try {
      postAuth = sessionStorage.getItem('dayroll_post_auth_intent') === 'delete';
    } catch {
      postAuth = false;
    }
    return hasDeleteAccountIntent(window.location.search) || postAuth;
  });
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [goToDateOpen, setGoToDateOpen] = useState(false);
  const [selectedSummarySubjectId, setSelectedSummarySubjectId] = useState<string | null>(
    null
  );
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [updateBannerVisible, setUpdateBannerVisible] = useState(false);
  const [undoToast, setUndoToast] = useState<UndoToastItem | null>(null);
  const pwaInstall = usePwaInstall();
  const prevPwaInstalledRef = useRef(pwaInstall.installedInSession);
  const [onboardingDismissed, setOnboardingDismissed] = useState<boolean>(() =>
    readOnboardingDismissed()
  );
  const [postTourPromptOpen, setPostTourPromptOpen] = useState(false);
  const [tourState, setTourState] = useState<{ open: boolean; stepIndex: number }>({
    open: false,
    stepIndex: 0,
  });
  const [tourDemoRaw, setTourDemoRaw] = useState<TourDemoRawState | null>(null);
  const [tourFeedback, setTourFeedback] = useState<Record<string, string>>({});
  const preTourSidebarOpenRef = useRef<boolean | null>(null);
  const preTourViewModeRef = useRef<ViewMode | null>(null);
  const preTourAnchorDateRef = useRef<Date | null>(null);
  const autoPromptedSyncRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = 'Dayroll';
    }
    if (typeof window === 'undefined') return;
    const consumeSearchIntent = () => {
      if (hasDeleteAccountIntent(window.location.search)) {
        const url = new URL(window.location.href);
        url.searchParams.delete('account');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
        setPendingDeleteIntent(true);
      }
      const roomToOpen = getRoomOpenIntent(window.location.search);
      if (roomToOpen) {
        const url = new URL(window.location.href);
        url.searchParams.delete('room');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
        setRoomsInitialRoomId(roomToOpen);
        setRoomsOpen(true);
      }
    };
    consumeSearchIntent();
    window.addEventListener(APP_NAVIGATE_EVENT, consumeSearchIntent);
    return () => window.removeEventListener(APP_NAVIGATE_EVENT, consumeSearchIntent);
  }, []);

  useEffect(() => {
    if (!pendingDeleteIntent || fileSync.status === 'checking') return;
    try {
      sessionStorage.removeItem('dayroll_post_auth_intent');
    } catch {
      // ignore storage errors
    }
    setPendingDeleteIntent(false);
    setCloudSyncIntent('delete');
    setCloudSyncOpen(true);
  }, [pendingDeleteIntent, fileSync.status]);

  useEffect(() => {
    if (fileSync.status === 'conflict' && autoPromptedSyncRef.current !== 'conflict') {
      autoPromptedSyncRef.current = 'conflict';
      setCloudSyncOpen(true);
    } else if (
      fileSync.status === 'locked' &&
      !fileSync.stayOfflineOptOut &&
      autoPromptedSyncRef.current !== 'locked'
    ) {
      autoPromptedSyncRef.current = 'locked';
      setCloudSyncOpen(true);
    }
  }, [fileSync.status, fileSync.stayOfflineOptOut]);

  const showUndo = useCallback((message: string, onUndo: () => Promise<void>) => {
    setUndoToast({ id: Date.now() + Math.random(), message, onUndo });
  }, []);

  const showInfoToast = useCallback((message: string) => {
    setUndoToast({ id: Date.now() + Math.random(), message });
  }, []);

  const handleShareApp = useCallback(async () => {
    const refCode = fileSync.user?.referralCode ?? null;
    const result = await shareApp(refCode);
    if (result === 'copied') {
      trackShareApp('copied', Boolean(refCode));
      showInfoToast(refCode ? 'Invite link copied to clipboard.' : 'Share link copied to clipboard.');
    } else if (result === 'shared') {
      trackShareApp('shared', Boolean(refCode));
    } else if (result === 'error') {
      showInfoToast('Could not share link. Please try again.');
    }
  }, [fileSync.user?.referralCode, showInfoToast]);

  const cloudSyncDismissLockedRef = useRef(false);
  const handleCloudSyncDismissLockedChange = useCallback((locked: boolean) => {
    cloudSyncDismissLockedRef.current = locked;
  }, []);

  const dismissUndo = useCallback(() => setUndoToast(null), []);

  useEffect(() => {
    if (!prevPwaInstalledRef.current && pwaInstall.installedInSession) {
      setInstallModalOpen(false);
      showInfoToast('Dayroll installed — launch anytime from your home screen or apps');
    }
    prevPwaInstalledRef.current = pwaInstall.installedInSession;
  }, [pwaInstall.installedInSession, showInfoToast]);

  const handleInstallAppClick = useCallback(() => {
    if (pwaInstall.hasNativePrompt) {
      void pwaInstall.triggerNativeInstallPrompt().then((outcome) => {
        if (outcome === 'unavailable') {
          setInstallModalOpen(true);
        }
      });
      return;
    }
    setInstallModalOpen(true);
  }, [pwaInstall]);

  const dismissOnboarding = useCallback(() => {
    writeOnboardingDismissed(true);
    setOnboardingDismissed(true);
    setPostTourPromptOpen(false);
  }, []);

  const isBlankWorkspace =
    subjects.length === 0 &&
    statuses.length === 0 &&
    slotTypes.length === 0 &&
    sessions.length === 0 &&
    semesters.length === 0;

  const hasBlockingOverlay = Boolean(
    popoverState ||
      suggestionPopoverState ||
      suggestionOverlapState ||
      roomsOpen ||
      manageState.open ||
      backupOpen ||
      cloudSyncOpen ||
      shortcutsOpen ||
      goToDateOpen ||
      installModalOpen ||
      feedbackOpen ||
      tourState.open
  );

  const welcomeOpen =
    !hasBlockingOverlay &&
    (postTourPromptOpen ||
      shouldShowWelcomeOnboarding({
        isDataLoaded: isAttendanceLoaded,
        fileSyncStatus: fileSync.status,
        stayOfflineOptOut: fileSync.stayOfflineOptOut,
        subjectCount: subjects.length,
        statusCount: statuses.length,
        slotTypeCount: slotTypes.length,
        sessionCount: sessions.length,
        semesterCount: semesters.length,
        dismissed: onboardingDismissed,
      }));
  const welcomeVariant = postTourPromptOpen ? 'post-tour' : 'initial';

  const handleApplyStarterSetup = useCallback(
    async (selection?: { subjectKeys?: string[]; statusKeys?: string[] }) => {
      const { createdSubjects, createdStatuses } = await applyStarterTemplate({
        subjectKeys: selection?.subjectKeys,
        statusKeys: selection?.statusKeys,
        semesterId: activeSemester?.id ?? null,
      });
      dismissOnboarding();

      const totalAdded = createdSubjects.length + createdStatuses.length;
      if (totalAdded === 0) return;

      const subjectIds = createdSubjects.map((s) => s.id);
      const statusIds = createdStatuses.map((st) => st.id);
      const parts: string[] = [];
      if (createdSubjects.length > 0) {
        parts.push(createdSubjects.map((s) => s.name).join(', '));
      }
      if (createdStatuses.length > 0) {
        parts.push(createdStatuses.map((st) => st.label).join(', '));
      }
      showUndo(`Added starter setup (${parts.join(' · ')})`, () =>
        revertStarterTemplate(subjectIds, statusIds)
      );
    },
    [activeSemester?.id, dismissOnboarding, showUndo]
  );

  const handleApplyStarterSubjects = useCallback(
    async (targetSemesterId: string | null = activeSemester?.id ?? null) => {
      const { createdSubjects } = await applyStarterTemplate({
        subjectKeys: STARTER_SUBJECT_PRESETS.map((p) => p.key),
        statusKeys: [],
        semesterId: targetSemesterId,
      });
      dismissOnboarding();
      if (createdSubjects.length > 0) {
        const subjectIds = createdSubjects.map((s) => s.id);
        showUndo(
          `Added subjects: ${createdSubjects.map((s) => s.name).join(', ')}`,
          () => revertStarterTemplate(subjectIds, [])
        );
      }
      return createdSubjects;
    },
    [activeSemester?.id, dismissOnboarding, showUndo]
  );

  const handleApplyStarterStatuses = useCallback(async () => {
    const { createdStatuses } = await applyStarterTemplate({
      subjectKeys: [],
      statusKeys: STARTER_STATUS_PRESETS.map((p) => p.key),
    });
    dismissOnboarding();
    if (createdStatuses.length > 0) {
      const statusIds = createdStatuses.map((st) => st.id);
      showUndo(
        `Added statuses: ${createdStatuses.map((st) => st.label).join(', ')}`,
        () => revertStarterTemplate([], statusIds)
      );
    }
    return createdStatuses;
  }, [dismissOnboarding, showUndo]);

  const handleApplyPresetTemplate = useCallback(
    async (templateId: string, options: { includeSessions: boolean }) => {
      const template = getPresetTemplateById(templateId);
      if (!template) return;
      const previousBackup = await exportBackupData();
      const payload = buildPresetTemplatePayload(template, options);
      const counts = await importBackupData(payload);
      scheduleFileSync();
      dismissOnboarding();
      const nextAnchor = resolveTemplateAnchorDate(payload, todayStr);
      if (nextAnchor) {
        setAnchorDate(nextAnchor);
      }
      showUndo(
        `Loaded ${template.shortName} (${counts.subjects} subjects, ${counts.slotTypes} slots${
          counts.sessions > 0 ? `, ${counts.sessions} sessions` : ''
        })`,
        async () => {
          await importBackupData(previousBackup);
          scheduleFileSync();
        }
      );
    },
    [dismissOnboarding, showUndo, todayStr]
  );

  const closeTour = useCallback((restoreState = true) => {
    setPopoverState(null);
    setSuggestionPopoverState(null);
    setSuggestionOverlapState(null);
    setSelectedSummarySubjectId(null);
    setDraftSelection(null);
    setManageState((s) => ({ ...s, open: false }));
    setRoomsOpen(false);
    setRoomsInitialRoomId(null);
    setBackupOpen(false);
    setCloudSyncOpen(false);
    setGoToDateOpen(false);
    setShortcutsOpen(false);
    setFeedbackOpen(false);
    setInstallModalOpen(false);
    setTourState({ open: false, stepIndex: 0 });
    setTourDemoRaw(null);
    setTourFeedback({});
    if (restoreState) {
      if (preTourSidebarOpenRef.current !== null) {
        setSidebarOpen(preTourSidebarOpenRef.current);
      }
      if (preTourViewModeRef.current !== null) {
        setViewMode(preTourViewModeRef.current);
      }
      if (preTourAnchorDateRef.current !== null) {
        setAnchorDate(preTourAnchorDateRef.current);
      }
    }
    preTourSidebarOpenRef.current = null;
    preTourViewModeRef.current = null;
    preTourAnchorDateRef.current = null;
  }, []);

  const isTourMonthVisible = tourState.open && viewMode === 'month';
  const isTourSummaryVisible = tourState.open && viewMode === 'dashboard';
  const isTouchOrMobile = isDrawerLayout || isCoarsePointer;

  const tourSteps: TourStep[] = useMemo(
    () => [
      {
        id: 'timeline',
        title: isTouchOrMobile ? 'Tap or hold & drag to log' : 'Click or drag any day to log',
        description: isTouchOrMobile
          ? 'Tap any empty space on a day row to log a class, or hold & drag horizontally to select a custom time window. Empty space stays neutral and never lowers your percentage.'
          : 'This weekly horizontal grid lets you click or drag any time window to log a class. Empty space stays neutral and never lowers your percentage.',
        tryPrompt: 'Try it: Tap an empty space on Today’s row to log a demo class.',
        feedbackText: tourFeedback.timeline,
        subDialogHint:
          'Pick a Subject & Status, or turn on Repeat (future classes start as Pending), then tap Save.',
        tip: isTouchOrMobile
          ? undefined
          : "Tips: Press 'c' to quick-log, 'g' (or click the date title) to jump to a date, 't' for Today.",
        targetSelectors: ['[data-tour="timeline-active-row"]', '[data-tour="timeline-canvas"]'],
        sidebarMode: 'closed',
        avoidTopSelector: '[data-tour="timeline-header"]',
        preferredPlacement: 'bottom',
      },
      ...(isTouchOrMobile
        ? [
            {
              id: 'gestures',
              title: 'Touch & swipe gestures',
              description:
                'Hold & drag any session pill to move it across days or times, or drag pill edges (45m+) to resize. Swipe left or right on the header title or left date column to switch weeks.',
              tryPrompt:
                'Try it: Hold & drag a demo pill to move it, or swipe the left date column to switch weeks.',
              feedbackText: tourFeedback.gestures,
              tip: isSmallMobile
                ? 'Open Menu → Gestures & shortcuts anytime to review all gestures.'
                : 'Open ? → Gestures & shortcuts anytime to review all gestures.',
              targetSelectors: ['[data-tour="timeline-canvas"]'],
              sidebarMode: 'closed' as const,
              preferredPlacement: 'bottom' as const,
            },
          ]
        : []),
      ...(isDrawerLayout
        ? [
            {
              id: 'menu',
              title: 'Open menu for Subjects & Settings',
              description: isSmallMobile
                ? 'Tap the 3-bar menu button anytime to open your mini calendar, Subjects, Statuses, Semesters, Rooms, Backups, Settings, and Theme.'
                : 'On smaller screens, tap the 3-bar menu button anytime to open your mini calendar, Subjects, Statuses, and Semesters.',
              tryPrompt: 'Try it: Tap the highlighted 3-bar button (≡) to open the menu.',
              targetSelectors: ['[data-tour="topbar-menu-btn"]'],
              sidebarMode: 'closed' as const,
              preferredPlacement: 'bottom-start' as const,
            },
          ]
        : []),
      {
        id: 'subjects',
        title: 'Subjects work like accounts',
        description:
          'Subjects track their own attendance %. Click a checkbox to disable a subject without losing history, or use its 3-dot (⋮) menu to recolor or delete it.',
        tryPrompt: 'Try it: Tap the checkbox next to DBMS and watch the % update live.',
        feedbackText: tourFeedback.subjects,
        targetSelectors: ['[data-tour="sidebar-subjects"]'],
        sidebarMode: 'open',
        preferredPlacement: 'right',
      },
      {
        id: 'statuses',
        title: 'Statuses, order & Pending',
        description:
          'Labels decide how classes affect %: Present (Attended), Absent (Missed), Off (Excluded), plus built-in Pending (Excluded default for future repeating classes & status reassignment).',
        tryPrompt: 'Try it: Tap any status pill to inspect or reorder your statuses.',
        feedbackText: tourFeedback.statuses,
        subDialogHint:
          'Drag the 6-dot handle to reorder statuses. Deleting an in-use status lets you move its sessions safely to Pending.',
        targetSelectors: ['[data-tour="sidebar-statuses"]'],
        sidebarMode: 'open',
        preferredPlacement: 'right',
      },
      {
        id: 'slots',
        title: 'Slot presets, target & support',
        description:
          'Save recurring timings (Lab = 1 fixed pt, Lecture = 1 pt/hr) so clicking a slot auto-fills time and points, and configure Timeline & Target or App & Support.',
        tryPrompt: 'Try it: Tap Settings to inspect Slot Types, Timeline & Target, and App & Support.',
        feedbackText: tourFeedback.slots,
        subDialogHint:
          'Explore Slot Types, Timeline & Target (target %, hours, theme), and App & Support (Install app, Feedback, Privacy).',
        tip: "Shortcut: Press 's' anytime to open Settings.",
        targetSelectors: ['[data-tour="topbar-settings"]', '[data-tour="sidebar-settings"]'],
        sidebarMode: 'mobile-only-open',
        preferredPlacement: 'bottom-end',
      },
      {
        id: 'semesters',
        title: 'Track by semester',
        description:
          'Create semester date windows to keep each term separate, or switch back to All time whenever you want.',
        tryPrompt: 'Try it: Switch between Sem 4 (Demo) and All time in the dropdown.',
        feedbackText: tourFeedback.semesters,
        subDialogHint:
          'Semesters filter Subjects & Overall % by start/end date. Tap Next step to continue.',
        targetSelectors: ['[data-tour="sidebar-semester"]'],
        sidebarMode: 'open',
        preferredPlacement: 'right',
      },
      {
        id: 'month',
        title: isTourMonthVisible ? 'Month view & daily %' : 'Open Month view',
        description: isTourMonthVisible
          ? 'See daily attendance % badges across the whole month, click any day to log, or drag pills across dates. Tapping a day number jumps to that week on the Timeline.'
          : 'Switch to Month view to check daily attendance % across your calendar at a glance.',
        tryPrompt: isTourMonthVisible
          ? 'Try it: Browse the daily % badges, or tap Next to continue.'
          : 'Try it: Tap the highlighted Month tab above.',
        feedbackText: isTourMonthVisible ? tourFeedback.month : undefined,
        tip: 'Views: 1 or w (Timeline), 2 or m (Month), 3 or a (Summary).',
        targetSelectors: isTourMonthVisible
          ? ['[data-tour="month-view"]', '[data-tour="topbar-month-tab"]']
          : ['[data-tour="topbar-month-tab"]'],
        sidebarMode: 'closed',
        preferredPlacement: isTourMonthVisible ? 'bottom' : 'bottom-end',
        primaryButtonLabel: isTourMonthVisible ? 'Next' : 'Open Month',
        onPrimaryAction: isTourMonthVisible
          ? undefined
          : () => {
              setViewMode('month');
            },
      },
      {
        id: 'summary',
        title: isTourSummaryVisible
          ? 'Summary, buffer & subject drill-down'
          : 'Tap Summary to view stats',
        description: isTourSummaryVisible
          ? 'Check overall %, how many points you can miss or need for your target, semester cards, and per-subject grades. Tap any subject card to explore its breakdown.'
          : 'Switch to Summary to inspect your overall %, target buffer, and per-subject breakdown.',
        tryPrompt: isTourSummaryVisible
          ? 'Try it: Tap DBMS, ML, or IOT below to try its What-if simulator & history.'
          : 'Try it: Tap the highlighted Summary tab above.',
        subDialogHint:
          'Read-only tour preview — test the What-if simulator, filter chips, and search, then close or tap Next step.',
        tip: 'Views: 1 (Timeline), 2 (Month), 3 (Summary).',
        targetSelectors: isTourSummaryVisible
          ? [
              '[data-tour="dashboard-view"]',
              '[data-tour="dashboard-hero"]',
              '[data-tour="topbar-summary-tab"]',
            ]
          : ['[data-tour="topbar-summary-tab"]'],
        sidebarMode: 'closed',
        preferredPlacement: isTourSummaryVisible ? 'bottom' : 'bottom-end',
        primaryButtonLabel: isTourSummaryVisible ? 'Next' : 'Open Summary',
        onPrimaryAction: isTourSummaryVisible
          ? undefined
          : () => {
              setViewMode('dashboard');
            },
      },
      {
        id: 'rooms',
        title: 'Rooms & classmate sharing',
        description:
          'Create or join Rooms via invite code or link, inherit subjects & statuses, trust classmates to auto-accept slots, and review suggestions — or share your setup with a link.',
        tip: 'Rooms & classmate sharing work with optional Cloud Sign-in.',
        targetSelectors: ['[data-tour="topbar-rooms"]', '[data-tour="sidebar-rooms"]'],
        sidebarMode: 'mobile-only-open',
        preferredPlacement: 'bottom-end',
        blockTargetClick: true,
      },
      {
        id: 'backup_sync',
        title: 'Backup, templates & cloud sync',
        description:
          'Export JSON or CSV backups, load ready-made templates (like Sem 8), or sign in to Cloud Sync across devices. Replay this tour or inspect shortcuts anytime from Help (?).',
        tip: 'You can also install Dayroll as an app from the top bar, menu, or Settings → App & Support.',
        targetSelectors: ['[data-tour="topbar-backup"]', '[data-tour="sidebar-backup"]'],
        sidebarMode: 'mobile-only-open',
        preferredPlacement: 'bottom-end',
        blockTargetClick: true,
        primaryButtonLabel: isBlankWorkspace ? 'Finish tour' : 'Done',
      },
    ],
    [
      isBlankWorkspace,
      isDrawerLayout,
      isSmallMobile,
      isTouchOrMobile,
      isTourMonthVisible,
      isTourSummaryVisible,
      tourFeedback,
    ]
  );

  const syncUiForTourStep = useCallback((step: TourStep | undefined) => {
    if (!step) return;
    // Stage A of Month & Summary steps starts on Timeline so the user can tap the highlighted tab
    setViewMode('grid');

    if (typeof window === 'undefined') return;
    const width = window.innerWidth;
    const isDesktop = width >= 1024;
    const smallMobile = width < 640;

    if (step.sidebarMode === 'open') {
      setSidebarOpen(true);
    } else if (step.sidebarMode === 'mobile-only-open') {
      if (smallMobile) {
        setSidebarOpen(true);
      } else if (!isDesktop) {
        setSidebarOpen(false);
      }
    } else if (!isDesktop) {
      setSidebarOpen(false);
    }
  }, []);

  const weekDates = useMemo(
    () => getWeekDates(anchorDate, settings.week_starts_on),
    [anchorDate, settings.week_starts_on]
  );

  const startTour = useCallback(() => {
    setPopoverState(null);
    setSuggestionPopoverState(null);
    setSuggestionOverlapState(null);
    setSelectedSummarySubjectId(null);
    setRoomsOpen(false);
    setRoomsInitialRoomId(null);
    setDraftSelection(null);
    setManageState((s) => ({ ...s, open: false }));
    setBackupOpen(false);
    setCloudSyncOpen(false);
    setShortcutsOpen(false);
    setGoToDateOpen(false);
    setFeedbackOpen(false);
    setInstallModalOpen(false);
    dismissOnboarding();

    preTourSidebarOpenRef.current = sidebarOpen;
    preTourViewModeRef.current = viewMode;
    preTourAnchorDateRef.current = anchorDate;

    setTourDemoRaw(
      createInitialTourDemoSeed({
        weekDates,
        todayStr,
        targetPercentage: settings.target_percentage,
        weekStartsOn: settings.week_starts_on,
        timelineStartHour: settings.timeline_start_hour,
        timelineEndHour: settings.timeline_end_hour,
      })
    );
    setTourFeedback({});
    setTourState({ open: true, stepIndex: 0 });
    syncUiForTourStep(tourSteps[0]);
  }, [
    anchorDate,
    dismissOnboarding,
    settings.target_percentage,
    settings.timeline_end_hour,
    settings.timeline_start_hour,
    settings.week_starts_on,
    sidebarOpen,
    syncUiForTourStep,
    todayStr,
    tourSteps,
    viewMode,
    weekDates,
  ]);

  const handleTourStepChange = useCallback(
    (nextIndex: number) => {
      const bounded = Math.max(0, Math.min(tourSteps.length - 1, nextIndex));
      const nextStep = tourSteps[bounded];
      if (nextStep?.id !== 'gestures' && preTourAnchorDateRef.current !== null) {
        setAnchorDate(preTourAnchorDateRef.current);
      }
      setPopoverState(null);
      setSuggestionPopoverState(null);
      setSuggestionOverlapState(null);
      setSelectedSummarySubjectId(null);
      setDraftSelection(null);
      setManageState((s) => ({ ...s, open: false }));
      setTourState({ open: true, stepIndex: bounded });
      syncUiForTourStep(nextStep);
    },
    [syncUiForTourStep, tourSteps]
  );

  const handleCompleteTour = useCallback(() => {
    closeTour(true);
    if (isBlankWorkspace) {
      setPostTourPromptOpen(true);
    }
  }, [closeTour, isBlankWorkspace]);

  const isTourActive = tourState.open && tourDemoRaw !== null;

  const ensuringPendingRef = useRef(false);
  useEffect(() => {
    const syncSettled =
      fileSync.status !== 'checking' &&
      fileSync.status !== 'conflict' &&
      !(fileSync.status === 'locked' && !fileSync.stayOfflineOptOut);
    if (!isAttendanceLoaded || !syncSettled || isTourActive) return;
    if (isBlankWorkspace && !(manageState.open && manageState.tab === 'statuses')) return;
    if (findPendingStatus(statuses)) return;
    if (ensuringPendingRef.current) return;

    ensuringPendingRef.current = true;
    void ensurePendingStatus().finally(() => {
      ensuringPendingRef.current = false;
    });
  }, [
    fileSync.status,
    fileSync.stayOfflineOptOut,
    isAttendanceLoaded,
    isBlankWorkspace,
    isTourActive,
    manageState.open,
    manageState.tab,
    statuses,
  ]);

  const roomsHook = useRooms({
    fileSync,
    subjects,
    slotTypes,
    disabled: isTourActive,
    onAutoAccepted: (count, names) => {
      showInfoToast(
        `Auto-accepted ${count} session${count === 1 ? '' : 's'} from ${names.join(', ')}`
      );
    },
    onAutoUpdatedStatuses: (count, names) => {
      showInfoToast(
        `Auto-updated ${count} session status${count === 1 ? '' : 'es'} from ${names.join(', ')}`
      );
    },
    onMemberDeletedSessions: (deletedItems) => {
      if (deletedItems.length === 1) {
        const item = deletedItems[0];
        const subjName =
          subjectMap.get(item.localSubjectId)?.name ?? item.sourceSubjectName;
        showInfoToast(
          `${item.sourceUser.displayName} removed ${subjName} (${item.start_time}–${item.end_time}) from their side — your copy was kept`
        );
        return;
      }
      const names = Array.from(
        new Set(deletedItems.map((item) => item.sourceUser.displayName))
      );
      showInfoToast(
        `${names.join(', ')} removed ${deletedItems.length} sessions from their side — your copies were kept`
      );
    },
  });

  useEffect(() => {
    if (!suggestionPopoverState) return;
    const liveKeys = new Set(roomsHook.suggestions.map((s) => s.key));
    if (suggestionPopoverState.updateSuggestion) {
      if (!liveKeys.has(suggestionPopoverState.updateSuggestion.key)) {
        setSuggestionPopoverState(null);
      }
      return;
    }
    if (suggestionPopoverState.stack) {
      const remaining = suggestionPopoverState.stack.items.filter((item) =>
        liveKeys.has(item.key)
      );
      if (remaining.length === 0) {
        setSuggestionPopoverState(null);
      } else if (remaining.length !== suggestionPopoverState.stack.items.length) {
        setSuggestionPopoverState({
          ...suggestionPopoverState,
          stack: {
            ...suggestionPopoverState.stack,
            items: remaining,
          },
        });
      }
    }
  }, [roomsHook.suggestions, suggestionPopoverState]);

  const pendingSuggestionsCountByDate = useMemo(() => {
    const map = new Map<string, number>();
    if (isTourActive) return map;
    for (const s of roomsHook.suggestions) {
      map.set(s.date, (map.get(s.date) ?? 0) + 1);
    }
    return map;
  }, [isTourActive, roomsHook.suggestions]);

  const handleInspectSuggestion = useCallback((req: TimelineSuggestionInspectRequest) => {
    setPopoverState(null);
    setDraftSelection(null);
    setSuggestionPopoverState({
      stack: req.stack,
      updateSuggestion: req.updateSuggestion,
      initialIndex: req.initialIndex,
      anchorRect: req.anchorRect,
    });
  }, []);

  const executeAcceptSuggestion = useCallback(
    async (
      suggestion: Parameters<typeof roomsHook.acceptSuggestion>[0],
      overlapMode: 'replace' | 'keep_both'
    ) => {
      const res = await roomsHook.acceptSuggestion(suggestion, overlapMode);
      const subjName =
        subjectMap.get(suggestion.localSubjectId)?.name ??
        suggestion.sourceSubjectName;
      const details: string[] = [];
      if (res.replacedCount > 0) {
        details.push(
          `replaced ${res.replacedCount} overlapping session${
            res.replacedCount === 1 ? '' : 's'
          }`
        );
      }
      if (res.discardedCount > 0) {
        details.push(
          `discarded ${res.discardedCount} competing suggestion${
            res.discardedCount === 1 ? '' : 's'
          }`
        );
      }
      const msg =
        details.length > 0
          ? `Accepted ${subjName} (${details.join(', ')})`
          : `Accepted ${subjName} from ${suggestion.sourceUser.displayName}`;
      showUndo(msg, res.undo);
    },
    [roomsHook, showUndo, subjectMap]
  );

  const handleAcceptSuggestionAction = useCallback(
    async (suggestion: Parameters<typeof roomsHook.acceptSuggestion>[0]) => {
      try {
        const conflict = await roomsHook.inspectAcceptConflicts(suggestion);
        if (conflict.overlapping.length > 0 && !conflict.allExactTimeMatch) {
          setSuggestionOverlapState({
            suggestion,
            overlapping: conflict.overlapping,
          });
          return;
        }
        await executeAcceptSuggestion(suggestion, 'replace');
      } catch (err) {
        showInfoToast(
          err instanceof Error ? err.message : 'Failed to accept suggestion.'
        );
      }
    },
    [executeAcceptSuggestion, roomsHook, showInfoToast]
  );

  const handleResolveOverlapConflict = useCallback(
    async (choice: OverlapResolutionChoice) => {
      if (!suggestionOverlapState) return;
      const { suggestion } = suggestionOverlapState;
      if (choice === 'keep_existing') {
        const res = await roomsHook.rejectSuggestion(suggestion);
        showUndo(
          `Dismissed suggestion from ${suggestion.sourceUser.displayName}`,
          res.undo
        );
        return;
      }
      await executeAcceptSuggestion(
        suggestion,
        choice === 'replace' ? 'replace' : 'keep_both'
      );
    },
    [executeAcceptSuggestion, roomsHook, showUndo, suggestionOverlapState]
  );

  const handleRejectSuggestionAction = useCallback(
    async (suggestion: Parameters<typeof roomsHook.rejectSuggestion>[0]) => {
      try {
        const res = await roomsHook.rejectSuggestion(suggestion);
        showUndo(
          `Dismissed suggestion from ${suggestion.sourceUser.displayName}`,
          res.undo
        );
      } catch (err) {
        showInfoToast(
          err instanceof Error ? err.message : 'Failed to dismiss suggestion.'
        );
      }
    },
    [roomsHook, showInfoToast, showUndo]
  );

  const handleApplySuggestionUpdateAction = useCallback(
    async (suggestion: Parameters<typeof roomsHook.applySuggestionUpdate>[0]) => {
      try {
        const res = await roomsHook.applySuggestionUpdate(suggestion);
        showUndo(
          suggestion.kind === 'delete'
            ? 'Removed session per room update'
            : 'Applied schedule update',
          res.undo
        );
      } catch (err) {
        showInfoToast(err instanceof Error ? err.message : 'Failed to apply update.');
      }
    },
    [roomsHook, showInfoToast, showUndo]
  );

  const handleDismissSuggestionUpdateAction = useCallback(
    async (suggestion: Parameters<typeof roomsHook.dismissSuggestionUpdate>[0]) => {
      try {
        const res = await roomsHook.dismissSuggestionUpdate(suggestion);
        if (suggestion.kind === 'delete') {
          showInfoToast('Dismissed notice');
        } else {
          showUndo('Kept your session as-is', res.undo);
        }
      } catch (err) {
        showInfoToast(err instanceof Error ? err.message : 'Failed to dismiss update.');
      }
    },
    [roomsHook, showInfoToast, showUndo]
  );

  const tourDemoData = useMemo(
    () => (tourDemoRaw ? deriveTourDemoData(tourDemoRaw) : null),
    [tourDemoRaw]
  );

  const displaySubjects = tourDemoData ? tourDemoData.subjects : subjects;
  const displayVisibleSubjects = tourDemoData ? tourDemoData.visibleSubjects : visibleSubjects;
  const displayStatuses = tourDemoData ? tourDemoData.statuses : statuses;
  const displaySlotTypes = tourDemoData ? tourDemoData.slotTypes : slotTypes;
  const displaySessions = tourDemoData ? tourDemoData.sessions : sessions;
  const displaySemesters = tourDemoData ? tourDemoData.semesters : semesters;
  const displayActiveSemester = tourDemoData ? tourDemoData.activeSemester : activeSemester;
  const displaySettings = tourDemoData ? tourDemoData.settings : settings;
  const displaySummary = tourDemoData ? tourDemoData.summary : summary;
  const displaySemesterSummaries = tourDemoData
    ? tourDemoData.semesterSummaries
    : semesterSummaries;
  const displayDailyStatsMap = tourDemoData ? tourDemoData.dailyStatsMap : dailyStatsMap;
  const displaySessionsByDate = tourDemoData ? tourDemoData.sessionsByDate : sessionsByDate;
  const displaySubjectMap = tourDemoData ? tourDemoData.subjectMap : subjectMap;
  const displayStatusMap = tourDemoData ? tourDemoData.statusMap : statusMap;
  const displaySlotTypeMap = tourDemoData ? tourDemoData.slotTypeMap : slotTypeMap;

  const statusSessionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of displaySessions) {
      counts.set(s.status_id, (counts.get(s.status_id) ?? 0) + 1);
    }
    return counts;
  }, [displaySessions]);

  const displayScopedSessions = useMemo(
    () => filterSessionsBySemester(displaySessions, displayActiveSemester),
    [displaySessions, displayActiveSemester]
  );

  const selectedSummarySubject = useMemo(() => {
    if (viewMode !== 'dashboard' || !selectedSummarySubjectId) return null;
    return (
      displaySummary.subjectMap.get(selectedSummarySubjectId)?.subject ??
      displayVisibleSubjects.find((s) => s.id === selectedSummarySubjectId) ??
      null
    );
  }, [viewMode, selectedSummarySubjectId, displaySummary, displayVisibleSubjects]);

  const selectedSummaryStats = useMemo(
    () =>
      selectedSummarySubject
        ? displaySummary.subjectMap.get(selectedSummarySubject.id) ?? null
        : null,
    [selectedSummarySubject, displaySummary]
  );

  const handleChangeView = useCallback((nextView: ViewMode) => {
    setNavView((prev) => ({
      mode: nextView,
      backStack: pushViewBackStack(prev.backStack, nextView),
    }));
    setMonthOverflowOpen(false);
    setPopoverState(null);
    setSuggestionPopoverState(null);
    setDraftSelection(null);
    if (nextView !== 'dashboard') {
      setSelectedSummarySubjectId(null);
    }
  }, []);

  const handleToday = useCallback(() => {
    setPopoverState(null);
    setSuggestionPopoverState(null);
    setDraftSelection(null);
    setAnchorDate(new Date());
  }, []);

  const handlePrevPeriod = useCallback(() => {
    setPopoverState(null);
    setSuggestionPopoverState(null);
    setDraftSelection(null);
    setAnchorDate((d) => (viewMode === 'month' ? shiftMonths(d, -1) : addDays(d, -7)));
    if (isTourActive) {
      setTourFeedback((prev) => ({
        ...prev,
        gestures:
          'Nice! Switched to the previous week — swipe the other direction or tap Next to continue.',
      }));
    }
  }, [isTourActive, viewMode]);

  const handleNextPeriod = useCallback(() => {
    setPopoverState(null);
    setSuggestionPopoverState(null);
    setDraftSelection(null);
    setAnchorDate((d) => (viewMode === 'month' ? shiftMonths(d, 1) : addDays(d, 7)));
    if (isTourActive) {
      setTourFeedback((prev) => ({
        ...prev,
        gestures:
          'Nice! Switched to the next week — swipe back anytime or tap Next to continue.',
      }));
    }
  }, [isTourActive, viewMode]);

  const handleSelectSemester = useCallback(
    async (semesterId: string | null) => {
      if (isTourActive) {
        setTourDemoRaw((prev) =>
          prev
            ? {
                ...prev,
                activeSemesterId: semesterId,
                settings: { ...prev.settings, active_semester_id: semesterId },
              }
            : prev
        );
        setTourFeedback((prev) => ({
          ...prev,
          semesters: semesterId
            ? 'Filtered back to Sem 4 (Demo) — only sessions inside that term count.'
            : 'Switched to All time — shows combined attendance across all terms.',
        }));
        return;
      }
      await updateAppSettings({ active_semester_id: semesterId });
      if (!semesterId) return;
      const sem =
        semesters.find((s) => s.id === semesterId) ?? (await db.semesters.get(semesterId));
      if (!sem) return;
      const currentAnchorStr = formatLocalDate(anchorDate);
      if (!isDateInSemester(currentAnchorStr, sem)) {
        setAnchorDate(
          isDateInSemester(todayStr, sem) ? new Date() : parseLocalDate(sem.start_date)
        );
      }
    },
    [anchorDate, isTourActive, semesters, todayStr]
  );

  const handleEnableSubject = useCallback(
    async (subj: Subject) => {
      if (isTourActive) {
        setTourDemoRaw((prev) =>
          prev
            ? {
                ...prev,
                subjects: prev.subjects.map((s) =>
                  s.id === subj.id
                    ? { ...s, disabled_mode: 'none', disabled_from: null }
                    : s
                ),
              }
            : prev
        );
        setTourFeedback((prev) => ({
          ...prev,
          subjects: `Re-enabled ${subj.name} — its sessions are included in the % again!`,
        }));
        return;
      }
      const prevMode = subj.disabled_mode;
      const prevFrom = subj.disabled_from;
      await setSubjectDisable(subj.id, 'none', null);
      showUndo(`Enabled ${subj.name}`, () =>
        setSubjectDisable(subj.id, prevMode, prevFrom)
      );
    },
    [isTourActive, showUndo]
  );

  const handleDisableSubject = useCallback(
    async (subj: Subject) => {
      if (isTourActive) {
        setTourDemoRaw((prev) =>
          prev
            ? {
                ...prev,
                subjects: prev.subjects.map((s) =>
                  s.id === subj.id
                    ? { ...s, disabled_mode: 'all', disabled_from: null }
                    : s
                ),
              }
            : prev
        );
        setTourFeedback((prev) => ({
          ...prev,
          subjects: `Disabled ${subj.name} — its history is excluded without deleting any sessions. Click again to re-enable.`,
        }));
        return;
      }
      const prevMode = subj.disabled_mode;
      const prevFrom = subj.disabled_from;
      await setSubjectDisable(subj.id, 'all', null);
      showUndo(`Disabled ${subj.name} (all history excluded)`, () =>
        setSubjectDisable(subj.id, prevMode, prevFrom)
      );
    },
    [isTourActive, showUndo]
  );

  const handleAddSubjectAction = useCallback(
    async (name: string, color?: string, semesterId: string | null = null): Promise<Subject> => {
      if (!isTourActive || !tourDemoRaw) {
        return addSubject(name, color, semesterId);
      }
      const scopedPool = filterSubjectsBySemester(tourDemoRaw.subjects, semesterId);
      const chosenColor =
        color || pickNextSubjectColor(scopedPool, name, tourDemoRaw.statuses);
      const created: Subject = {
        id: createId(),
        name: name.trim(),
        color: chosenColor,
        semester_id: semesterId ?? null,
        disabled_mode: 'none',
        disabled_from: null,
        created_at: Date.now(),
      };
      setTourDemoRaw((prev) =>
        prev ? { ...prev, subjects: [...prev.subjects, created] } : prev
      );
      return created;
    },
    [isTourActive, tourDemoRaw]
  );

  const handleRenameSubjectAction = useCallback(
    async (id: string, name: string) => {
      if (!isTourActive) return renameSubject(id, name);
      setTourDemoRaw((prev) =>
        prev
          ? {
              ...prev,
              subjects: prev.subjects.map((s) =>
                s.id === id ? { ...s, name: name.trim() } : s
              ),
            }
          : prev
      );
    },
    [isTourActive]
  );

  const handleUpdateSubjectColorAction = useCallback(
    async (id: string, color: string) => {
      if (!isTourActive) return updateSubjectColor(id, color);
      setTourDemoRaw((prev) =>
        prev
          ? {
              ...prev,
              subjects: prev.subjects.map((s) => (s.id === id ? { ...s, color } : s)),
            }
          : prev
      );
    },
    [isTourActive]
  );

  const handleUpdateSubjectSemesterAction = useCallback(
    async (id: string, semesterId: string | null) => {
      if (!isTourActive) return updateSubjectSemester(id, semesterId);
      setTourDemoRaw((prev) =>
        prev
          ? {
              ...prev,
              subjects: prev.subjects.map((s) =>
                s.id === id ? { ...s, semester_id: semesterId ?? null } : s
              ),
            }
          : prev
      );
    },
    [isTourActive]
  );

  const handleDeleteSubjectAction = useCallback(
    async (id: string) => {
      if (!isTourActive) return deleteSubjectAndSessions(id);
      setTourDemoRaw((prev) =>
        prev
          ? {
              ...prev,
              subjects: prev.subjects.filter((s) => s.id !== id),
              sessions: prev.sessions.filter((sess) => sess.subject_id !== id),
            }
          : prev
      );
    },
    [isTourActive]
  );

  const handleSaveStatusAction = useCallback(
    async (input: Omit<Status, 'id' | 'created_at'> & { id?: string }): Promise<Status> => {
      if (!isTourActive || !tourDemoRaw) return saveStatus(input);
      const cleanLabel = input.label.trim();
      if (!cleanLabel) {
        throw new Error('Status label is required.');
      }
      const dup = tourDemoRaw.statuses.find(
        (st) =>
          st.id !== input.id &&
          st.label.trim().toLowerCase() === cleanLabel.toLowerCase()
      );
      if (dup) {
        throw new Error(`A status named "${dup.label}" already exists.`);
      }
      if (input.id) {
        let updatedStatus: Status | undefined;
        setTourDemoRaw((prev) =>
          prev
            ? {
                ...prev,
                statuses: prev.statuses.map((st) => {
                  if (st.id !== input.id) return st;
                  const keepPending = isPendingStatus(st);
                  updatedStatus = {
                    ...st,
                    label: keepPending ? 'Pending' : cleanLabel,
                    category: keepPending ? 'EXCLUDED' : input.category,
                    color: input.color,
                  };
                  return updatedStatus;
                }),
              }
            : prev
        );
        if (updatedStatus) return updatedStatus;
      }
      const created: Status = {
        id: createId(),
        label: cleanLabel,
        category: input.category,
        color: input.color,
        created_at: Date.now(),
      };
      setTourDemoRaw((prev) =>
        prev ? { ...prev, statuses: [...prev.statuses, created] } : prev
      );
      return created;
    },
    [isTourActive, tourDemoRaw]
  );

  const handleDeleteStatusAction = useCallback(
    async (
      id: string,
      resolution: DeleteStatusResolution = { mode: 'reassign' }
    ) => {
      if (!isTourActive) {
        const deletedLabel = statusMap.get(id)?.label ?? 'status';
        const result = await deleteStatus(id, resolution);
        if (result.reassignedCount > 0 && result.targetStatusLabel) {
          showInfoToast(
            `Deleted "${deletedLabel}" — moved ${result.reassignedCount} session${
              result.reassignedCount === 1 ? '' : 's'
            } to ${result.targetStatusLabel}`
          );
        } else if (result.deletedCount > 0) {
          showInfoToast(
            `Deleted "${deletedLabel}" and ${result.deletedCount} session${
              result.deletedCount === 1 ? '' : 's'
            }`
          );
        }
        return result;
      }
      setTourDemoRaw((prev) => {
        if (!prev) return prev;
        const target = prev.statuses.find((st) => st.id === id);
        if (!target || isPendingStatus(target)) return prev;
        const remainingStatuses = prev.statuses.filter((st) => st.id !== id);
        if (resolution.mode === 'delete_sessions') {
          return {
            ...prev,
            statuses: remainingStatuses,
            sessions: prev.sessions.filter((sess) => sess.status_id !== id),
          };
        }
        let replacement = resolution.targetStatusId
          ? remainingStatuses.find((st) => st.id === resolution.targetStatusId)
          : undefined;
        let nextStatuses = remainingStatuses;
        if (!replacement) {
          replacement = findPendingStatus(remainingStatuses);
          if (!replacement) {
            replacement = {
              id: createId(),
              label: 'Pending',
              category: 'EXCLUDED',
              color: '#5f6368',
              created_at: Date.now(),
            };
            nextStatuses = [...remainingStatuses, replacement];
          }
        }
        const replacementId = replacement.id;
        return {
          ...prev,
          statuses: nextStatuses,
          sessions: prev.sessions.map((sess) =>
            sess.status_id === id ? { ...sess, status_id: replacementId } : sess
          ),
        };
      });
    },
    [isTourActive, showInfoToast, statusMap]
  );

  const handleReorderStatusesAction = useCallback(
    async (orderedIds: string[]) => {
      if (!isTourActive) return reorderStatuses(orderedIds);
      setTourDemoRaw((prev) => {
        if (!prev) return prev;
        const rank = new Map(orderedIds.map((id, idx) => [id, idx]));
        let nextIdx = orderedIds.length;
        const sorted = sortStatuses(prev.statuses);
        return {
          ...prev,
          statuses: sorted.map((st) => ({
            ...st,
            sort_order: rank.get(st.id) ?? nextIdx++,
          })),
        };
      });
    },
    [isTourActive]
  );

  const handleSaveSlotTypeAction = useCallback(
    async (
      input: Omit<SlotType, 'id' | 'created_at'> & { id?: string }
    ): Promise<SlotType> => {
      if (!isTourActive || !tourDemoRaw) return saveSlotType(input);
      const createdOrUpdated: SlotType = {
        id: input.id ?? createId(),
        name: input.name.trim(),
        start_time: input.start_time,
        end_time: input.end_time,
        weighting_mode: input.weighting_mode,
        default_duration_hours: input.default_duration_hours,
        created_at: Date.now(),
      };
      setTourDemoRaw((prev) => {
        if (!prev) return prev;
        const exists = Boolean(input.id && prev.slotTypes.some((s) => s.id === input.id));
        return {
          ...prev,
          slotTypes: exists
            ? prev.slotTypes.map((s) =>
                s.id === input.id ? { ...s, ...createdOrUpdated, created_at: s.created_at } : s
              )
            : [...prev.slotTypes, createdOrUpdated],
        };
      });
      setTourFeedback((prev) => ({
        ...prev,
        slots: 'Slot preset updated in demo — notice how slots guide clicking & point defaults!',
      }));
      return createdOrUpdated;
    },
    [isTourActive, tourDemoRaw]
  );

  const handleDeleteSlotTypeAction = useCallback(
    async (id: string) => {
      if (!isTourActive) return deleteSlotType(id);
      setTourDemoRaw((prev) =>
        prev
          ? {
              ...prev,
              slotTypes: prev.slotTypes.filter((s) => s.id !== id),
              sessions: prev.sessions.map((sess) =>
                sess.slot_type_id === id ? { ...sess, slot_type_id: null } : sess
              ),
            }
          : prev
      );
    },
    [isTourActive]
  );

  const handleSaveSemesterAction = useCallback(
    async (
      input: Omit<Semester, 'id' | 'created_at'> & { id?: string }
    ): Promise<Semester> => {
      if (!isTourActive) return saveSemester(input);
      const createdOrUpdated: Semester = {
        id: input.id ?? createId(),
        name: input.name.trim(),
        start_date: input.start_date,
        end_date: input.end_date,
        created_at: Date.now(),
      };
      setTourDemoRaw((prev) => {
        if (!prev) return prev;
        const exists = Boolean(input.id && prev.semesters.some((s) => s.id === input.id));
        return {
          ...prev,
          semesters: exists
            ? prev.semesters.map((s) =>
                s.id === input.id ? { ...s, ...createdOrUpdated, created_at: s.created_at } : s
              )
            : [...prev.semesters, createdOrUpdated],
        };
      });
      return createdOrUpdated;
    },
    [isTourActive]
  );

  const handleDeleteSemesterAction = useCallback(
    async (id: string) => {
      if (!isTourActive) return deleteSemester(id);
      setTourDemoRaw((prev) =>
        prev
          ? {
              ...prev,
              semesters: prev.semesters.filter((s) => s.id !== id),
              subjects: prev.subjects.map((subj) =>
                subj.semester_id === id ? { ...subj, semester_id: null } : subj
              ),
              activeSemesterId:
                prev.activeSemesterId === id ? null : prev.activeSemesterId,
            }
          : prev
      );
    },
    [isTourActive]
  );

  const handleUpdateSettingsAction = useCallback(
    async (patch: Partial<AppSettings>) => {
      if (!isTourActive) return updateAppSettings(patch);
      setTourDemoRaw((prev) =>
        prev ? { ...prev, settings: { ...prev.settings, ...patch, id: 'default' } } : prev
      );
    },
    [isTourActive]
  );

  const saveDemoSession = useCallback(
    (input: Omit<Session, 'id' | 'created_at' | 'updated_at'> & { id?: string }): Session => {
      const now = Date.now();
      const saved: Session = {
        id: input.id ?? createId(),
        date: input.date,
        start_time: input.start_time,
        end_time: input.end_time,
        slot_type_id: input.slot_type_id ?? null,
        subject_id: input.subject_id,
        status_id: input.status_id,
        points: input.points,
        note: input.note?.trim() || undefined,
        created_at: now,
        updated_at: now,
      };
      setTourDemoRaw((prev) => {
        if (!prev) return prev;
        const existing = input.id
          ? prev.sessions.find((s) => s.id === input.id)
          : undefined;
        return {
          ...prev,
          sessions: existing
            ? prev.sessions.map((s) =>
                s.id === input.id
                  ? { ...s, ...saved, created_at: s.created_at }
                  : s
              )
            : [...prev.sessions, saved],
        };
      });
      setTourFeedback((prev) => ({
        ...prev,
        timeline:
          'Nice! Your demo class was logged on the timeline and updated the percentages.',
      }));
      return saved;
    },
    []
  );

  const handleDraftChange = useCallback((draft: TimelineDraftSelection) => {
    setDraftSelection((prev) =>
      prev &&
      prev.date === draft.date &&
      prev.start_time === draft.start_time &&
      prev.end_time === draft.end_time &&
      prev.subjectName === draft.subjectName &&
      prev.subjectColor === draft.subjectColor &&
      prev.statusLabel === draft.statusLabel &&
      prev.statusColor === draft.statusColor &&
      prev.statusCategory === draft.statusCategory
        ? prev
        : draft
    );
  }, []);

  const handleRequestCreate = useCallback((req: TimelineCreateRequest) => {
    setSuggestionPopoverState(null);
    setDraftSelection({
      date: req.date,
      start_time: req.start_time,
      end_time: req.end_time,
    });
    setPopoverState({
      mode: 'create',
      date: req.date,
      start_time: req.start_time,
      end_time: req.end_time,
      slot_type_id: req.slot_type_id,
      anchorRect: req.anchorRect,
    });
  }, []);

  const handleRequestEdit = useCallback((req: TimelineEditRequest) => {
    setSuggestionPopoverState(null);
    setDraftSelection(null);
    setPopoverState({
      mode: 'edit',
      session: req.session,
      date: req.session.date,
      start_time: req.session.start_time,
      end_time: req.session.end_time,
      slot_type_id: req.session.slot_type_id,
      anchorRect: req.anchorRect,
    });
  }, []);

  const handleSessionDragUpdate = useCallback(
    async ({
      session,
      date,
      start_time,
      end_time,
      mode,
    }: TimelineSessionUpdateRequest) => {
      const previousSnapshot = { ...session };
      const previousSlot = session.slot_type_id
        ? displaySlotTypeMap.get(session.slot_type_id)
        : undefined;
      const matchedSlot = displaySlotTypes.find(
        (sl) => sl.start_time === start_time && sl.end_time === end_time
      );
      const nextPoints = computePointsAfterSessionUpdate(
        session,
        start_time,
        end_time,
        mode,
        previousSlot,
        matchedSlot
      );
      const keepPreviousSlot =
        previousSlot &&
        (mode === 'resize' ||
          (mode === 'duplicate' &&
            start_time === session.start_time &&
            end_time === session.end_time));
      const nextSlotId = matchedSlot?.id ?? (keepPreviousSlot ? previousSlot.id : null);

      if (isTourActive) {
        saveDemoSession({
          id: mode === 'duplicate' ? undefined : session.id,
          date,
          start_time,
          end_time,
          slot_type_id: nextSlotId,
          subject_id: session.subject_id,
          status_id: session.status_id,
          points: nextPoints,
          note: session.note,
        });
        setTourFeedback((prev) => ({
          ...prev,
          gestures:
            mode === 'resize'
              ? 'Nice! Demo session resized — you can also hold & drag pills across days or swipe the date rail.'
              : 'Nice! Demo session moved — try swiping the left date rail to switch weeks too.',
        }));
        return;
      }

      if (mode === 'duplicate') {
        const created = await saveSession({
          date,
          start_time,
          end_time,
          slot_type_id: nextSlotId,
          subject_id: session.subject_id,
          status_id: session.status_id,
          points: nextPoints,
          note: session.note,
        });
        showUndo(
          `Session duplicated to ${formatShortDateLabel(date)}, ${start_time}`,
          () => deleteSession(created.id)
        );
        return;
      }

      await saveSession({
        id: session.id,
        date,
        start_time,
        end_time,
        slot_type_id: nextSlotId,
        subject_id: session.subject_id,
        status_id: session.status_id,
        points: nextPoints,
        note: session.note,
      });
      const label =
        mode === 'move'
          ? `Session rescheduled to ${formatShortDateLabel(date)}, ${start_time}`
          : `Session updated to ${start_time}–${end_time}`;
      showUndo(label, () => restoreSession(previousSnapshot));
    },
    [displaySlotTypeMap, displaySlotTypes, isTourActive, saveDemoSession, showUndo]
  );

  const openQuickCreate = useCallback(
    (targetDateStr = formatLocalDate(anchorDate), prefillSubjectId?: string) => {
      const firstSlot = displaySlotTypes[0];
      const start_time = firstSlot ? firstSlot.start_time : '09:00';
      const end_time = firstSlot ? firstSlot.end_time : '10:00';
      setDraftSelection({ date: targetDateStr, start_time, end_time });
      setPopoverState({
        mode: 'create',
        date: targetDateStr,
        start_time,
        end_time,
        slot_type_id: firstSlot?.id ?? null,
        subject_id: prefillSubjectId,
        anchorRect: {
          left: typeof window !== 'undefined' ? Math.min(280, window.innerWidth / 2) : 200,
          top: 96,
          width: 1,
          height: 1,
        },
      });
    },
    [anchorDate, displaySlotTypes]
  );

  const handleDismissBackLayers = useCallback(
    (layers: BackLayer[]) => {
      let viewPopCount = 0;
      for (const layer of layers) {
        switch (layer) {
          case 'popover':
            setPopoverState(null);
            setDraftSelection(null);
            break;
          case 'suggestion-overlap':
            setSuggestionOverlapState(null);
            break;
          case 'suggestion-popover':
            setSuggestionPopoverState(null);
            break;
          case 'month-overflow':
            setMonthOverflowOpen(false);
            setCloseMonthOverflowSignal((n) => n + 1);
            break;
          case 'subject-detail':
            setSelectedSummarySubjectId(null);
            break;
          case 'shortcuts':
            setShortcutsOpen(false);
            break;
          case 'go-to-date':
            setGoToDateOpen(false);
            break;
          case 'manage':
            setManageState((s) => ({ ...s, open: false }));
            break;
          case 'feedback':
            setFeedbackOpen(false);
            break;
          case 'rooms':
            setRoomsOpen(false);
            setRoomsInitialRoomId(null);
            break;
          case 'cloud-sync':
            if (cloudSyncDismissLockedRef.current) {
              showInfoToast('Save your recovery codes and confirm before closing.');
              break;
            }
            setCloudSyncOpen(false);
            setCloudSyncIntent('default');
            break;
          case 'backup':
            setBackupOpen(false);
            break;
          case 'pwa-install':
            setInstallModalOpen(false);
            break;
          case 'welcome':
            dismissOnboarding();
            break;
          case 'tour':
            closeTour();
            break;
          case 'sidebar':
            setSidebarOpen(false);
            break;
          case 'view:month':
          case 'view:dashboard':
            viewPopCount += 1;
            break;
        }
      }
      if (viewPopCount > 0) {
        setNavView((prev) => {
          const nextStack = prev.backStack.slice(
            0,
            Math.max(0, prev.backStack.length - viewPopCount)
          );
          const nextMode: ViewMode =
            nextStack.length > 0 ? nextStack[nextStack.length - 1] : 'grid';
          return { mode: nextMode, backStack: nextStack };
        });
        setMonthOverflowOpen(false);
        setSelectedSummarySubjectId(null);
        setPopoverState(null);
        setDraftSelection(null);
      }
    },
    [closeTour, dismissOnboarding, showInfoToast]
  );

  const dismissBackLayersRef = useRef(handleDismissBackLayers);
  dismissBackLayersRef.current = handleDismissBackLayers;

  const showExitPromptRef = useRef(() => {
    setUndoToast({
      id: Date.now() + Math.random(),
      message: 'Swipe or press back again to exit',
      durationMs: EXIT_BACK_GRACE_MS,
    });
  });

  const backNavControllerRef = useRef<ReturnType<typeof createBackNavController> | null>(
    null
  );
  if (typeof window !== 'undefined' && !backNavControllerRef.current) {
    backNavControllerRef.current = createBackNavController({
      history: window.history,
      onDismissLayers: (layers) => dismissBackLayersRef.current(layers),
      onExitPrompt: () => showExitPromptRef.current(),
    });
  }

  useEffect(() => {
    const controller = backNavControllerRef.current;
    if (!controller || typeof window === 'undefined') return;

    const onPopState = (ev: PopStateEvent) => {
      controller.handlePopState(ev.state);
    };
    const onUserInteract = () => {
      controller.noteUserInteraction();
    };

    window.addEventListener('popstate', onPopState);
    const interactionEvents = ['click', 'touchend', 'pointerup', 'keydown'] as const;
    for (const eventName of interactionEvents) {
      window.addEventListener(eventName, onUserInteract, {
        capture: true,
        passive: true,
      });
    }

    return () => {
      window.removeEventListener('popstate', onPopState);
      for (const eventName of interactionEvents) {
        window.removeEventListener(eventName, onUserInteract, { capture: true });
      }
    };
  }, []);

  const activeBackLayers = useMemo(
    () =>
      computeActiveBackLayers({
        viewBackStack: navView.backStack,
        sidebarDrawerOpen: isDrawerLayout && sidebarOpen && !tourState.open,
        tourOpen: tourState.open,
        welcomeOpen,
        pwaInstallOpen: installModalOpen,
        backupOpen,
        cloudSyncOpen,
        roomsOpen,
        manageOpen: manageState.open,
        feedbackOpen,
        goToDateOpen,
        shortcutsOpen,
        monthOverflowOpen: viewMode === 'month' && monthOverflowOpen,
        subjectDetailOpen: Boolean(selectedSummarySubject),
        suggestionPopoverOpen: Boolean(suggestionPopoverState),
        suggestionOverlapOpen: Boolean(suggestionOverlapState),
        popoverOpen: Boolean(popoverState),
      }),
    [
      backupOpen,
      cloudSyncOpen,
      feedbackOpen,
      goToDateOpen,
      installModalOpen,
      isDrawerLayout,
      manageState.open,
      monthOverflowOpen,
      navView.backStack,
      popoverState,
      roomsOpen,
      selectedSummarySubject,
      shortcutsOpen,
      sidebarOpen,
      suggestionOverlapState,
      suggestionPopoverState,
      tourState.open,
      viewMode,
      welcomeOpen,
    ]
  );

  const exitGuardEnabled =
    isDrawerLayout || isCoarsePointer || isStandaloneDisplayMode();

  useLayoutEffect(() => {
    backNavControllerRef.current?.sync({
      activeLayers: activeBackLayers,
      exitGuardEnabled,
    });
  }, [activeBackLayers, exitGuardEnabled]);

  // Google Calendar-style keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      const focusedSessionId = activeEl?.dataset?.sessionId;
      const focusedSession = focusedSessionId
        ? displaySessions.find((s) => s.id === focusedSessionId)
        : undefined;

      const hasOpenModalOrPopover = Boolean(
        popoverState ||
          suggestionPopoverState ||
          suggestionOverlapState ||
          Boolean(selectedSummarySubject) ||
          roomsOpen ||
          manageState.open ||
          backupOpen ||
          cloudSyncOpen ||
          shortcutsOpen ||
          goToDateOpen ||
          installModalOpen ||
          feedbackOpen ||
          welcomeOpen ||
          tourState.open
      );

      const action = resolveGlobalShortcut(e, {
        isEditableTarget: isEditableEventTarget(e.target),
        hasOpenModalOrPopover,
        hasActiveUndo: Boolean(undoToast?.onUndo),
        hasFocusedSession: Boolean(focusedSession),
      });

      if (!action) return;

      switch (action) {
        case 'DISMISS':
          if (popoverState) {
            e.preventDefault();
            setPopoverState(null);
            setDraftSelection(null);
          } else if (suggestionOverlapState) {
            e.preventDefault();
            setSuggestionOverlapState(null);
          } else if (suggestionPopoverState) {
            e.preventDefault();
            setSuggestionPopoverState(null);
          } else if (selectedSummarySubject) {
            e.preventDefault();
            setSelectedSummarySubjectId(null);
          } else if (roomsOpen) {
            e.preventDefault();
            setRoomsOpen(false);
            setRoomsInitialRoomId(null);
          } else if (feedbackOpen) {
            e.preventDefault();
            setFeedbackOpen(false);
          } else if (manageState.open) {
            e.preventDefault();
            setManageState((s) => ({ ...s, open: false }));
          } else if (shortcutsOpen) {
            e.preventDefault();
            setShortcutsOpen(false);
          } else if (goToDateOpen) {
            e.preventDefault();
            setGoToDateOpen(false);
          } else if (cloudSyncOpen) {
            e.preventDefault();
            setCloudSyncOpen(false);
            setCloudSyncIntent('default');
          } else if (backupOpen) {
            e.preventDefault();
            setBackupOpen(false);
          } else if (installModalOpen) {
            e.preventDefault();
            setInstallModalOpen(false);
          } else if (tourState.open) {
            e.preventDefault();
            closeTour();
          } else if (welcomeOpen) {
            e.preventDefault();
            dismissOnboarding();
          }
          break;

        case 'SHOW_SHORTCUTS':
          if (shortcutsOpen) {
            e.preventDefault();
            setShortcutsOpen(false);
          } else if (!hasOpenModalOrPopover) {
            e.preventDefault();
            setShortcutsOpen(true);
          }
          break;

        case 'UNDO':
          if (undoToast?.onUndo) {
            e.preventDefault();
            const undoFn = undoToast.onUndo;
            setUndoToast(null);
            void undoFn();
          }
          break;

        case 'TODAY':
          e.preventDefault();
          handleToday();
          break;

        case 'NEXT_PERIOD':
          e.preventDefault();
          handleNextPeriod();
          break;

        case 'PREV_PERIOD':
          e.preventDefault();
          handlePrevPeriod();
          break;

        case 'GO_TO_DATE':
          e.preventDefault();
          setGoToDateOpen(true);
          break;

        case 'VIEW_TIMELINE':
          e.preventDefault();
          handleChangeView('grid');
          break;

        case 'VIEW_MONTH':
          e.preventDefault();
          handleChangeView('month');
          break;

        case 'VIEW_SUMMARY':
          e.preventDefault();
          handleChangeView('dashboard');
          break;

        case 'CREATE_SESSION':
          e.preventDefault();
          openQuickCreate(formatLocalDate(anchorDate));
          break;

        case 'OPEN_SETTINGS':
          e.preventDefault();
          setManageState({ open: true, tab: 'slots' });
          break;

        case 'EDIT_FOCUSED_SESSION':
          if (focusedSession && activeEl) {
            e.preventDefault();
            const rect = activeEl.getBoundingClientRect();
            setDraftSelection(null);
            setPopoverState({
              mode: 'edit',
              session: focusedSession,
              date: focusedSession.date,
              start_time: focusedSession.start_time,
              end_time: focusedSession.end_time,
              slot_type_id: focusedSession.slot_type_id,
              anchorRect: {
                left: rect.left,
                top: rect.top,
                width: rect.width,
                height: rect.height,
              },
            });
          }
          break;

        case 'DELETE_FOCUSED_SESSION':
          if (focusedSession) {
            e.preventDefault();
            if (isTourActive) {
              setTourDemoRaw((prev) =>
                prev
                  ? {
                      ...prev,
                      sessions: prev.sessions.filter((s) => s.id !== focusedSession.id),
                    }
                  : prev
              );
            } else {
              const snapshot = { ...focusedSession };
              void deleteSession(focusedSession.id).then(() => {
                showUndo('Session deleted', () => restoreSession(snapshot));
              });
            }
          }
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    anchorDate,
    backupOpen,
    closeTour,
    cloudSyncOpen,
    dismissOnboarding,
    displaySessions,
    feedbackOpen,
    goToDateOpen,
    handleChangeView,
    handleNextPeriod,
    handlePrevPeriod,
    handleToday,
    installModalOpen,
    isTourActive,
    manageState.open,
    openQuickCreate,
    popoverState,
    selectedSummarySubject,
    shortcutsOpen,
    showUndo,
    tourState.open,
    undoToast,
    welcomeOpen,
  ]);

  return (
    <div className="h-full min-h-0 w-screen overflow-hidden flex flex-col bg-gcal-shell text-gcal-text pt-[env(safe-area-inset-top)]">
      <TopBar
        todayDate={todayDate}
        anchorDate={anchorDate}
        weekDates={weekDates}
        viewMode={viewMode}
        sidebarOpen={sidebarOpen}
        fileSync={fileSync}
        onToggleSidebar={() => {
          if (tourState.open && tourSteps[tourState.stepIndex]?.id === 'menu') {
            handleTourStepChange(tourState.stepIndex + 1);
            return;
          }
          setSidebarOpen((v) => {
            const next = !v;
            if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
              desktopSidebarPrefRef.current = next;
            }
            return next;
          });
        }}
        onToday={handleToday}
        onPrevPeriod={handlePrevPeriod}
        onNextPeriod={handleNextPeriod}
        onChangeView={handleChangeView}
        onOpenGoToDate={() => setGoToDateOpen(true)}
        onOpenSettings={() => setManageState({ open: true, tab: 'slots' })}
        onOpenBackup={() => setBackupOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onOpenTour={startTour}
        onOpenAbout={() => setManageState({ open: true, tab: 'about' })}
        onShareApp={() => void handleShareApp()}
        onRetryFileSync={() => void retryFileSync()}
        onOpenSyncModal={() => {
          setCloudSyncIntent('default');
          setCloudSyncOpen(true);
        }}
        onOpenRooms={() => {
          setRoomsInitialRoomId(null);
          setRoomsOpen(true);
        }}
        roomsBadgeCount={isTourActive ? 0 : roomsHook.roomsBadgeCount}
        showInstallAction={
          pwaInstall.hasNativePrompt &&
          !pwaInstall.isStandalone &&
          !pwaInstall.installedInSession
        }
        onInstallApp={handleInstallAppClick}
      />

      <div className="flex-1 min-h-0 flex gap-0 lg:gap-2 px-2 sm:px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Sidebar
          open={sidebarOpen}
          anchorDate={anchorDate}
          todayStr={todayStr}
          weekStartsOn={displaySettings.week_starts_on}
          targetPercentage={displaySettings.target_percentage}
          subjects={displayVisibleSubjects}
          statuses={displayStatuses}
          semesters={displaySemesters}
          activeSemester={displayActiveSemester}
          summary={displaySummary}
          fileSync={fileSync}
          onCloseMobile={() => {
            if (typeof window !== 'undefined' && window.innerWidth < 1024) {
              setSidebarOpen(false);
            }
          }}
          onSelectDate={(d) => {
            setPopoverState(null);
            setDraftSelection(null);
            setAnchorDate(d);
            if (viewMode === 'dashboard') {
              handleChangeView('grid');
            }
          }}
          onQuickCreate={() => openQuickCreate(todayStr)}
          onAddSubject={async (name) => {
            await handleAddSubjectAction(
              name,
              undefined,
              displayActiveSemester?.id ?? null
            );
          }}
          onUpdateSubjectColor={handleUpdateSubjectColorAction}
          onRequestDisableSubject={(subj) => void handleDisableSubject(subj)}
          onEnableSubject={handleEnableSubject}
          onSelectSemester={handleSelectSemester}
          onOpenManageTab={(tab, focusSubjectId) =>
            setManageState({
              open: true,
              tab,
              focusSubjectId: focusSubjectId ?? null,
            })
          }
          onOpenSettings={() => setManageState({ open: true, tab: 'slots' })}
          onOpenBackup={() => setBackupOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onOpenTour={startTour}
          onOpenSyncModal={() => {
            setCloudSyncIntent('default');
            setCloudSyncOpen(true);
          }}
          onOpenRooms={() => {
            setRoomsInitialRoomId(null);
            setRoomsOpen(true);
          }}
          roomsBadgeCount={isTourActive ? 0 : roomsHook.roomsBadgeCount}
          onApplyStarterSubjects={async () => {
            await handleApplyStarterSubjects();
          }}
          onApplyStarterStatuses={async () => {
            await handleApplyStarterStatuses();
          }}
          canInstallApp={pwaInstall.canManualInstall}
          hasNativeInstallPrompt={pwaInstall.hasNativePrompt}
          onInstallApp={handleInstallAppClick}
          onShareApp={() => void handleShareApp()}
        />

        <main className="flex-1 min-w-0 min-h-0 flex flex-col gap-2">
          {!isTourActive &&
            (roomsHook.unconfiguredRooms.length > 0 ||
              roomsHook.pendingApprovalCount > 0) && (
              <div className="px-3.5 py-2 rounded-2xl bg-gcal-blueTint/55 border border-gcal-blue/25 flex flex-wrap items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2 text-[12px] text-gcal-text min-w-0">
                  <Users className="w-4 h-4 text-gcal-blue shrink-0" />
                  <span className="truncate">
                    {roomsHook.unconfiguredRooms.length > 0
                      ? `Accepted into "${roomsHook.unconfiguredRooms[0].name}" — choose which subjects to inherit.`
                      : `${roomsHook.pendingApprovalCount} pending room join request${
                          roomsHook.pendingApprovalCount === 1 ? '' : 's'
                        } waiting for your approval.`}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRoomsInitialRoomId(
                      roomsHook.unconfiguredRooms[0]?.id ?? null
                    );
                    setRoomsOpen(true);
                  }}
                  className="h-7 px-3 rounded-full bg-gcal-blue text-gcal-onBlue text-[11px] font-medium hover:bg-gcal-blueBright shrink-0"
                >
                  {roomsHook.unconfiguredRooms.length > 0
                    ? 'Configure subjects'
                    : 'Review requests'}
                </button>
              </div>
            )}

          {viewMode === 'grid' ? (
            <HorizontalTimeline
              weekDates={weekDates}
              todayStr={todayStr}
              timelineStartHour={displaySettings.timeline_start_hour}
              timelineEndHour={displaySettings.timeline_end_hour}
              sessionsByDate={displaySessionsByDate}
              suggestionStacksByDate={
                isTourActive ? undefined : roomsHook.suggestionStacksByDate
              }
              updateSuggestionsByDate={
                isTourActive ? undefined : roomsHook.updateSuggestionsByDate
              }
              subjectMap={displaySubjectMap}
              statusMap={displayStatusMap}
              slotTypes={displaySlotTypes}
              activeSemester={displayActiveSemester}
              draftSelection={popoverState?.mode === 'create' ? draftSelection : null}
              editingSessionId={
                popoverState?.mode === 'edit' ? popoverState.session?.id ?? null : null
              }
              onRequestCreate={handleRequestCreate}
              onRequestEdit={handleRequestEdit}
              onUpdateSessionTime={handleSessionDragUpdate}
              onInspectSuggestion={handleInspectSuggestion}
              onAcceptSuggestion={handleAcceptSuggestionAction}
              onRejectSuggestion={handleRejectSuggestionAction}
              onApplySuggestionUpdate={handleApplySuggestionUpdateAction}
              onDismissSuggestionUpdate={handleDismissSuggestionUpdateAction}
              onDragStartDismiss={() => {
                setPopoverState(null);
                setSuggestionPopoverState(null);
                setDraftSelection(null);
              }}
              onPrevPeriod={handlePrevPeriod}
              onNextPeriod={handleNextPeriod}
            />
          ) : viewMode === 'month' ? (
            <MonthView
              anchorDate={anchorDate}
              todayStr={todayStr}
              weekStartsOn={displaySettings.week_starts_on}
              targetPercentage={displaySettings.target_percentage}
              sessionsByDate={displaySessionsByDate}
              dailyStatsMap={displayDailyStatsMap}
              subjectMap={displaySubjectMap}
              statusMap={displayStatusMap}
              slotTypes={displaySlotTypes}
              activeSemester={displayActiveSemester}
              editingSessionId={
                popoverState?.mode === 'edit' ? popoverState.session?.id ?? null : null
              }
              popoverOpen={Boolean(popoverState)}
              pendingSuggestionsByDate={
                isTourActive ? undefined : pendingSuggestionsCountByDate
              }
              onRequestCreate={handleRequestCreate}
              onRequestEdit={handleRequestEdit}
              onUpdateSessionDate={handleSessionDragUpdate}
              onOpenWeekForDate={(d) => {
                if (isTourActive && tourSteps[tourState.stepIndex]?.id === 'month') {
                  setTourFeedback((prev) => ({
                    ...prev,
                    month:
                      'In your real calendar, tapping a date number jumps straight to that week on the Timeline.',
                  }));
                  return;
                }
                setAnchorDate(d);
                handleChangeView('grid');
              }}
              onPrevPeriod={handlePrevPeriod}
              onNextPeriod={handleNextPeriod}
              onOverflowOpenChange={setMonthOverflowOpen}
              closeOverflowSignal={closeMonthOverflowSignal}
              tourBottomPadding={isTourActive}
            />
          ) : (
            <DashboardView
              summary={displaySummary}
              todayStr={todayStr}
              targetPercentage={displaySettings.target_percentage}
              semesters={displaySemesters}
              activeSemester={displayActiveSemester}
              semesterSummaries={displaySemesterSummaries}
              onSelectSemester={handleSelectSemester}
              onOpenManageSemesters={() =>
                setManageState({ open: true, tab: 'semesters' })
              }
              onSelectSubject={(subj) => setSelectedSummarySubjectId(subj.id)}
              onRequestDisableSubject={(subj) => void handleDisableSubject(subj)}
              onEnableSubject={handleEnableSubject}
              onOpenManageSubjects={() =>
                setManageState({ open: true, tab: 'subjects' })
              }
              onQuickLog={() => openQuickCreate(todayStr)}
              onApplyStarter={() => handleApplyStarterSetup()}
              onApplyPresetTemplate={
                isBlankWorkspace
                  ? () =>
                      handleApplyPresetTemplate(SEM8_TEMPLATE_ID, {
                        includeSessions: true,
                      })
                  : undefined
              }
              tourBottomPadding={isTourActive}
            />
          )}
        </main>
      </div>

      {/* Floating + Log session FAB on narrow screens when sidebar is collapsed */}
      {!sidebarOpen && viewMode !== 'dashboard' && (
        <button
          type="button"
          onClick={() => openQuickCreate(todayStr)}
          title="Log session (c)"
          aria-label="Log session"
          className="lg:hidden fixed right-4 bottom-[max(1.25rem,calc(env(safe-area-inset-bottom)+0.75rem))] z-30 w-14 h-14 rounded-2xl bg-gcal-elevated hover:bg-gcal-hover shadow-gcal-fab text-gcal-blueBright flex items-center justify-center transition-transform active:scale-95 border border-gcal-borderLight dark:border-gcal-border"
        >
          <Plus className="w-6 h-6" />
        </button>
      )}

      {/* Subject Detail Modal (Summary drill-down) */}
      <SubjectDetailModal
        subject={selectedSummarySubject}
        summaryStats={selectedSummaryStats}
        sessions={displayScopedSessions}
        statuses={displayStatuses}
        slotTypes={displaySlotTypes}
        todayStr={todayStr}
        targetPercentage={displaySettings.target_percentage}
        activeSemester={displayActiveSemester}
        readOnly={isTourActive}
        onClose={() => setSelectedSummarySubjectId(null)}
        onLogSession={(subj) => {
          const targetDate =
            displayActiveSemester && !isDateInSemester(todayStr, displayActiveSemester)
              ? todayStr < displayActiveSemester.start_date
                ? displayActiveSemester.start_date
                : displayActiveSemester.end_date
              : todayStr;
          openQuickCreate(targetDate, subj.id);
        }}
        onEditSession={(session, anchorRect) => {
          handleRequestEdit({ session, anchorRect });
        }}
        onJumpToDate={(dateStr) => {
          setSelectedSummarySubjectId(null);
          setAnchorDate(parseLocalDate(dateStr));
          handleChangeView('grid');
        }}
        onRequestDisableSubject={(subj) => void handleDisableSubject(subj)}
        onEnableSubject={handleEnableSubject}
      />

      {/* Anchored Google Calendar-style Session Create/Edit Popover */}
      <SessionPopover
        state={popoverState}
        todayStr={todayStr}
        weekStartsOn={displaySettings.week_starts_on}
        subjects={displaySubjects}
        statuses={displayStatuses}
        slotTypes={displaySlotTypes}
        semesters={displaySemesters}
        activeSemester={displayActiveSemester}
        existingSessions={displaySessions}
        onClose={() => {
          setPopoverState(null);
          setDraftSelection(null);
        }}
        onDraftChange={handleDraftChange}
        onSave={async (payload) => {
          const { isDuplicate, ...sessionInput } = payload;
          if (isTourActive) {
            saveDemoSession({
              id: isDuplicate ? undefined : sessionInput.id,
              date: sessionInput.date,
              start_time: sessionInput.start_time,
              end_time: sessionInput.end_time,
              slot_type_id: sessionInput.slot_type_id,
              subject_id: sessionInput.subject_id,
              status_id: sessionInput.status_id,
              points: sessionInput.points,
              note: sessionInput.note,
            });
            return;
          }
          const existing =
            sessionInput.id !== undefined
              ? sessions.find((s) => s.id === sessionInput.id)
              : undefined;
          const saved = await saveSession(sessionInput);
          if (existing) {
            const snapshot = { ...existing };
            showUndo('Session updated', () => restoreSession(snapshot));
          } else if (isDuplicate) {
            showUndo(
              `Session duplicated to ${formatShortDateLabel(saved.date)}, ${saved.start_time}`,
              () => deleteSession(saved.id)
            );
          } else {
            showUndo('Session logged', () => deleteSession(saved.id));
          }
        }}
        onSaveRecurring={async (payload) => {
          const { anchorId, dates, rule, ...baseInput } = payload;
          if (isTourActive) {
            const recurrenceId = createId();
            const now = Date.now();
            setTourDemoRaw((prev) => {
              if (!prev) return prev;
              const pendingStatusId =
                findPendingStatus(prev.statuses)?.id ?? baseInput.status_id;
              const nextSessions = prev.sessions.map((s) =>
                anchorId && s.id === anchorId
                  ? {
                      ...s,
                      ...baseInput,
                      recurrence_id: recurrenceId,
                      recurrence_rule: rule,
                      updated_at: now,
                    }
                  : s
              );
              const extraDates = anchorId
                ? dates.filter((d) => d !== baseInput.date)
                : dates;
              const added: Session[] = extraDates.map((d, idx) => ({
                id: createId(),
                date: d,
                start_time: baseInput.start_time,
                end_time: baseInput.end_time,
                slot_type_id: baseInput.slot_type_id ?? null,
                subject_id: baseInput.subject_id,
                status_id: d > todayStr ? pendingStatusId : baseInput.status_id,
                points: baseInput.points,
                note: baseInput.note?.trim() || undefined,
                recurrence_id: recurrenceId,
                recurrence_rule: rule,
                created_at: now + idx,
                updated_at: now + idx,
              }));
              return { ...prev, sessions: [...nextSessions, ...added] };
            });
            setTourFeedback((prev) => ({
              ...prev,
              timeline: 'Logged repeating demo sessions on the timeline!',
            }));
            return;
          }
          const { created, updatedAnchorPrevious } = await saveRecurringSessions(
            { ...baseInput, id: anchorId },
            dates,
            rule,
            todayStr
          );
          const totalCount = created.length + (updatedAnchorPrevious ? 1 : 0);
          showUndo(
            `Logged ${totalCount} repeating session${totalCount === 1 ? '' : 's'}`,
            async () => {
              await deleteSessions(created.map((s) => s.id));
              if (updatedAnchorPrevious) {
                await restoreSession(updatedAnchorPrevious);
              }
            }
          );
        }}
        onUpdateRecurring={async (
          targetSession: Session,
          patch: Omit<Session, 'id' | 'created_at' | 'updated_at'>,
          scope: RecurrenceScope
        ) => {
          if (isTourActive) {
            const now = Date.now();
            setTourDemoRaw((prev) => {
              if (!prev) return prev;
              if (scope === 'single' || !targetSession.recurrence_id) {
                return {
                  ...prev,
                  sessions: prev.sessions.map((s) =>
                    s.id === targetSession.id ? { ...s, ...patch, updated_at: now } : s
                  ),
                };
              }
              return {
                ...prev,
                sessions: prev.sessions.map((s) => {
                  const matches =
                    s.recurrence_id === targetSession.recurrence_id &&
                    (scope === 'all' || s.date >= targetSession.date);
                  return matches
                    ? {
                        ...s,
                        start_time: patch.start_time,
                        end_time: patch.end_time,
                        slot_type_id: patch.slot_type_id ?? null,
                        subject_id: patch.subject_id,
                        status_id: patch.status_id,
                        points: patch.points,
                        note: patch.note,
                        updated_at: now,
                      }
                    : s;
                }),
              };
            });
            return;
          }
          const { previous, updatedCount } = await updateRecurringSessions(
            targetSession,
            patch,
            scope
          );
          showUndo(
            updatedCount === 1
              ? 'Session updated'
              : `Updated ${updatedCount} sessions in series`,
            () => restoreSessions(previous)
          );
        }}
        onReconcileRecurring={async (
          targetSession: Session,
          patch: Omit<Session, 'id' | 'created_at' | 'updated_at'>,
          nextRule: RecurrenceRule | null,
          scope: RecurrenceScope,
          targetSemester: Semester | null
        ) => {
          if (isTourActive) {
            const seriesId = targetSession.recurrence_id;
            if (!seriesId) return;
            const now = Date.now();
            setTourDemoRaw((prev) => {
              if (!prev) return prev;
              const seriesSessions = prev.sessions.filter(
                (s) => s.recurrence_id === seriesId
              );
              const hasEarlier = seriesSessions.some(
                (s) => s.date < targetSession.date
              );
              const nextRecurrenceId =
                nextRule === null
                  ? null
                  : scope === 'following' && hasEarlier
                    ? createId()
                    : seriesId;
              const otherSessions = prev.sessions.filter(
                (s) =>
                  s.recurrence_id !== seriesId ||
                  (scope === 'following' && s.date < targetSession.date)
              );
              const plan = planSeriesReconciliation({
                seriesSessions,
                otherSessions,
                targetSession,
                patch,
                nextRule,
                nextRecurrenceId,
                scope,
                targetSemester,
                nowMs: now,
              });
              const deleteSet = new Set(plan.toDeleteIds);
              const updateMap = new Map(plan.toUpdate.map((u) => [u.id, u]));
              const inserted: Session[] = plan.datesToInsert.map((d, idx) => ({
                id: createId(),
                date: d,
                start_time: patch.start_time,
                end_time: patch.end_time,
                slot_type_id: patch.slot_type_id ?? null,
                subject_id: patch.subject_id,
                status_id: patch.status_id,
                points: patch.points,
                note: patch.note?.trim() || undefined,
                recurrence_id: nextRecurrenceId,
                recurrence_rule: nextRule,
                created_at: now + idx,
                updated_at: now + idx,
              }));
              return {
                ...prev,
                sessions: [
                  ...prev.sessions
                    .filter((s) => !deleteSet.has(s.id))
                    .map((s) => updateMap.get(s.id) ?? s),
                  ...inserted,
                ],
              };
            });
            return;
          }
          const { previousSnapshots, createdIds, resultingCount } =
            await reconcileRecurringSeries({
              targetSession,
              patch,
              nextRule,
              scope,
              targetSemester,
              todayStr,
            });
          showUndo(
            nextRule === null
              ? scope === 'single'
                ? 'Detached session from repeat series'
                : 'Removed repeat series'
              : `Updated repeat schedule (${resultingCount} session${
                  resultingCount === 1 ? '' : 's'
                })`,
            async () => {
              await deleteSessions(createdIds);
              await restoreSessions(previousSnapshots);
            }
          );
        }}
        onDelete={async (id) => {
          if (isTourActive) {
            setTourDemoRaw((prev) =>
              prev
                ? { ...prev, sessions: prev.sessions.filter((s) => s.id !== id) }
                : prev
            );
            return;
          }
          const existing = sessions.find((s) => s.id === id);
          await deleteSession(id);
          if (existing) {
            const snapshot = { ...existing };
            showUndo('Session deleted', () => restoreSession(snapshot));
          }
        }}
        onDeleteRecurring={async (targetSession, scope) => {
          if (isTourActive) {
            setTourDemoRaw((prev) => {
              if (!prev) return prev;
              if (scope === 'single' || !targetSession.recurrence_id) {
                return {
                  ...prev,
                  sessions: prev.sessions.filter((s) => s.id !== targetSession.id),
                };
              }
              return {
                ...prev,
                sessions: prev.sessions.filter((s) => {
                  const matches =
                    s.recurrence_id === targetSession.recurrence_id &&
                    (scope === 'all' || s.date >= targetSession.date);
                  return !matches;
                }),
              };
            });
            return;
          }
          const deleted = await deleteRecurringSessions(targetSession, scope);
          showUndo(
            deleted.length === 1
              ? 'Session deleted'
              : `Deleted ${deleted.length} sessions in series`,
            () => restoreSessions(deleted)
          );
        }}
        onQuickCreateSubject={handleAddSubjectAction}
        onQuickCreateStatus={handleSaveStatusAction}
        onQuickCreateStarterSubjects={(semesterId) =>
          handleApplyStarterSubjects(semesterId)
        }
        onQuickCreateStarterStatuses={handleApplyStarterStatuses}
      />

      {/* Slot Types, Statuses, Subjects, Semesters & Preferences Modal */}
      <ManageModal
        open={manageState.open}
        initialTab={manageState.tab}
        focusSubjectId={manageState.focusSubjectId ?? null}
        todayStr={todayStr}
        subjects={displaySubjects}
        statuses={displayStatuses}
        statusSessionCounts={statusSessionCounts}
        slotTypes={displaySlotTypes}
        semesters={displaySemesters}
        activeSemesterId={displayActiveSemester?.id ?? null}
        settings={displaySettings}
        onClose={() =>
          setManageState((s) => ({ ...s, open: false, focusSubjectId: null }))
        }
        onSaveSlotType={handleSaveSlotTypeAction}
        onDeleteSlotType={handleDeleteSlotTypeAction}
        onSaveStatus={handleSaveStatusAction}
        onDeleteStatus={handleDeleteStatusAction}
        onReorderStatuses={handleReorderStatusesAction}
        onAddSubject={handleAddSubjectAction}
        onRenameSubject={handleRenameSubjectAction}
        onUpdateSubjectColor={handleUpdateSubjectColorAction}
        onUpdateSubjectSemester={handleUpdateSubjectSemesterAction}
        onDeleteSubject={handleDeleteSubjectAction}
        onRequestDisableSubject={(subj) => void handleDisableSubject(subj)}
        onEnableSubject={handleEnableSubject}
        onSaveSemester={handleSaveSemesterAction}
        onDeleteSemester={handleDeleteSemesterAction}
        onSelectSemester={handleSelectSemester}
        onUpdateSettings={handleUpdateSettingsAction}
        onApplyStarterSubjects={async () => {
          await handleApplyStarterSubjects();
        }}
        onApplyStarterStatuses={async () => {
          await handleApplyStarterStatuses();
        }}
        onOpenInstallGuide={() => setInstallModalOpen(true)}
        onOpenFeedback={() => setFeedbackOpen(true)}
        isCloudAuthenticated={Boolean(fileSync.user)}
        hasPendingUpdate={updateBannerVisible}
      />

      {/* Rooms & Clubs Modal */}
      <RoomsModal
        open={roomsOpen}
        isCloudReady={roomsHook.isCloudReady}
        currentUserId={fileSync.user?.id ?? null}
        initialRoomId={roomsInitialRoomId}
        fileSync={fileSync}
        semesters={semesters}
        activeSemesterId={activeSemester?.id ?? null}
        sessions={sessions}
        settings={settings}
        rooms={roomsHook.rooms}
        pendingRooms={roomsHook.pendingRooms}
        suggestions={roomsHook.suggestions}
        localSubjects={subjects}
        localStatuses={statuses}
        slotTypes={slotTypes}
        weekStartsOn={settings.week_starts_on}
        loading={roomsHook.loading}
        error={roomsHook.error}
        onClose={() => {
          setRoomsOpen(false);
          setRoomsInitialRoomId(null);
        }}
        onOpenCloudSignIn={() => {
          setCloudSyncIntent('default');
          setCloudSyncOpen(true);
        }}
        onOpenSlotTypesSettings={() => setManageState({ open: true, tab: 'slots' })}
        onRefresh={roomsHook.refreshRooms}
        onAcceptSuggestion={handleAcceptSuggestionAction}
        onRejectSuggestion={handleRejectSuggestionAction}
        onApplySuggestionUpdate={handleApplySuggestionUpdateAction}
        onDismissSuggestionUpdate={handleDismissSuggestionUpdateAction}
        onJumpToSuggestionDate={(dateStr) => {
          setRoomsOpen(false);
          setRoomsInitialRoomId(null);
          setAnchorDate(parseLocalDate(dateStr));
          handleChangeView('grid');
        }}
        onCreateRoom={roomsHook.createRoom}
        onUpdateRoomAppearance={roomsHook.updateRoomAppearance}
        onJoinRoom={roomsHook.joinRoom}
        onFetchRoomDetail={roomsHook.fetchRoomDetail}
        onGetCachedRoomDetail={roomsHook.getCachedRoomDetail}
        onReviewJoinRequest={roomsHook.reviewJoinRequest}
        onRegenerateCode={roomsHook.regenerateRoomCode}
        onRemoveOrLeave={roomsHook.removeOrLeaveRoom}
        onDeleteRoom={roomsHook.deleteRoom}
        onCreateLocalSubject={(name, color) =>
          addSubject(name, color, activeSemester?.id ?? null)
        }
        onCreateLocalStatus={(input) => saveStatus(input)}
        onSaveInheritances={roomsHook.saveRoomInheritances}
        onUpdateMemberPreference={roomsHook.updateMemberPreference}
      />

      {/* Timeline Room Suggestion / Stack Popover */}
      <SuggestionPopover
        state={suggestionPopoverState}
        subjectMap={displaySubjectMap}
        statusMap={displayStatusMap}
        onClose={() => setSuggestionPopoverState(null)}
        onAccept={handleAcceptSuggestionAction}
        onReject={handleRejectSuggestionAction}
        onApplyUpdate={handleApplySuggestionUpdateAction}
        onDismissUpdate={handleDismissSuggestionUpdateAction}
      />

      {/* Overlapping Room Suggestion Resolution Modal */}
      <SuggestionOverlapModal
        state={suggestionOverlapState}
        subjectMap={displaySubjectMap}
        statusMap={displayStatusMap}
        onClose={() => setSuggestionOverlapState(null)}
        onResolve={handleResolveOverlapConflict}
      />

      {/* JSON & CSV Backup Modal */}
      <BackupModal
        open={backupOpen}
        fileSync={fileSync}
        sessions={sessions}
        subjects={subjects}
        statuses={statuses}
        slotTypes={slotTypes}
        semestersCount={semesters.length}
        onClose={() => setBackupOpen(false)}
        onOpenSyncModal={() => {
          setCloudSyncIntent('default');
          setCloudSyncOpen(true);
        }}
        onApplyPresetTemplate={handleApplyPresetTemplate}
      />

      {/* Cloud Sync Unlock / Conflict / Status Modal */}
      <CloudSyncModal
        open={cloudSyncOpen}
        fileSync={fileSync}
        initialIntent={cloudSyncIntent}
        onDismissLockedChange={handleCloudSyncDismissLockedChange}
        onClose={() => {
          setCloudSyncOpen(false);
          setCloudSyncIntent('default');
        }}
      />

      {/* Go to Date Modal (g) */}
      <GoToDateModal
        open={goToDateOpen}
        anchorDate={anchorDate}
        todayStr={todayStr}
        onClose={() => setGoToDateOpen(false)}
        onSelectDate={(d) => {
          setAnchorDate(d);
          if (viewMode === 'dashboard') {
            handleChangeView('grid');
          }
        }}
      />

      {/* Google Calendar Keyboard Shortcuts Modal (?) */}
      <ShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        onOpenTour={startTour}
      />

      {/* First-Time Quick Start / Post-Tour Choice Card */}
      <OnboardingWelcomeCard
        open={welcomeOpen}
        variant={welcomeVariant}
        onApplyStarter={handleApplyStarterSetup}
        onApplyPresetTemplate={handleApplyPresetTemplate}
        onStartTour={startTour}
        onDismissBlank={dismissOnboarding}
      />

      {/* Guided App Tour (with ephemeral interactive demo data) */}
      <AppTourOverlay
        open={tourState.open}
        steps={tourSteps}
        stepIndex={Math.min(tourState.stepIndex, tourSteps.length - 1)}
        isBlankWorkspace={isBlankWorkspace}
        subDialogOpen={Boolean(popoverState || manageState.open || selectedSummarySubject)}
        onStepChange={handleTourStepChange}
        onClose={() => closeTour()}
        onComplete={handleCompleteTour}
      />

      {/* PWA Install Guide Modal (iOS / manual browser steps + 1-click native trigger) */}
      <PwaInstallModal
        open={installModalOpen}
        onClose={() => setInstallModalOpen(false)}
        onInstalled={() => {
          setInstallModalOpen(false);
        }}
      />

      {/* Authenticated Feedback Modal */}
      <FeedbackModal
        open={feedbackOpen}
        user={fileSync.user}
        onClose={() => setFeedbackOpen(false)}
        onOpenCloudSignIn={() => {
          setCloudSyncIntent('default');
          setCloudSyncOpen(true);
        }}
      />

      {/* Google Calendar-style bottom Undo snackbar */}
      <UndoSnackbar item={undoToast} onDismiss={dismissUndo} />

      {/* PWA Install Notification Banner (non-blocking, defers to overlays & update banner) */}
      <PwaInstallBanner
        suppressed={
          hasBlockingOverlay ||
          welcomeOpen ||
          !isAttendanceLoaded ||
          fileSync.status === 'checking' ||
          (isDrawerLayout && sidebarOpen) ||
          Boolean(undoToast) ||
          updateBannerVisible
        }
        onOpenInstallGuide={() => setInstallModalOpen(true)}
        onInstalled={() => {}}
      />

      {/* PWA new-version prompt ("Update available -> Update now") */}
      <PwaUpdateBanner onUpdateAvailableChange={setUpdateBannerVisible} />
    </div>
  );
}

export default App;

