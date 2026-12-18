import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { createId, db, DEFAULT_SETTINGS } from '../db/database';
import { scheduleFileSync } from '../db/fileSync';
import type {
  AppSettings,
  DisabledMode,
  RecurrenceRule,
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
  findDuplicateStatusLabel,
  findPendingStatus,
  getNextStatusSortOrder,
  isPendingStatus,
  pickAutoExcludedStatusLabel,
  sortStatuses,
  sortSubjectsAlphabetically,
} from '../utils/attendance';
import { pickNextSubjectColor } from '../utils/colors';
import { planSeriesReconciliation } from '../utils/recurrence';
import { planStarterTemplateSeed } from '../utils/starterTemplate';

export function useAttendanceData() {
  const rawSubjects = useLiveQuery(() => db.subjects.toArray(), []);
  const rawStatuses = useLiveQuery(() => db.statuses.toArray(), []);
  const rawSlotTypes = useLiveQuery(() => db.slotTypes.orderBy('start_time').toArray(), []);
  const rawSessions = useLiveQuery(() => db.sessions.toArray(), []);
  const rawSemesters = useLiveQuery(() => db.semesters.orderBy('start_date').toArray(), []);
  const storedSettings = useLiveQuery(() => db.settings.get('default'), []);

  const isLoaded =
    rawSubjects !== undefined &&
    rawStatuses !== undefined &&
    rawSlotTypes !== undefined &&
    rawSessions !== undefined &&
    rawSemesters !== undefined;

  const subjects = useMemo(
    () => (rawSubjects ? sortSubjectsAlphabetically(rawSubjects) : []),
    [rawSubjects]
  );
  const statuses = useMemo(
    () => (rawStatuses ? sortStatuses(rawStatuses) : []),
    [rawStatuses]
  );
  const slotTypes = rawSlotTypes ?? [];
  const sessions = rawSessions ?? [];
  const semesters = rawSemesters ?? [];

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
    isLoaded,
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
  const cleanLabel = input.label.trim();
  if (!cleanLabel) {
    throw new Error('Status label is required.');
  }
  const existingStatuses = await db.statuses.toArray();
  const duplicate = findDuplicateStatusLabel(cleanLabel, existingStatuses, input.id);
  if (duplicate) {
    throw new Error(`A status named "${duplicate.label}" already exists.`);
  }

  if (input.id) {
    const current = existingStatuses.find((st) => st.id === input.id);
    const preservePending = current ? isPendingStatus(current) : false;
    await db.statuses.update(input.id, {
      label: preservePending ? 'Pending' : cleanLabel,
      category: preservePending ? 'EXCLUDED' : input.category,
      color: input.color,
    });
    scheduleFileSync();
    const existing = await db.statuses.get(input.id);
    if (existing) return existing;
  }
  const status: Status = {
    id: createId(),
    label: cleanLabel,
    category: input.category,
    color: input.color,
    sort_order: getNextStatusSortOrder(existingStatuses),
    created_at: Date.now(),
  };
  await db.statuses.add(status);
  scheduleFileSync();
  return status;
}

export async function reorderStatuses(orderedIds: string[]): Promise<void> {
  const allStatuses = await db.statuses.toArray();
  const rank = new Map(orderedIds.map((id, idx) => [id, idx]));
  let nextIdx = orderedIds.length;
  const sorted = sortStatuses(allStatuses);
  const updates: Status[] = [];
  for (const st of sorted) {
    const nextOrder = rank.get(st.id) ?? nextIdx++;
    if (st.sort_order !== nextOrder) {
      updates.push({ ...st, sort_order: nextOrder });
    }
  }
  if (updates.length > 0) {
    await db.statuses.bulkPut(updates);
    scheduleFileSync();
  }
}

export type DeleteStatusResolution =
  | { mode: 'reassign'; targetStatusId?: string | null }
  | { mode: 'delete_sessions' };

export interface DeleteStatusResult {
  deletedCount: number;
  reassignedCount: number;
  targetStatusLabel: string | null;
}

