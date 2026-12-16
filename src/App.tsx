import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { BackupModal } from './components/BackupModal';
import { CloudSyncModal } from './components/CloudSyncModal';
import { DashboardView } from './components/DashboardView';
import { GoToDateModal } from './components/GoToDateModal';
import {
  HorizontalTimeline,
  type TimelineCreateRequest,
  type TimelineDraftSelection,
  type TimelineEditRequest,
  type TimelineSessionUpdateRequest,
} from './components/HorizontalTimeline';
import { ManageModal, type ManageTab } from './components/ManageModal';
import { MonthView } from './components/MonthView';
import { PwaUpdateBanner } from './components/PwaUpdateBanner';
import { SessionPopover, type SessionPopoverState } from './components/SessionPopover';
import { ShortcutsModal } from './components/ShortcutsModal';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { UndoSnackbar, type UndoToastItem } from './components/UndoSnackbar';
import { db } from './db/database';
import { initFileSync, retryFileSync, useFileSyncState } from './db/fileSync';
import {
  addSubject,
  deleteRecurringSessions,
  deleteSemester,
  deleteSession,
  deleteSessions,
  deleteSlotType,
  deleteStatus,
  deleteSubjectAndSessions,
  reconcileRecurringSeries,
  renameSubject,
  restoreSession,
  restoreSessions,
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
} from './hooks/useAttendanceData';
import type { Subject, ViewMode } from './types';
import { isDateInSemester } from './utils/attendance';
import { isEditableEventTarget, resolveGlobalShortcut } from './utils/shortcuts';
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
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const wasDesktopRef = useRef<boolean>(
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const desktopSidebarPrefRef = useRef<boolean>(sidebarOpen);

  useEffect(() => {
    const onResize = () => {
      const isDesktop = window.innerWidth >= 1024;
      if (wasDesktopRef.current && !isDesktop) {
        // Auto-collapse sidebar when shrinking below desktop width so mobile drawer doesn't block screen
        setSidebarOpen(false);
      } else if (!wasDesktopRef.current && isDesktop) {
        setSidebarOpen(desktopSidebarPrefRef.current);
      }
      wasDesktopRef.current = isDesktop;
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [popoverState, setPopoverState] = useState<SessionPopoverState | null>(null);
  const [draftSelection, setDraftSelection] = useState<TimelineDraftSelection | null>(null);
  const [manageState, setManageState] = useState<{ open: boolean; tab: ManageTab }>({
    open: false,
    tab: 'slots',
  });
  const [backupOpen, setBackupOpen] = useState(false);
  const [cloudSyncOpen, setCloudSyncOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [goToDateOpen, setGoToDateOpen] = useState(false);
  const [undoToast, setUndoToast] = useState<UndoToastItem | null>(null);
  const autoPromptedSyncRef = useRef<string | null>(null);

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

  const dismissUndo = useCallback(() => setUndoToast(null), []);

  const handleChangeView = useCallback((nextView: ViewMode) => {
    setViewMode(nextView);
    setPopoverState(null);
    setDraftSelection(null);
  }, []);

  const handleToday = useCallback(() => {
    setPopoverState(null);
    setDraftSelection(null);
    setAnchorDate(new Date());
  }, []);

  const handlePrevPeriod = useCallback(() => {
    setPopoverState(null);
    setDraftSelection(null);
    setAnchorDate((d) => (viewMode === 'month' ? shiftMonths(d, -1) : addDays(d, -7)));
  }, [viewMode]);

  const handleNextPeriod = useCallback(() => {
    setPopoverState(null);
    setDraftSelection(null);
    setAnchorDate((d) => (viewMode === 'month' ? shiftMonths(d, 1) : addDays(d, 7)));
  }, [viewMode]);

  const handleSelectSemester = useCallback(
    async (semesterId: string | null) => {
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
    [anchorDate, semesters, todayStr]
  );

  const handleEnableSubject = useCallback(
    async (subj: Subject) => {
      const prevMode = subj.disabled_mode;
      const prevFrom = subj.disabled_from;
      await setSubjectDisable(subj.id, 'none', null);
      showUndo(`Enabled ${subj.name}`, () =>
        setSubjectDisable(subj.id, prevMode, prevFrom)
      );
    },
    [showUndo]
  );

  const handleDisableSubject = useCallback(
    async (subj: Subject) => {
      const prevMode = subj.disabled_mode;
      const prevFrom = subj.disabled_from;
      await setSubjectDisable(subj.id, 'all', null);
      showUndo(`Disabled ${subj.name} (all history excluded)`, () =>
        setSubjectDisable(subj.id, prevMode, prevFrom)
      );
    },
    [showUndo]
  );

  const weekDates = useMemo(
    () => getWeekDates(anchorDate, settings.week_starts_on),
    [anchorDate, settings.week_starts_on]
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
        ? slotTypeMap.get(session.slot_type_id)
        : undefined;
      const matchedSlot = slotTypes.find(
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
    [showUndo, slotTypeMap, slotTypes]
  );

  const openQuickCreate = useCallback(
    (targetDateStr = formatLocalDate(anchorDate)) => {
      const firstSlot = slotTypes[0];
      const start_time = firstSlot ? firstSlot.start_time : '09:00';
      const end_time = firstSlot ? firstSlot.end_time : '10:00';
      setDraftSelection({ date: targetDateStr, start_time, end_time });
      setPopoverState({
        mode: 'create',
        date: targetDateStr,
        start_time,
        end_time,
        slot_type_id: firstSlot?.id ?? null,
        anchorRect: {
          left: typeof window !== 'undefined' ? Math.min(280, window.innerWidth / 2) : 200,
          top: 96,
          width: 1,
          height: 1,
        },
      });
    },
    [anchorDate, slotTypes]
  );

  // Google Calendar-style keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      const focusedSessionId = activeEl?.dataset?.sessionId;
      const focusedSession = focusedSessionId
        ? sessions.find((s) => s.id === focusedSessionId)
        : undefined;

      const hasOpenModalOrPopover = Boolean(
        popoverState ||
          manageState.open ||
          backupOpen ||
          cloudSyncOpen ||
          shortcutsOpen ||
          goToDateOpen
      );

      const action = resolveGlobalShortcut(e, {
        isEditableTarget: isEditableEventTarget(e.target),
        hasOpenModalOrPopover,
        hasActiveUndo: Boolean(undoToast),
        hasFocusedSession: Boolean(focusedSession),
      });

      if (!action) return;

      switch (action) {
        case 'DISMISS':
          if (shortcutsOpen) {
            e.preventDefault();
            setShortcutsOpen(false);
          } else if (goToDateOpen) {
            e.preventDefault();
            setGoToDateOpen(false);
          } else if (cloudSyncOpen) {
            e.preventDefault();
            setCloudSyncOpen(false);
          } else if (backupOpen) {
            e.preventDefault();
            setBackupOpen(false);
          } else if (manageState.open) {
            e.preventDefault();
            setManageState((s) => ({ ...s, open: false }));
          } else if (popoverState) {
            e.preventDefault();
            setPopoverState(null);
            setDraftSelection(null);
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
          if (undoToast) {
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
            const snapshot = { ...focusedSession };
            void deleteSession(focusedSession.id).then(() => {
              showUndo('Session deleted', () => restoreSession(snapshot));
            });
          }
          break;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    anchorDate,
    backupOpen,
    cloudSyncOpen,
    goToDateOpen,
    handleChangeView,
    handleNextPeriod,
    handlePrevPeriod,
    handleToday,
    manageState.open,
    openQuickCreate,
    popoverState,
    sessions,
    shortcutsOpen,
    showUndo,
    undoToast,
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
        onToggleSidebar={() =>
          setSidebarOpen((v) => {
            const next = !v;
            if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
              desktopSidebarPrefRef.current = next;
            }
            return next;
          })
        }
        onToday={handleToday}
        onPrevPeriod={handlePrevPeriod}
        onNextPeriod={handleNextPeriod}
        onChangeView={handleChangeView}
        onOpenSettings={() => setManageState({ open: true, tab: 'slots' })}
        onOpenBackup={() => setBackupOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        onRetryFileSync={() => void retryFileSync()}
        onOpenSyncModal={() => setCloudSyncOpen(true)}
      />

      <div className="flex-1 min-h-0 flex gap-0 lg:gap-2 px-2 sm:px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <Sidebar
          open={sidebarOpen}
          anchorDate={anchorDate}
          todayStr={todayStr}
          weekStartsOn={settings.week_starts_on}
          targetPercentage={settings.target_percentage}
          subjects={visibleSubjects}
          statuses={statuses}
          semesters={semesters}
          activeSemester={activeSemester}
          summary={summary}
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
              setViewMode('grid');
            }
          }}
          onQuickCreate={() => openQuickCreate(todayStr)}
          onAddSubject={async (name) => {
            await addSubject(name, undefined, activeSemester?.id ?? null);
          }}
          onUpdateSubjectColor={updateSubjectColor}
          onRequestDisableSubject={(subj) => void handleDisableSubject(subj)}
          onEnableSubject={handleEnableSubject}
          onSelectSemester={handleSelectSemester}
          onOpenManageTab={(tab) => setManageState({ open: true, tab })}
          onOpenSettings={() => setManageState({ open: true, tab: 'slots' })}
          onOpenBackup={() => setBackupOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onOpenSyncModal={() => setCloudSyncOpen(true)}
        />

        <main className="flex-1 min-w-0 min-h-0 flex flex-col">
          {viewMode === 'grid' ? (
            <HorizontalTimeline
              weekDates={weekDates}
              todayStr={todayStr}
              timelineStartHour={settings.timeline_start_hour}
              timelineEndHour={settings.timeline_end_hour}
              sessionsByDate={sessionsByDate}
              subjectMap={subjectMap}
              statusMap={statusMap}
              slotTypes={slotTypes}
              activeSemester={activeSemester}
              draftSelection={popoverState?.mode === 'create' ? draftSelection : null}
              editingSessionId={
                popoverState?.mode === 'edit' ? popoverState.session?.id ?? null : null
              }
              onRequestCreate={handleRequestCreate}
              onRequestEdit={handleRequestEdit}
              onDragStartDismiss={() => {
                setPopoverState(null);
                setDraftSelection(null);
              }}
              onUpdateSessionTime={handleSessionDragUpdate}
              onPrevPeriod={handlePrevPeriod}
              onNextPeriod={handleNextPeriod}
            />
          ) : viewMode === 'month' ? (
            <MonthView
              anchorDate={anchorDate}
              todayStr={todayStr}
              weekStartsOn={settings.week_starts_on}
              targetPercentage={settings.target_percentage}
              sessionsByDate={sessionsByDate}
              dailyStatsMap={dailyStatsMap}
              subjectMap={subjectMap}
              statusMap={statusMap}
              slotTypes={slotTypes}
              activeSemester={activeSemester}
              editingSessionId={
                popoverState?.mode === 'edit' ? popoverState.session?.id ?? null : null
              }
              popoverOpen={Boolean(popoverState)}
              onRequestCreate={handleRequestCreate}
              onRequestEdit={handleRequestEdit}
              onUpdateSessionDate={handleSessionDragUpdate}
              onOpenWeekForDate={(d) => {
                setAnchorDate(d);
                handleChangeView('grid');
              }}
              onPrevPeriod={handlePrevPeriod}
              onNextPeriod={handleNextPeriod}
            />
          ) : (
            <DashboardView
              summary={summary}
              todayStr={todayStr}
              targetPercentage={settings.target_percentage}
              semesters={semesters}
              activeSemester={activeSemester}
              semesterSummaries={semesterSummaries}
              onSelectSemester={handleSelectSemester}
              onOpenManageSemesters={() =>
                setManageState({ open: true, tab: 'semesters' })
              }
              onRequestDisableSubject={(subj) => void handleDisableSubject(subj)}
              onEnableSubject={handleEnableSubject}
              onOpenManageSubjects={() =>
                setManageState({ open: true, tab: 'subjects' })
              }
              onQuickLog={() => openQuickCreate(todayStr)}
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

      {/* Anchored Google Calendar-style Session Create/Edit Popover */}
      <SessionPopover
        state={popoverState}
        todayStr={todayStr}
        weekStartsOn={settings.week_starts_on}
        subjects={subjects}
        statuses={statuses}
        slotTypes={slotTypes}
        semesters={semesters}
        activeSemester={activeSemester}
        existingSessions={sessions}
        onClose={() => {
          setPopoverState(null);
          setDraftSelection(null);
        }}
        onDraftChange={handleDraftChange}
        onSave={async (payload) => {
          const { isDuplicate, ...sessionInput } = payload;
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
        onUpdateRecurring={async (targetSession, patch, scope) => {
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
          targetSession,
          patch,
          nextRule,
          scope,
          targetSemester
        ) => {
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
          const existing = sessions.find((s) => s.id === id);
          await deleteSession(id);
          if (existing) {
            const snapshot = { ...existing };
            showUndo('Session deleted', () => restoreSession(snapshot));
          }
        }}
        onDeleteRecurring={async (targetSession, scope) => {
          const deleted = await deleteRecurringSessions(targetSession, scope);
          showUndo(
            deleted.length === 1
              ? 'Session deleted'
              : `Deleted ${deleted.length} sessions in series`,
            () => restoreSessions(deleted)
          );
        }}
        onQuickCreateSubject={addSubject}
        onQuickCreateStatus={saveStatus}
      />

      {/* Slot Types, Statuses, Subjects, Semesters & Preferences Modal */}
      <ManageModal
        open={manageState.open}
        initialTab={manageState.tab}
        todayStr={todayStr}
        subjects={subjects}
        statuses={statuses}
        slotTypes={slotTypes}
        semesters={semesters}
        activeSemesterId={activeSemester?.id ?? null}
        settings={settings}
        onClose={() => setManageState((s) => ({ ...s, open: false }))}
        onSaveSlotType={saveSlotType}
        onDeleteSlotType={deleteSlotType}
        onSaveStatus={saveStatus}
        onDeleteStatus={deleteStatus}
        onAddSubject={addSubject}
        onRenameSubject={renameSubject}
        onUpdateSubjectColor={updateSubjectColor}
        onUpdateSubjectSemester={updateSubjectSemester}
        onDeleteSubject={deleteSubjectAndSessions}
        onRequestDisableSubject={(subj) => void handleDisableSubject(subj)}
        onEnableSubject={handleEnableSubject}
        onSaveSemester={saveSemester}
        onDeleteSemester={deleteSemester}
        onSelectSemester={handleSelectSemester}
        onUpdateSettings={updateAppSettings}
      />

      {/* JSON & CSV Backup Modal */}
      <BackupModal
        open={backupOpen}
        fileSync={fileSync}
        sessions={sessions}
        subjects={subjects}
        statuses={statuses}
        slotTypes={slotTypes}
        onClose={() => setBackupOpen(false)}
        onOpenSyncModal={() => setCloudSyncOpen(true)}
      />

      {/* Cloud Sync Unlock / Conflict / Status Modal */}
      <CloudSyncModal
        open={cloudSyncOpen}
        fileSync={fileSync}
        onClose={() => setCloudSyncOpen(false)}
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
      />

      {/* Google Calendar-style bottom Undo snackbar */}
      <UndoSnackbar item={undoToast} onDismiss={dismissUndo} />

      {/* PWA new-version prompt ("Update available -> Update now") */}
      <PwaUpdateBanner />
    </div>
  );
}

export default App;

