import { useEffect, useRef, useState } from 'react';
import {
  Cloud,
  Download,
  FileSpreadsheet,
  HardDrive,
  LayoutTemplate,
  LogIn,
  Upload,
  X,
} from 'lucide-react';
import { MAX_BACKUP_BYTES } from '../../shared/backupPayload.mjs';
import { exportBackupData, importBackupData } from '../db/database';
import { scheduleFileSync, type FileSyncState } from '../db/fileSync';
import type { Session, SlotType, Status, Subject } from '../types';
import {
  ATTENDANCE_PRESET_TEMPLATES,
  downloadJsonFile,
  downloadPresetTemplate,
} from '../utils/presetTemplates';
import { formatLocalDate } from '../utils/time';

export type BackupTab = 'backup' | 'templates';

interface BackupModalProps {
  open: boolean;
  initialTab?: BackupTab;
  fileSync: FileSyncState;
  sessions: Session[];
  subjects: Subject[];
  statuses: Status[];
  slotTypes: SlotType[];
  semestersCount?: number;
  onClose: () => void;
  onOpenSyncModal: () => void;
  onApplyPresetTemplate?: (
    templateId: string,
    options: { includeSessions: boolean }
  ) => Promise<void>;
}

interface BackupModalMessage {
  tab: BackupTab;
  type: 'ok' | 'err';
  text: string;
}

const BACKUP_TABS: readonly { id: BackupTab; label: string }[] = [
  { id: 'backup', label: 'Backup & Restore' },
  { id: 'templates', label: 'Templates' },
];