export async function ensurePendingStatus(): Promise<Status> {
  let created = false;
  const result = await db.transaction('rw', db.statuses, async () => {
    const existingStatuses = await db.statuses.toArray();
    const existing = findPendingStatus(existingStatuses);
    if (existing) return existing;

    const label = pickAutoExcludedStatusLabel('pending', existingStatuses);
    const nextStatus: Status = {
      id: createId(),
      label,
      category: 'EXCLUDED',
      color: PENDING_STATUS_COLOR,
      sort_order: getNextStatusSortOrder(existingStatuses),
      created_at: Date.now(),
    };
    await db.statuses.add(nextStatus);
    created = true;
    return nextStatus;
  });
  if (created) {
    scheduleFileSync();
  }
  return result;
}

export async function deleteStatus(
  id: string,
  resolution: DeleteStatusResolution = { mode: 'reassign' }
): Promise<DeleteStatusResult> {
  const result = await db.transaction('rw', [db.statuses, db.sessions], async () => {
    const target = await db.statuses.get(id);
    if (!target) {
      return { deletedCount: 0, reassignedCount: 0, targetStatusLabel: null };
    }
    if (isPendingStatus(target)) {
      throw new Error('The default Pending status cannot be deleted.');
    }

    const affectedCount = await db.sessions.where('status_id').equals(id).count();
    if (affectedCount === 0) {
      await db.statuses.delete(id);
      return { deletedCount: 0, reassignedCount: 0, targetStatusLabel: null };
    }

    if (resolution.mode === 'delete_sessions') {
      await db.sessions.where('status_id').equals(id).delete();
      await db.statuses.delete(id);
      return {
        deletedCount: affectedCount,
        reassignedCount: 0,
        targetStatusLabel: null,
      };
    }

    let replacement: Status | undefined;
    if (resolution.targetStatusId && resolution.targetStatusId !== id) {
      replacement = await db.statuses.get(resolution.targetStatusId);
    }
    if (!replacement) {
      const pendingId = await getOrCreateExcludedStatusId('pending');
      replacement = await db.statuses.get(pendingId);
    }
    if (!replacement) {
      throw new Error('Could not find a fallback status for existing sessions.');
    }

    await db.sessions
      .where('status_id')
      .equals(id)
      .modify({ status_id: replacement.id, updated_at: Date.now() });
    await db.statuses.delete(id);

    return {
      deletedCount: 0,
      reassignedCount: affectedCount,
      targetStatusLabel: replacement.label,
    };
  });
  scheduleFileSync();
  return result;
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

export type RecurrenceScope = 'single' | 'following' | 'all';

const PENDING_STATUS_COLOR = '#5f6368';

export async function getOrCreateExcludedStatusId(
  kind: 'pending' | 'off' = 'pending'
): Promise<string> {
  const existingStatuses = await db.statuses.toArray();
  const excluded = existingStatuses.filter((st) => st.category === 'EXCLUDED');

  if (kind === 'off') {
    const offMatch =
      excluded.find((st) => st.label.trim().toLowerCase() === 'off') ??
      excluded.find((st) => st.label.trim().toLowerCase() === 'class off') ??
      excluded.find((st) => st.label.trim().toLowerCase() !== 'pending');
    if (offMatch) return offMatch.id;

    const createdOff: Status = {
      id: createId(),
      label: pickAutoExcludedStatusLabel('off', existingStatuses),
      category: 'EXCLUDED',
      color: PENDING_STATUS_COLOR,
      sort_order: getNextStatusSortOrder(existingStatuses),
      created_at: Date.now(),
    };
    await db.statuses.add(createdOff);
    return createdOff.id;
  }

  const found =
    excluded.find((st) => st.label.trim().toLowerCase() === 'pending') ??
    excluded.find((st) => st.label.trim().toLowerCase() === 'room pending');
  if (found) return found.id;

  const created: Status = {
    id: createId(),
    label: pickAutoExcludedStatusLabel('pending', existingStatuses),
    category: 'EXCLUDED',
    color: PENDING_STATUS_COLOR,
    sort_order: getNextStatusSortOrder(existingStatuses),
    created_at: Date.now(),
  };
  await db.statuses.add(created);
  return created.id;
}

async function getOrCreatePendingStatusId(): Promise<string> {
  return getOrCreateExcludedStatusId('pending');
}

export async function createSessionsFromRoomSuggestions(
  items: Array<{
    isExcluded: boolean;
    targetStatusId?: string | null;
    buildFields: (targetStatusId: string) => Omit<Session, 'id' | 'created_at' | 'updated_at'>;
  }>,
  replaceSessionIds: string[] = []
): Promise<{ created: Session[]; replacedSessions: Session[] }> {
  if (items.length === 0) return { created: [], replacedSessions: [] };
  const uniqueReplaceIds = Array.from(new Set(replaceSessionIds.filter(Boolean)));
  const now = Date.now();
  const result = await db.transaction('rw', [db.statuses, db.sessions], async () => {
    let pendingStatusId: string | null = null;
    let offStatusId: string | null = null;
    let validStatusIds: Set<string> | null = null;
    if (items.some((item) => Boolean(item.targetStatusId))) {
      const allStatuses = await db.statuses.toArray();
      validStatusIds = new Set(allStatuses.map((s) => s.id));
    }

    const replacedSessions: Session[] = [];
    if (uniqueReplaceIds.length > 0) {
      const existing = await db.sessions.bulkGet(uniqueReplaceIds);
      for (const s of existing) {
        if (s) replacedSessions.push(s);
      }
      if (replacedSessions.length > 0) {
        await db.sessions.bulkDelete(replacedSessions.map((s) => s.id));
      }
    }

    const toAdd: Session[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      let statusId: string;
      if (item.targetStatusId && validStatusIds?.has(item.targetStatusId)) {
        statusId = item.targetStatusId;
      } else if (item.isExcluded) {
        if (!offStatusId) {
          offStatusId = await getOrCreateExcludedStatusId('off');
        }
        statusId = offStatusId;
      } else {
        if (!pendingStatusId) {
          pendingStatusId = await getOrCreateExcludedStatusId('pending');
        }
        statusId = pendingStatusId;
      }
      const fields = item.buildFields(statusId);
      toAdd.push({
        id: createId(),
        date: fields.date,
        start_time: fields.start_time,
        end_time: fields.end_time,
        slot_type_id: fields.slot_type_id ?? null,
        subject_id: fields.subject_id,
        status_id: fields.status_id,
        points: fields.points,
        note: fields.note?.trim() || undefined,
        ...(fields.room_source ? { room_source: fields.room_source } : {}),
        created_at: now + i,
        updated_at: now + i,
      });
    }

    await db.sessions.bulkAdd(toAdd);
    return { created: toAdd, replacedSessions };
  });

  scheduleFileSync();
  return result;
}

export async function applyRoomSessionUpdate(
  existingSessionId: string | null | undefined,
  patch: {
    date: string;
    start_time: string;
    end_time: string;
    slot_type_id?: string | null;
    subject_id: string;
    points: number;
    note?: string;
    room_source?: Session['room_source'];
    targetStatusId?: string | null;
    isExcluded: boolean;
  }
): Promise<{ previous: Session | null; updated: Session }> {
  const now = Date.now();
  const result = await db.transaction('rw', [db.statuses, db.sessions], async () => {
    const targetStatusExists = patch.targetStatusId
      ? Boolean(await db.statuses.get(patch.targetStatusId))
      : false;
    const existing = existingSessionId
      ? await db.sessions.get(existingSessionId)
      : undefined;

    if (existing) {
      const previous = { ...existing };
      let nextStatusId = existing.status_id;
      if (patch.targetStatusId && targetStatusExists) {
        nextStatusId = patch.targetStatusId;
      } else if (patch.isExcluded) {
        nextStatusId = await getOrCreateExcludedStatusId('off');
      }
      const nextRoomSource = patch.room_source ?? existing.room_source;
      const updated: Session = {
        ...existing,
        date: patch.date,
        start_time: patch.start_time,
        end_time: patch.end_time,
        slot_type_id: patch.slot_type_id ?? null,
        subject_id: patch.subject_id,
        status_id: nextStatusId,
        points: patch.points,
        note: patch.note?.trim() || existing.note,
        ...(nextRoomSource ? { room_source: nextRoomSource } : {}),
        updated_at: now,
      };
      await db.sessions.put(updated);
      return { previous, updated };
    }

    const statusId =
      patch.targetStatusId && targetStatusExists
        ? patch.targetStatusId
        : await getOrCreateExcludedStatusId(patch.isExcluded ? 'off' : 'pending');
    const created: Session = {
      id: createId(),
      date: patch.date,
      start_time: patch.start_time,
      end_time: patch.end_time,
      slot_type_id: patch.slot_type_id ?? null,
      subject_id: patch.subject_id,
      status_id: statusId,
      points: patch.points,
      note: patch.note?.trim() || undefined,
      ...(patch.room_source ? { room_source: patch.room_source } : {}),
      created_at: now,
      updated_at: now,
    };
    await db.sessions.add(created);
    return { previous: null, updated: created };
  });

  scheduleFileSync();
  return result;
}

export async function saveRecurringSessions(
  baseInput: Omit<Session, 'id' | 'created_at' | 'updated_at'> & { id?: string },
  dates: string[],
  rule: RecurrenceRule,
  todayStr: string
): Promise<{
  created: Session[];
  updatedAnchorPrevious: Session | null;
}> {
  const now = Date.now();
  const recurrenceId = createId();

  return db.transaction(
    'rw',
    [db.statuses, db.sessions],
    async () => {
      let updatedAnchorPrevious: Session | null = null;
      const hasFutureDates = dates.some(
        (d) => d > todayStr && !(baseInput.id && d === baseInput.date)
      );
      const pendingStatusId = hasFutureDates
        ? await getOrCreatePendingStatusId()
        : baseInput.status_id;

      if (baseInput.id) {
        const existing = await db.sessions.get(baseInput.id);
        if (existing) {
          updatedAnchorPrevious = { ...existing };
          await db.sessions.update(baseInput.id, {
            date: baseInput.date,
            start_time: baseInput.start_time,
            end_time: baseInput.end_time,
            slot_type_id: baseInput.slot_type_id ?? null,
            subject_id: baseInput.subject_id,
            status_id: baseInput.status_id,
            points: baseInput.points,
            note: baseInput.note?.trim() || undefined,
            recurrence_id: recurrenceId,
            recurrence_rule: rule,
            updated_at: now,
          });
        }
      }

      const datesToInsert = baseInput.id
        ? dates.filter((d) => d !== baseInput.date)
        : dates;

      const created: Session[] = datesToInsert.map((dateStr, idx) => ({
        id: createId(),
        date: dateStr,
        start_time: baseInput.start_time,
        end_time: baseInput.end_time,
        slot_type_id: baseInput.slot_type_id ?? null,
        subject_id: baseInput.subject_id,
        status_id: dateStr > todayStr ? pendingStatusId : baseInput.status_id,
        points: baseInput.points,
        note: baseInput.note?.trim() || undefined,
        recurrence_id: recurrenceId,
        recurrence_rule: rule,
        created_at: now + idx,
        updated_at: now + idx,
      }));

      if (created.length > 0) {
        await db.sessions.bulkAdd(created);
      }
      scheduleFileSync();
      return { created, updatedAnchorPrevious };
    }
  );
}

export async function updateRecurringSessions(
  targetSession: Session,
  patch: Omit<Session, 'id' | 'created_at' | 'updated_at'>,
  scope: RecurrenceScope
): Promise<{ previous: Session[]; updatedCount: number }> {
  const now = Date.now();
  if (scope === 'single' || !targetSession.recurrence_id) {
    const previous = [{ ...targetSession }];
    await db.sessions.update(targetSession.id, {
      date: patch.date,
      start_time: patch.start_time,
      end_time: patch.end_time,
      slot_type_id: patch.slot_type_id ?? null,
      subject_id: patch.subject_id,
      status_id: patch.status_id,
      points: patch.points,
      note: patch.note?.trim() || undefined,
      updated_at: now,
    });
    scheduleFileSync();
    return { previous, updatedCount: 1 };
  }

  const series = await db.sessions
    .where('recurrence_id')
    .equals(targetSession.recurrence_id)
    .toArray();
  const targets =
    scope === 'following'
      ? series.filter((s) => s.date >= targetSession.date)
      : series;
  const previous = targets.map((s) => ({ ...s }));
  const statusChanged = patch.status_id !== targetSession.status_id;

  const updatedRows: Session[] = targets.map((s) => ({
    ...s,
    start_time: patch.start_time,
    end_time: patch.end_time,
    slot_type_id: patch.slot_type_id ?? null,
    subject_id: patch.subject_id,
    // Keep other occurrences' own status (e.g. future Pending) unless status was explicitly changed.
    status_id:
      s.id === targetSession.id || statusChanged ? patch.status_id : s.status_id,
    points: patch.points,
    note: patch.note?.trim() || undefined,
    updated_at: now,
  }));

  await db.sessions.bulkPut(updatedRows);
  scheduleFileSync();
  return { previous, updatedCount: updatedRows.length };
}

export async function reconcileRecurringSeries({
  targetSession,
  patch,
  nextRule,
  scope,
  targetSemester,
  todayStr,
}: {
  targetSession: Session;
  patch: Omit<Session, 'id' | 'created_at' | 'updated_at'>;
  nextRule: RecurrenceRule | null;
  scope: RecurrenceScope;
  targetSemester?: Pick<Semester, 'start_date' | 'end_date'> | null;
  todayStr: string;
}): Promise<{
  previousSnapshots: Session[];
  createdIds: string[];
  resultingCount: number;
}> {
  const now = Date.now();
  const seriesId = targetSession.recurrence_id;
  if (!seriesId) {
    return { previousSnapshots: [], createdIds: [], resultingCount: 0 };
  }

  return db.transaction('rw', [db.statuses, db.sessions], async () => {
    const allSessions = await db.sessions.toArray();
    const seriesSessions = allSessions.filter((s) => s.recurrence_id === seriesId);
    const hasEarlierOccurrences = seriesSessions.some(
      (s) => s.date < targetSession.date
    );
    const nextRecurrenceId =
      nextRule === null
        ? null
        : scope === 'following' && hasEarlierOccurrences
          ? createId()
          : seriesId;

    const otherSessions = allSessions.filter(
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

    const hasFutureInserts = plan.datesToInsert.some((d) => d > todayStr);
    const pendingStatusId = hasFutureInserts
      ? await getOrCreatePendingStatusId()
      : patch.status_id;

    const cleanNote = patch.note?.trim() || undefined;
    const toInsert: Session[] = plan.datesToInsert.map((dateStr, idx) => ({
      id: createId(),
      date: dateStr,
      start_time: patch.start_time,
      end_time: patch.end_time,
      slot_type_id: patch.slot_type_id ?? null,
      subject_id: patch.subject_id,
      status_id: dateStr > todayStr ? pendingStatusId : patch.status_id,
      points: patch.points,
      note: cleanNote,
      recurrence_id: nextRecurrenceId,
      recurrence_rule: nextRule,
      created_at: now + idx,
      updated_at: now + idx,
    }));

    if (plan.toDeleteIds.length > 0) {
      await db.sessions.bulkDelete(plan.toDeleteIds);
    }
    if (plan.toUpdate.length > 0) {
      await db.sessions.bulkPut(plan.toUpdate);
    }
    if (toInsert.length > 0) {
      await db.sessions.bulkAdd(toInsert);
    }

    scheduleFileSync();
    return {
      previousSnapshots: plan.previousSnapshots,
      createdIds: toInsert.map((s) => s.id),
      resultingCount: plan.toUpdate.length + toInsert.length,
    };
  });
}

export async function deleteRecurringSessions(
  targetSession: Session,
  scope: RecurrenceScope
): Promise<Session[]> {
  if (scope === 'single' || !targetSession.recurrence_id) {
    const snapshot = { ...targetSession };
    await db.sessions.delete(targetSession.id);
    scheduleFileSync();
    return [snapshot];
  }

  const series = await db.sessions
    .where('recurrence_id')
    .equals(targetSession.recurrence_id)
    .toArray();
  const targets =
    scope === 'following'
      ? series.filter((s) => s.date >= targetSession.date)
      : series;
  const previous = targets.map((s) => ({ ...s }));
  await db.sessions.bulkDelete(targets.map((s) => s.id));
  scheduleFileSync();
  return previous;
}

export async function deleteSession(id: string): Promise<void> {
  await db.sessions.delete(id);
  scheduleFileSync();
}

export async function deleteSessions(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.sessions.bulkDelete(ids);
  scheduleFileSync();
}

export async function restoreSession(session: Session): Promise<void> {
  await db.sessions.put(session);
  scheduleFileSync();
}

export async function restoreSessions(sessionsToRestore: Session[]): Promise<void> {
  if (sessionsToRestore.length === 0) return;
  await db.sessions.bulkPut(sessionsToRestore);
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

export async function applyStarterTemplate({
  subjectKeys,
  statusKeys,
  semesterId = null,
}: {
  subjectKeys?: readonly string[];
  statusKeys?: readonly string[];
  semesterId?: string | null;
} = {}): Promise<{
  createdSubjects: Subject[];
  createdStatuses: Status[];
}> {
  const result = await db.transaction(
    'rw',
    [db.subjects, db.statuses],
    async () => {
      const [existingSubjects, existingStatuses] = await Promise.all([
        db.subjects.toArray(),
        db.statuses.toArray(),
      ]);

      const planned = planStarterTemplateSeed({
        existingSubjects,
        existingStatuses,
        subjectKeys,
        statusKeys,
        semesterId,
        createId,
      });

      if (planned.subjectsToCreate.length > 0) {
        await db.subjects.bulkAdd(planned.subjectsToCreate);
      }
      if (planned.statusesToCreate.length > 0) {
        await db.statuses.bulkAdd(planned.statusesToCreate);
      }

      return {
        createdSubjects: planned.subjectsToCreate,
        createdStatuses: planned.statusesToCreate,
      };
    }
  );

  if (result.createdSubjects.length > 0 || result.createdStatuses.length > 0) {
    scheduleFileSync();
  }
  return result;
}

export async function revertStarterTemplate(
  subjectIds: readonly string[],
  statusIds: readonly string[]
): Promise<void> {
  if (subjectIds.length === 0 && statusIds.length === 0) return;

  const deletedAny = await db.transaction(
    'rw',
    [db.subjects, db.statuses, db.sessions],
    async () => {
      const allSessions = await db.sessions.toArray();
      const usedSubjectIds = new Set(allSessions.map((s) => s.subject_id));
      const usedStatusIds = new Set(allSessions.map((s) => s.status_id));

      const removableSubjectIds = subjectIds.filter((id) => !usedSubjectIds.has(id));
      const removableStatusIds = statusIds.filter((id) => !usedStatusIds.has(id));

      if (removableSubjectIds.length > 0) {
        await db.subjects.bulkDelete(removableSubjectIds);
      }
      if (removableStatusIds.length > 0) {
        await db.statuses.bulkDelete(removableStatusIds);
      }

      return removableSubjectIds.length > 0 || removableStatusIds.length > 0;
    }
  );

  if (deletedAny) {
    scheduleFileSync();
  }
}

