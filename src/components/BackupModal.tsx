import { useRef, useState } from 'react';
import { Cloud, Download, FileSpreadsheet, HardDrive, LogIn, Upload, X } from 'lucide-react';
import { MAX_BACKUP_BYTES } from '../../shared/backupPayload.mjs';
import { exportBackupData, importBackupData } from '../db/database';
import { scheduleFileSync, type FileSyncState } from '../db/fileSync';
import type { Session, SlotType, Status, Subject } from '../types';
import { formatLocalDate } from '../utils/time';

interface BackupModalProps {
  open: boolean;
  fileSync: FileSyncState;
  sessions: Session[];
  subjects: Subject[];
  statuses: Status[];
  slotTypes: SlotType[];
  onClose: () => void;
  onOpenSyncModal: () => void;
}

export function BackupModal({
  open,
  fileSync,
  sessions,
  subjects,
  statuses,
  slotTypes,
  onClose,
  onOpenSyncModal,
}: BackupModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  if (!open) return null;

  const triggerDownload = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = async () => {
    const payload = await exportBackupData();
    const today = formatLocalDate(new Date());
    triggerDownload(
      JSON.stringify(payload, null, 2),
      `attendance-backup-${today}.json`,
      'application/json'
    );
    setMessage({ type: 'ok', text: 'JSON backup downloaded.' });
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
    setMessage({ type: 'ok', text: 'CSV log downloaded.' });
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
        type: 'ok',
        text: `Restored ${counts.sessions} sessions, ${counts.subjects} subjects, ${counts.statuses} statuses, ${counts.slotTypes} slots${
          counts.semesters > 0 ? `, and ${counts.semesters} semesters` : ''
        }.`,
      });
    } catch (err) {
      setMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to import backup file.',
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 dark:bg-black/60"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 p-5"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-[17px] font-medium text-gcal-text">
            Backup & Restore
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

        <div className="mb-4 px-3 py-2.5 rounded-xl bg-gcal-shell border border-gcal-borderLight flex items-start gap-2.5 text-[12px] text-gcal-textMuted">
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

        <div className="space-y-2.5">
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

          <div className="pt-2 border-t border-gcal-borderLight">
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
        </div>

        {message && (
          <p
            className={`mt-3 text-[12px] font-medium ${
              message.type === 'ok' ? 'text-gcal-green' : 'text-red-600 dark:text-red-400'
            }`}
          >
            {message.text}
          </p>
        )}
      </div>
    </div>
  );
}