export function BackupModal({
  open,
  initialTab = 'backup',
  fileSync,
  sessions,
  subjects,
  statuses,
  slotTypes,
  semestersCount = 0,
  onClose,
  onOpenSyncModal,
  onApplyPresetTemplate,
}: BackupModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const modalBodyRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<BackupTab>(initialTab);
  const [message, setMessage] = useState<BackupModalMessage | null>(null);
  const [includeTemplateSessions, setIncludeTemplateSessions] = useState(true);
  const [confirmTemplateId, setConfirmTemplateId] = useState<string | null>(null);
  const [applyingTemplate, setApplyingTemplate] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
    } else {
      setConfirmTemplateId(null);
      setMessage(null);
    }
  }, [open, initialTab]);

  if (!open) return null;

  const handleSelectTab = (nextTab: BackupTab) => {
    setTab(nextTab);
    if (nextTab !== 'templates') {
      setConfirmTemplateId(null);
    }
    if (modalBodyRef.current) {
      modalBodyRef.current.scrollTop = 0;
    }
  };

  const hasExistingData =
    subjects.length > 0 ||
    statuses.length > 0 ||
    slotTypes.length > 0 ||
    sessions.length > 0 ||
    semestersCount > 0;

  const triggerDownload = (content: string, filename: string, mime: string) => {
    if (mime === 'application/json') {
      downloadJsonFile(content, filename);
      return;
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleLoadTemplate = async (templateId: string) => {
    if (!onApplyPresetTemplate || applyingTemplate) return;
    if (hasExistingData && confirmTemplateId !== templateId) {
      setConfirmTemplateId(templateId);
      return;
    }
    setApplyingTemplate(true);
    try {
      await onApplyPresetTemplate(templateId, {
        includeSessions: includeTemplateSessions,
      });
      setConfirmTemplateId(null);
      onClose();
    } catch (err) {
      setMessage({
        tab: 'templates',
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to load template.',
      });
    } finally {
      setApplyingTemplate(false);
    }
  };

  const handleExportJson = async () => {
    const payload = await exportBackupData();
    const today = formatLocalDate(new Date());
    triggerDownload(
      JSON.stringify(payload, null, 2),
      `attendance-backup-${today}.json`,
      'application/json'
    );
    setMessage({ tab: 'backup', type: 'ok', text: 'JSON backup downloaded.' });
  };

  const handleExportCsv = () => {
    const subjMap = new Map(subjects.map((s) => [s.id, s.name]));
    const statusMap = new Map(statuses.map((st) => [st.id, st]));
    const slotMap = new Map(slotTypes.map((sl) => [sl.id, sl.name]));

    const esc = (v: string) => {
      const safe = /^[ \t\r\n]*[=+\-@]|^[\t\r]/.test(v) ? `'${v}` : v;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const rows = [
      ['Date', 'Start', 'End', 'Slot', 'Subject', 'Status', 'Category', 'Points', 'Note'].join(
        ','
      ),
      ...[...sessions]
        .sort((a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time))
        .map((s) => {
          const st = statusMap.get(s.status_id);
          return [
            esc(s.date),
            esc(s.start_time),
            esc(s.end_time),
            esc(s.slot_type_id ? slotMap.get(s.slot_type_id) ?? '' : ''),
            esc(subjMap.get(s.subject_id) ?? ''),
            esc(st?.label ?? ''),
            esc(st?.category ?? ''),
            String(s.points),
            esc(s.note ?? ''),
          ].join(',');
        }),
    ];

    const today = formatLocalDate(new Date());
    triggerDownload(rows.join('\n'), `attendance-log-${today}.csv`, 'text/csv;charset=utf-8');
    setMessage({ tab: 'backup', type: 'ok', text: 'CSV log downloaded.' });
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > MAX_BACKUP_BYTES) {
        throw new Error('Backup file is too large (10 MB limit).');
      }
      const text = await file.text();
      const parsed = JSON.parse(text);
      const counts = await importBackupData(parsed);
      scheduleFileSync();
      setMessage({
        tab: 'backup',
        type: 'ok',
        text: `Restored ${counts.sessions} sessions, ${counts.subjects} subjects, ${counts.statuses} statuses, ${counts.slotTypes} slots${
          counts.semesters > 0 ? `, and ${counts.semesters} semesters` : ''
        }.`,
      });
    } catch (err) {
      setMessage({
        tab: 'backup',
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to import backup file.',
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/30 dark:bg-black/60"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-[24px] sm:rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="backup-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-gcal-border flex items-center justify-between">
          <h2 id="backup-modal-title" className="text-[18px] font-medium text-gcal-text">
            Backup &amp; Templates
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="shrink-0 border-b border-gcal-border bg-gcal-shell/60 overflow-x-auto no-scrollbar">
          <div
            role="tablist"
            aria-label="Backup and templates sections"
            className="px-4 sm:px-5 pt-2 flex gap-1 min-w-max"
          >
            {BACKUP_TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`backup-tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={`backup-tabpanel-${t.id}`}
                onClick={() => handleSelectTab(t.id)}
                className={`px-3 sm:px-3.5 py-2 text-[13px] font-medium border-b-2 transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-gcal-blue/40 rounded-t-lg ${
                  tab === t.id
                    ? 'border-gcal-blue text-gcal-blue'
                    : 'border-transparent text-gcal-textMuted hover:text-gcal-text'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Body */}
        <div
          ref={modalBodyRef}
          className="flex-1 overflow-y-auto gcal-scroll p-4 sm:p-5 space-y-5"
        >
          {/* BACKUP & RESTORE TAB */}
          {tab === 'backup' && (
            <div
              id="backup-tabpanel-backup"
              role="tabpanel"
              aria-labelledby="backup-tab-backup"
              className="space-y-4"
            >
              <div className="px-3.5 py-3 rounded-2xl bg-gcal-shell border border-gcal-borderLight flex items-start gap-2.5 text-[12px] text-gcal-textMuted">
                {fileSync.status === 'locked' ? (
                  <LogIn className="w-4 h-4 mt-0.5 shrink-0 text-gcal-blue" />
                ) : fileSync.storage === 'cloud' ? (
                  <Cloud
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      fileSync.status === 'synced' || fileSync.status === 'saving'
                        ? 'text-gcal-green'
                        : fileSync.status === 'error' || fileSync.status === 'conflict'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-gcal-textSubtle'
                    }`}
                  />
                ) : (
                  <HardDrive
                    className={`w-4 h-4 mt-0.5 shrink-0 ${
                      fileSync.status === 'synced' || fileSync.status === 'saving'
                        ? 'text-gcal-green'
                        : fileSync.status === 'error'
                          ? 'text-red-600 dark:text-red-400'
                          : 'text-gcal-textSubtle'
                    }`}
                  />
                )}
                <div className="min-w-0 flex-1">
                  {fileSync.status === 'locked' ? (
                    <>
                      <span className="font-medium text-gcal-text">Not signed in</span>
                      <p className="mt-0.5">
                        Sign in to sync your attendance across your phone and laptop.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenSyncModal();
                        }}
                        className="mt-1.5 text-[12px] font-medium text-gcal-blue hover:underline"
                      >
                        Sign in or create account →
                      </button>
                    </>
                  ) : fileSync.status === 'conflict' ? (
                    <>
                      <span className="font-medium text-amber-800 dark:text-amber-200">
                        Sync conflict detected
                      </span>
                      <p className="mt-0.5">
                        This browser has offline edits while the cloud copy changed elsewhere.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenSyncModal();
                        }}
                        className="mt-1.5 text-[12px] font-medium text-gcal-blue hover:underline"
                      >
                        Resolve conflict →
                      </button>
                    </>
                  ) : (fileSync.status === 'synced' || fileSync.status === 'saving') &&
                    fileSync.storage === 'cloud' ? (
                    <>
                      <span className="font-medium text-gcal-text">
                        Auto-syncing
                        {fileSync.user ? ` (${fileSync.user.displayName})` : ' to cloud'}
                      </span>
                      <p className="mt-0.5">
                        Every change saves to your cloud account and caches locally in
                        IndexedDB. You can also export a snapshot or CSV anytime.
                      </p>
                    </>
                  ) : fileSync.status === 'synced' || fileSync.status === 'saving' ? (
                    <>
                      <span className="font-medium text-gcal-text">
                        Auto-saving to <code className="font-mono">data/attendance.json</code>
                      </span>
                      <p className="mt-0.5">
                        Every change writes to disk and caches locally in IndexedDB. You can also
                        export a snapshot or CSV anytime.
                      </p>
                    </>
                  ) : fileSync.status === 'error' ? (
                    <>
                      <span className="font-medium text-red-700 dark:text-red-400">
                        Sync error: {fileSync.error}
                      </span>
                      <p className="mt-0.5">
                        Your changes are safe in IndexedDB; export a JSON snapshot below if needed.
                      </p>
                    </>
                  ) : (
                    <>
                      <span className="font-medium text-gcal-text">Browser-only mode</span>
                      <p className="mt-0.5">
                        Data is stored locally in this browser. Run locally or deploy with
                        Cloudflare D1 to sync across devices.
                      </p>
                    </>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50 space-y-2.5">
                <div className="text-[12px] font-medium text-gcal-textMuted">
                  Export data
                </div>
                <button
                  type="button"
                  onClick={() => void handleExportJson()}
                  className="w-full h-11 px-4 rounded-2xl bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  <Download className="w-4 h-4" />
                  Export full JSON backup ({sessions.length} sessions)
                </button>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="w-full h-11 px-4 rounded-2xl border border-gcal-border bg-gcal-surface hover:bg-gcal-shell text-gcal-text text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  <FileSpreadsheet className="w-4 h-4 text-gcal-green" />
                  Export sessions CSV (Excel)
                </button>
              </div>

              <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-shell/50 space-y-2.5">
                <div>
                  <div className="text-[12px] font-medium text-gcal-textMuted">
                    Restore from backup
                  </div>
                  <p className="text-[11px] text-gcal-textSubtle mt-0.5">
                    Import a full JSON snapshot exported from Dayroll. This replaces your current data.
                  </p>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="w-full h-11 px-4 rounded-2xl border border-dashed border-gcal-blue/60 bg-gcal-blueTint/20 hover:bg-gcal-blueTint/40 text-gcal-blue text-[13px] font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  Restore from JSON backup (replaces current data)
                </button>
              </div>

              {message?.tab === 'backup' && (
                <p
                  className={`text-[12px] font-medium ${
                    message.type === 'ok'
                      ? 'text-gcal-green'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {message.text}
                </p>
              )}
            </div>
          )}

          {/* TEMPLATES TAB */}
          {tab === 'templates' && (
            <div
              id="backup-tabpanel-templates"
              role="tabpanel"
              aria-labelledby="backup-tab-templates"
              className="space-y-4"
            >
              <div className="space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-gcal-textSubtle">
                  <LayoutTemplate className="w-3.5 h-3.5 text-gcal-blue" />
                  <span>Ready-to-use Templates</span>
                </div>
                <p className="text-[12px] text-gcal-textMuted">
                  Load a prebuilt semester setup into your tracker or download its JSON file.
                </p>
              </div>

              <div className="space-y-3">
                {ATTENDANCE_PRESET_TEMPLATES.map((template) => {
                  const isConfirming = confirmTemplateId === template.id;
                  return (
                    <div
                      key={template.id}
                      className="rounded-2xl border border-gcal-borderLight bg-gcal-shell/60 p-4 space-y-3"
                    >
                      <div>
                        <div className="text-[14px] font-medium text-gcal-text">
                          {template.name}
                        </div>
                        <p className="text-[12px] text-gcal-textSubtle mt-0.5 leading-snug">
                          {template.description}
                        </p>
                      </div>

                      <div>
                        <div className="text-[11px] font-medium text-gcal-textMuted mb-1.5">
                          Subjects ({template.payload.subjects.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {template.payload.subjects.map((subj) => (
                            <span
                              key={subj.id}
                              className="h-6 px-2.5 rounded-full bg-gcal-surface border border-gcal-borderLight text-[11px] text-gcal-text inline-flex items-center gap-1.5"
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: subj.color }}
                              />
                              {subj.name}
                            </span>
                          ))}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 border-t border-gcal-borderLight">
                        <div>
                          <div className="text-[11px] font-medium text-gcal-textMuted mb-1">
                            Slot presets ({template.payload.slotTypes.length})
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {template.payload.slotTypes.map((slot) => (
                              <span
                                key={slot.id}
                                className="px-2 py-0.5 rounded-md bg-gcal-surface border border-gcal-borderLight text-[11px] text-gcal-textMuted tabular-nums"
                              >
                                {slot.name} ({slot.start_time})
                              </span>
                            ))}
                          </div>
                        </div>
                        <div>
                          <div className="text-[11px] font-medium text-gcal-textMuted mb-1">
                            Semesters ({template.payload.semesters?.length ?? 0}) &amp; Statuses
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {(template.payload.semesters ?? []).map((sem) => (
                              <span
                                key={sem.id}
                                className="px-2 py-0.5 rounded-md bg-gcal-surface border border-gcal-borderLight text-[11px] text-gcal-text"
                              >
                                {sem.name}
                              </span>
                            ))}
                            {template.payload.statuses.map((st) => (
                              <span
                                key={st.id}
                                className="px-2 py-0.5 rounded-md bg-gcal-surface border border-gcal-borderLight text-[11px] text-gcal-text inline-flex items-center gap-1"
                              >
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: st.color }}
                                />
                                {st.label}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      <label className="pt-2 border-t border-gcal-borderLight flex items-center gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={includeTemplateSessions}
                          onChange={(e) => setIncludeTemplateSessions(e.target.checked)}
                          className="w-3.5 h-3.5 rounded accent-gcal-blue"
                        />
                        <span className="text-[12px] text-gcal-textMuted">
                          Include {template.payload.sessions.length} sample sessions
                        </span>
                      </label>

                      {isConfirming ? (
                        <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11.5px] text-amber-700 dark:text-amber-300 font-medium">
                            Replace current data? (Undo available)
                          </span>
                          <div className="flex items-center gap-1.5 ml-auto">
                            <button
                              type="button"
                              onClick={() => setConfirmTemplateId(null)}
                              className="h-8 px-3 rounded-full text-[12px] font-medium text-gcal-textMuted hover:bg-gcal-hover"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={applyingTemplate}
                              onClick={() => void handleLoadTemplate(template.id)}
                              className="h-8 px-3.5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium disabled:opacity-60"
                            >
                              {applyingTemplate ? 'Loading…' : 'Confirm & load'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          {onApplyPresetTemplate && (
                            <button
                              type="button"
                              disabled={applyingTemplate}
                              onClick={() => void handleLoadTemplate(template.id)}
                              className="flex-1 min-w-[140px] h-9 px-3.5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-60"
                            >
                              <LayoutTemplate className="w-3.5 h-3.5" />
                              <span>{applyingTemplate ? 'Loading…' : 'Load template'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              downloadPresetTemplate(template, {
                                includeSessions: includeTemplateSessions,
                              });
                              setMessage({
                                tab: 'templates',
                                type: 'ok',
                                text: `${template.filename} downloaded.`,
                              });
                            }}
                            className="h-9 px-3.5 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-gcal-text text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <Download className="w-3.5 h-3.5 text-gcal-blue" />
                            <span>Download JSON</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {message?.tab === 'templates' && (
                <p
                  className={`text-[12px] font-medium ${
                    message.type === 'ok'
                      ? 'text-gcal-green'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                >
                  {message.text}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

