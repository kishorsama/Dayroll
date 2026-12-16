import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { createId, db, DEFAULT_SETTINGS } from '../db/database';
import { scheduleFileSync } from '../db/fileSync';
import type {
  AppSettings,
  DisabledMode,
  Semester,
  Session,
  SlotType,
  Status,
  Subject,
} from '../types';
import {
  calculateAttendanceSummary,
  calculateDailyAttendanceMap,
  calculateSemesterSummaries,
  filterSessionsBySemester,
  filterSubjectsBySemester,
  sortSubjectsAlphabetically,
} from '../utils/attendance';
import { pickNextSubjectColor } from '../utils/colors';

export function useAttendanceData() {
  const rawSubjects = useLiveQuery(() => db.subjects.toArray(), []);
  const subjects = useMemo(
    () => (rawSubjects ? sortSubjectsAlphabetically(rawSubjects) : []),
    [rawSubjects]
  );
  const statuses = useLiveQuery(() => db.statuses.orderBy('created_at').toArray(), []) ?? [];
  const slotTypes = useLiveQuery(() => db.slotTypes.orderBy('start_time').toArray(), []) ?? [];
  const sessions = useLiveQuery(() => db.sessions.toArray(), []) ?? [];
  const semesters = useLiveQuery(() => db.semesters.orderBy('start_date').toArray(), []) ?? [];
  const storedSettings = useLiveQuery(() => db.settings.get('default'), []);

  const settings: AppSettings = storedSettings ?? DEFAULT_SETTINGS;

  const activeSemester = useMemo(
    () =>
      settings.active_semester_id
        ? semesters.find((sem) => sem.id === settings.active_semester_id) ?? null
        : null,
    [semesters, settings.active_semester_id]
  );

  const visibleSubjects = useMemo(
    () => filterSubjectsBySemester(subjects, activeSemester?.id ?? null),
    [subjects, activeSemester]
  );

  const scopedSessions = useMemo(
    () => filterSessionsBySemester(sessions, activeSemester),
    [sessions, activeSemester]
  );

  const summary = useMemo(
    () => calculateAttendanceSummary(scopedSessions, visibleSubjects, statuses),
    [scopedSessions, visibleSubjects, statuses]
  );

  const semesterSummaries = useMemo(
    () => calculateSemesterSummaries(sessions, subjects, statuses, semesters),
    [sessions, subjects, statuses, semesters]
  );

  const dailyStatsMap = useMemo(
    () => calculateDailyAttendanceMap(sessions, subjects, statuses),
    [sessions, subjects, statuses]
  );

  const sessionsByDate = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (const s of sessions) {
      const list = map.get(s.date);
      if (list) {
        list.push(s);
      } else {
        map.set(s.date, [s]);
      }
    }
    return map;
  }, [sessions]);

  const subjectMap = useMemo(
    () => new Map(subjects.map((s) => [s.id, s])),
    [subjects]
  );

  const statusMap = useMemo(
    () => new Map(statuses.map((st) => [st.id, st])),
    [statuses]
  );

  const slotTypeMap = useMemo(
    () => new Map(slotTypes.map((sl) => [sl.id, sl])),
    [slotTypes]
  );

  return {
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
  };
}

export async function addSubject(
  name: string,
  color?: string,
  semesterId: string | null = null
): Promise<Subject> {
  const [existingSubjects, existingStatuses] = await Promise.all([
    db.subjects.toArray(),
    db.statuses.toArray(),
  ]);
  const scopedPool = filterSubjectsBySemester(existingSubjects, semesterId);
  const chosenColor = color || pickNextSubjectColor(scopedPool, name, existingStatuses);
  const subject: Subject = {
    id: createId(),
    name: name.trim(),
    color: chosenColor,
    semester_id: semesterId ?? null,
    disabled_mode: 'none',
    disabled_from: null,
    created_at: Date.now(),
  };
  await db.subjects.add(subject);
  scheduleFileSync();
  return subject;
}

export async function renameSubject(id: string, name: string): Promise<void> {
  await db.subjects.update(id, { name: name.trim() });
  scheduleFileSync();
}

export async function updateSubjectColor(id: string, color: string): Promise<void> {
  await db.subjects.update(id, { color });
  scheduleFileSync();
}

export async function updateSubjectSemester(
  id: string,
  semesterId: string | null
): Promise<void> {
  await db.subjects.update(id, { semester_id: semesterId ?? null });
  scheduleFileSync();
}

export async function setSubjectDisable(
  id: string,
  disabled_mode: DisabledMode,
  disabled_from: string | null = null
): Promise<void> {
  await db.subjects.update(id, {
    disabled_mode,
    disabled_from: disabled_mode === 'from_date' ? disabled_from : null,
  });
  scheduleFileSync();
}

