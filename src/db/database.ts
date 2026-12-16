import Dexie, { type Table } from 'dexie';
import type {
  AppSettings,
  BackupPayloadV1,
  Semester,
  Session,
  SlotType,
  Status,
  Subject,
} from '../types';
import { normalizeSubjectColors, type MaybeColoredSubject } from '../utils/colors';

export const DEFAULT_SETTINGS: AppSettings = {
  id: 'default',
  timeline_start_hour: 7,
  timeline_end_hour: 20,
  target_percentage: 75,
  week_starts_on: 0,
  active_semester_id: null,
};

export class AttendanceDatabase extends Dexie {
  subjects!: Table<Subject, string>;
  statuses!: Table<Status, string>;
  slotTypes!: Table<SlotType, string>;
  sessions!: Table<Session, string>;
  semesters!: Table<Semester, string>;
  settings!: Table<AppSettings, string>;

  constructor() {
    super('attendance_tracker_db');
    this.version(1).stores({
      subjects: 'id, name, disabled_mode, created_at',
      statuses: 'id, label, category, created_at',
      slotTypes: 'id, start_time, weighting_mode, created_at',
      sessions: 'id, date, subject_id, status_id, slot_type_id, [date+start_time]',
      settings: 'id',
    });
    this.version(2)
      .stores({
        subjects: 'id, name, disabled_mode, created_at',
        statuses: 'id, label, category, created_at',
        slotTypes: 'id, start_time, weighting_mode, created_at',
        sessions: 'id, date, subject_id, status_id, slot_type_id, [date+start_time]',
        settings: 'id',
      })
      .upgrade(async (tx) => {
        const [subjects, statuses] = await Promise.all([
          tx.table('subjects').toArray(),
          tx.table('statuses').toArray(),
        ]);
        const { subjects: normalized, changed } = normalizeSubjectColors(
          subjects as MaybeColoredSubject[],
          statuses as Status[]
        );
        if (changed) {
          await tx.table('subjects').bulkPut(normalized);
        }
      });
    this.version(3).stores({
      subjects: 'id, name, disabled_mode, created_at',
      statuses: 'id, label, category, created_at',
      slotTypes: 'id, start_time, weighting_mode, created_at',
      sessions: 'id, date, subject_id, status_id, slot_type_id, [date+start_time]',
      semesters: 'id, start_date, end_date, created_at',
      settings: 'id',
    });
    this.version(4).stores({
      subjects: 'id, name, disabled_mode, semester_id, created_at',
      statuses: 'id, label, category, created_at',
      slotTypes: 'id, start_time, weighting_mode, created_at',
      sessions: 'id, date, subject_id, status_id, slot_type_id, [date+start_time]',
      semesters: 'id, start_date, end_date, created_at',
      settings: 'id',
    });
    this.version(5).stores({
      subjects: 'id, name, disabled_mode, semester_id, created_at',
      statuses: 'id, label, category, created_at',
      slotTypes: 'id, start_time, weighting_mode, created_at',
      sessions:
        'id, date, subject_id, status_id, slot_type_id, recurrence_id, [date+start_time]',
      semesters: 'id, start_date, end_date, created_at',
      settings: 'id',
    });
  }
}

export const db = new AttendanceDatabase();

export function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export async function exportBackupData(): Promise<BackupPayloadV1> {
  const [subjects, statuses, slotTypes, sessions, semesters, settings] = await Promise.all([
    db.subjects.orderBy('created_at').toArray(),
    db.statuses.orderBy('created_at').toArray(),
    db.slotTypes.orderBy('created_at').toArray(),
    db.sessions.toArray(),
    db.semesters.orderBy('start_date').toArray(),
    db.settings.get('default'),
  ]);

  return {
    version: 1,
    exported_at: new Date().toISOString(),
    subjects,
    statuses,
    slotTypes,
    sessions,
    semesters,
    settings: settings ?? DEFAULT_SETTINGS,
  };
}

export async function importBackupData(raw: unknown): Promise<{
  subjects: number;
  statuses: number;
  slotTypes: number;
  sessions: number;
  semesters: number;
  subjectsColorMigrated: boolean;
}> {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid backup file: expected a JSON object.');
  }
  const data = raw as Partial<BackupPayloadV1>;
  if (data.version !== 1) {
    throw new Error('Unsupported backup version.');
  }
  if (
    !Array.isArray(data.subjects) ||
    !Array.isArray(data.statuses) ||
    !Array.isArray(data.slotTypes) ||
    !Array.isArray(data.sessions)
  ) {
    throw new Error('Backup file is missing required collections.');
  }
  const semesters = Array.isArray(data.semesters) ? data.semesters : [];

  const { subjects: normalizedSubjects, changed: subjectsColorMigrated } =
    normalizeSubjectColors(data.subjects as MaybeColoredSubject[], data.statuses as Status[]);

  await db.transaction(
    'rw',
    [db.subjects, db.statuses, db.slotTypes, db.sessions, db.semesters, db.settings],
    async () => {
      await Promise.all([
        db.subjects.clear(),
        db.statuses.clear(),
        db.slotTypes.clear(),
        db.sessions.clear(),
        db.semesters.clear(),
      ]);

      if (normalizedSubjects.length > 0) await db.subjects.bulkAdd(normalizedSubjects);
      if (data.statuses!.length > 0) await db.statuses.bulkAdd(data.statuses!);
      if (data.slotTypes!.length > 0) await db.slotTypes.bulkAdd(data.slotTypes!);
      if (data.sessions!.length > 0) await db.sessions.bulkAdd(data.sessions!);
      if (semesters.length > 0) await db.semesters.bulkAdd(semesters);
      if (data.settings) {
        const rawStart = Number(data.settings.timeline_start_hour);
        const startHour = Number.isFinite(rawStart)
          ? Math.max(0, Math.min(22, Math.floor(rawStart)))
          : DEFAULT_SETTINGS.timeline_start_hour;
        const rawEnd = Number(data.settings.timeline_end_hour);
        const endHour = Number.isFinite(rawEnd)
          ? Math.max(startHour + 1, Math.min(24, Math.floor(rawEnd)))
          : Math.max(startHour + 1, DEFAULT_SETTINGS.timeline_end_hour);
        const rawTarget = Number(data.settings.target_percentage);
        const targetPct = Number.isFinite(rawTarget)
          ? Math.max(1, Math.min(100, rawTarget))
          : DEFAULT_SETTINGS.target_percentage;

        await db.settings.put({
          ...DEFAULT_SETTINGS,
          ...data.settings,
          id: 'default',
          timeline_start_hour: startHour,
          timeline_end_hour: endHour,
          target_percentage: targetPct,
          week_starts_on: data.settings.week_starts_on === 1 ? 1 : 0,
        });
      }
    }
  );

  return {
    subjects: normalizedSubjects.length,
    statuses: data.statuses.length,
    slotTypes: data.slotTypes.length,
    sessions: data.sessions.length,
    semesters: semesters.length,
    subjectsColorMigrated,
  };
}

export async function clearAllLocalData(): Promise<void> {
  await db.transaction(
    'rw',
    [db.subjects, db.statuses, db.slotTypes, db.sessions, db.semesters, db.settings],
    async () => {
      await Promise.all([
        db.subjects.clear(),
        db.statuses.clear(),
        db.slotTypes.clear(),
        db.sessions.clear(),
        db.semesters.clear(),
        db.settings.clear(),
      ]);
    }
  );
}

