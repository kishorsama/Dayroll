import { useCallback, useEffect, useMemo, useState } from 'react';
import { BackupModal } from './components/BackupModal';
import { DashboardView } from './components/DashboardView';
import { DisableSubjectModal } from './components/DisableSubjectModal';
import {
  HorizontalTimeline,
  type TimelineDraftSelection,
} from './components/HorizontalTimeline';
import { ManageModal, type ManageTab } from './components/ManageModal';
import { SessionPopover, type SessionPopoverState } from './components/SessionPopover';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { UndoSnackbar, type UndoToastItem } from './components/UndoSnackbar';
import { initFileSync, retryFileSync, useFileSyncState } from './db/fileSync';
import {
  addSubject,
  deleteSession,
  deleteSlotType,
  deleteStatus,
  deleteSubjectAndSessions,
  renameSubject,
  restoreSession,
  saveSession,
  saveSlotType,
  saveStatus,
  setSubjectDisable,
  updateAppSettings,
  useAttendanceData,
} from './hooks/useAttendanceData';
import type { DisabledMode, Subject, ViewMode } from './types';
import {
  addDays,
  computePointsAfterSessionUpdate,
  formatLocalDate,
  formatShortDateLabel,
  getWeekDates,
} from './utils/time';

export function App() {
  const {
    subjects,
    statuses,
    slotTypes,
    sessions,
    settings,
    summary,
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

  const [popoverState, setPopoverState] = useState<SessionPopoverState | null>(null);
  const [draftSelection, setDraftSelection] = useState<TimelineDraftSelection | null>(null);
  const [disablingSubject, setDisablingSubject] = useState<Subject | null>(null);
  const [manageState, setManageState] = useState<{ open: boolean; tab: ManageTab }>({
    open: false,
    tab: 'slots',
  });
  const [backupOpen, setBackupOpen] = useState(false);
  const [undoToast, setUndoToast] = useState<UndoToastItem | null>(null);

  const showUndo = useCallback((message: string, onUndo: () => Promise<void>) => {
    setUndoToast({ id: Date.now() + Math.random(), message, onUndo });
  }, []);

  const dismissUndo = useCallback(() => setUndoToast(null), []);

  useEffect(() => {
    if (!undoToast) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.key.toLowerCase() !== 'z') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      const action = undoToast.onUndo;
      setUndoToast(null);
      void action();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undoToast]);

  const handleEnableSubject = async (subj: Subject) => {
    const prevMode = subj.disabled_mode;
    const prevFrom = subj.disabled_from;
    await setSubjectDisable(subj.id, 'none', null);
    showUndo(`Enabled ${subj.name}`, () =>
      setSubjectDisable(subj.id, prevMode, prevFrom)
    );
  };

  const handleDisableSubjectConfirm = async (
    subjectId: string,
    mode: DisabledMode,
    fromDate: string | null
  ) => {
    const subj = subjectMap.get(subjectId);
    const prevMode = subj?.disabled_mode ?? 'none';
    const prevFrom = subj?.disabled_from ?? null;
    await setSubjectDisable(subjectId, mode, fromDate);
    showUndo(`Disabled ${subj?.name ?? 'subject'}`, () =>
      setSubjectDisable(subjectId, prevMode, prevFrom)
    );
  };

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
      prev.statusLabel === draft.statusLabel &&
      prev.color === draft.color
        ? prev
        : draft
    );
  }, []);

  const openQuickCreate = (targetDateStr = formatLocalDate(anchorDate)) => {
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
  };

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-gcal-shell text-gcal-text">
      <TopBar
        todayDate={todayDate}
        weekDates={weekDates}
        viewMode={viewMode}
        sidebarOpen={sidebarOpen}
        fileSync={fileSync}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onToday={() => setAnchorDate(new Date())}
        onPrevWeek={() => setAnchorDate((d) => addDays(d, -7))}
        onNextWeek={() => setAnchorDate((d) => addDays(d, 7))}
        onChangeView={setViewMode}
        onOpenSettings={() => setManageState({ open: true, tab: 'slots' })}
        onOpenBackup={() => setBackupOpen(true)}
        onRetryFileSync={() => void retryFileSync()}
      />

      <div className="flex-1 min-h-0 flex gap-0 lg:gap-2 px-2 sm:px-3 pb-3">
        <Sidebar
          open={sidebarOpen}
          anchorDate={anchorDate}
          todayStr={todayStr}
          weekStartsOn={settings.week_starts_on}
          targetPercentage={settings.target_percentage}
          subjects={subjects}
          statuses={statuses}
          summary={summary}
          onCloseMobile={() => {
            if (typeof window !== 'undefined' && window.innerWidth < 1024) {
              setSidebarOpen(false);
            }
          }}
          onSelectDate={(d) => {
            setAnchorDate(d);
            setViewMode('grid');
          }}
          onQuickCreate={() => openQuickCreate(todayStr)}
          onAddSubject={async (name) => {
            await addSubject(name);
          }}
          onRequestDisableSubject={(subj) => setDisablingSubject(subj)}
          onEnableSubject={handleEnableSubject}
          onOpenManageTab={(tab) => setManageState({ open: true, tab })}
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
              draftSelection={popoverState?.mode === 'create' ? draftSelection : null}
              editingSessionId={
                popoverState?.mode === 'edit' ? popoverState.session?.id ?? null : null
              }
              onRequestCreate={(req) => {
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
              }}
              onRequestEdit={(req) => {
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
              }}
              onDragStartDismiss={() => {
                setPopoverState(null);
                setDraftSelection(null);
              }}
              onUpdateSessionTime={async ({
                session,
                date,
                start_time,
                end_time,
                mode,
              }) => {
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
                await saveSession({
                  id: session.id,
                  date,
                  start_time,
                  end_time,
                  slot_type_id:
                    matchedSlot?.id ??
                    (mode === 'resize' && previousSlot ? previousSlot.id : null),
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
              }}
            />
          ) : (
            <DashboardView
              summary={summary}
              targetPercentage={settings.target_percentage}
              onRequestDisableSubject={(subj) => setDisablingSubject(subj)}
              onEnableSubject={handleEnableSubject}
              onOpenManageSubjects={() =>
                setManageState({ open: true, tab: 'subjects' })
              }
              onQuickLog={() => openQuickCreate(todayStr)}
            />
          )}
        </main>
      </div>

      {/* Anchored Google Calendar-style Session Create/Edit Popover */}
      <SessionPopover
        state={popoverState}
        subjects={subjects}
        statuses={statuses}
        slotTypes={slotTypes}
        onClose={() => {
          setPopoverState(null);
          setDraftSelection(null);
        }}
        onDraftChange={handleDraftChange}
        onSave={async (payload) => {
          const existing =
            payload.id !== undefined
              ? sessions.find((s) => s.id === payload.id)
              : undefined;
          const saved = await saveSession(payload);
          if (existing) {
            const snapshot = { ...existing };
            showUndo('Session updated', () => restoreSession(snapshot));
          } else {
            showUndo('Session logged', () => deleteSession(saved.id));
          }
        }}
        onDelete={async (id) => {
          const existing = sessions.find((s) => s.id === id);
          await deleteSession(id);
          if (existing) {
            const snapshot = { ...existing };
            showUndo('Session deleted', () => restoreSession(snapshot));
          }
        }}
        onQuickCreateSubject={addSubject}
        onQuickCreateStatus={saveStatus}
      />

      {/* Subject Disable Choice Modal (Exclude all vs Disable from date forward) */}
      <DisableSubjectModal
        subject={disablingSubject}
        todayStr={todayStr}
        onClose={() => setDisablingSubject(null)}
        onConfirm={handleDisableSubjectConfirm}
      />

      {/* Slot Types, Statuses, Subjects & Preferences Modal */}
      <ManageModal
        open={manageState.open}
        initialTab={manageState.tab}
        subjects={subjects}
        statuses={statuses}
        slotTypes={slotTypes}
        settings={settings}
        onClose={() => setManageState((s) => ({ ...s, open: false }))}
        onSaveSlotType={saveSlotType}
        onDeleteSlotType={deleteSlotType}
        onSaveStatus={saveStatus}
        onDeleteStatus={deleteStatus}
        onAddSubject={addSubject}
        onRenameSubject={renameSubject}
        onDeleteSubject={deleteSubjectAndSessions}
        onRequestDisableSubject={(subj) => setDisablingSubject(subj)}
        onEnableSubject={handleEnableSubject}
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
      />

      {/* Google Calendar-style bottom Undo snackbar */}
      <UndoSnackbar item={undoToast} onDismiss={dismissUndo} />
    </div>
  );
}

export default App;