export async function deleteSubjectAndSessions(id: string): Promise<void> {
  await db.transaction('rw', [db.subjects, db.sessions], async () => {
    await db.sessions.where('subject_id').equals(id).delete();
    await db.subjects.delete(id);
  });
  scheduleFileSync();
}

export async function saveStatus(
  input: Omit<Status, 'id' | 'created_at'> & { id?: string }
): Promise<Status> {
  if (input.id) {
    await db.statuses.update(input.id, {
      label: input.label.trim(),
      category: input.category,
      color: input.color,
    });
    scheduleFileSync();
    const existing = await db.statuses.get(input.id);
    if (existing) return existing;
  }
  const status: Status = {
    id: createId(),
    label: input.label.trim(),
    category: input.category,
    color: input.color,
    created_at: Date.now(),
  };
  await db.statuses.add(status);
  scheduleFileSync();
  return status;
}

export async function deleteStatus(id: string): Promise<void> {
  await db.transaction('rw', [db.statuses, db.sessions], async () => {
    await db.sessions.where('status_id').equals(id).delete();
    await db.statuses.delete(id);
  });
  scheduleFileSync();
}

export async function saveSlotType(
  input: Omit<SlotType, 'id' | 'created_at'> & { id?: string }
): Promise<SlotType> {
  if (input.id) {
    await db.slotTypes.update(input.id, {
      name: input.name.trim(),
      start_time: input.start_time,
      end_time: input.end_time,
      weighting_mode: input.weighting_mode,
      default_duration_hours: input.default_duration_hours,
    });
    scheduleFileSync();
    const existing = await db.slotTypes.get(input.id);
    if (existing) return existing;
  }
  const slot: SlotType = {
    id: createId(),
    name: input.name.trim(),
    start_time: input.start_time,
    end_time: input.end_time,
    weighting_mode: input.weighting_mode,
    default_duration_hours: input.default_duration_hours,
    created_at: Date.now(),
  };
  await db.slotTypes.add(slot);
  scheduleFileSync();
  return slot;
}

export async function deleteSlotType(id: string): Promise<void> {
  await db.transaction('rw', [db.slotTypes, db.sessions], async () => {
    await db.sessions
      .where('slot_type_id')
      .equals(id)
      .modify({ slot_type_id: null });
    await db.slotTypes.delete(id);
  });
  scheduleFileSync();
}

export async function saveSession(
  input: Omit<Session, 'id' | 'created_at' | 'updated_at'> & { id?: string }
): Promise<Session> {
  const now = Date.now();
  if (input.id) {
    await db.sessions.update(input.id, {
      date: input.date,
      start_time: input.start_time,
      end_time: input.end_time,
      slot_type_id: input.slot_type_id ?? null,
      subject_id: input.subject_id,
      status_id: input.status_id,
      points: input.points,
      note: input.note?.trim() || undefined,
      updated_at: now,
    });
    scheduleFileSync();
    const updated = await db.sessions.get(input.id);
    if (updated) return updated;
  }
  const session: Session = {
    id: createId(),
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
  await db.sessions.add(session);
  scheduleFileSync();
  return session;
}

export async function deleteSession(id: string): Promise<void> {
  await db.sessions.delete(id);
  scheduleFileSync();
}

export async function restoreSession(session: Session): Promise<void> {
  await db.sessions.put(session);
  scheduleFileSync();
}

export async function saveSemester(
  input: Omit<Semester, 'id' | 'created_at'> & { id?: string }
): Promise<Semester> {
  if (input.id) {
    await db.semesters.update(input.id, {
      name: input.name.trim(),
      start_date: input.start_date,
      end_date: input.end_date,
    });
    scheduleFileSync();
    const existing = await db.semesters.get(input.id);
    if (existing) return existing;
  }
  const semester: Semester = {
    id: createId(),
    name: input.name.trim(),
    start_date: input.start_date,
    end_date: input.end_date,
    created_at: Date.now(),
  };
  await db.semesters.add(semester);
  scheduleFileSync();
  return semester;
}

export async function deleteSemester(id: string): Promise<void> {
  await db.transaction('rw', [db.semesters, db.subjects, db.settings], async () => {
    await db.semesters.delete(id);
    await db.subjects.where('semester_id').equals(id).modify({ semester_id: null });
    const current = await db.settings.get('default');
    if (current?.active_semester_id === id) {
      await db.settings.put({ ...current, active_semester_id: null, id: 'default' });
    }
  });
  scheduleFileSync();
}

export async function updateAppSettings(patch: Partial<AppSettings>): Promise<void> {
  const current = (await db.settings.get('default')) ?? DEFAULT_SETTINGS;
  await db.settings.put({ ...current, ...patch, id: 'default' });
  scheduleFileSync();
}

