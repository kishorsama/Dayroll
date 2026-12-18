import { sanitizeSharePayload } from '../../shared/sharePayload.mjs';
import { createId, db, DEFAULT_SETTINGS, exportBackupData } from '../db/database';
import { scheduleFileSync } from '../db/fileSync';
import type {
  AppSettings,
  BackupPayloadV1,
  RecurrenceRule,
  Semester,
  Session,
  SharePayloadV1,
  ShareSemester,
  ShareSettingsPatch,
  ShareSlotType,
  ShareStatus,
  ShareSubject,
  ShareTimetableSession,
  SlotType,
  Status,
  Subject,
} from '../types';
import {
  filterSubjectsBySemester,
  findDuplicateStatusLabel,
  findOverlappingSemester,
  getNextStatusSortOrder,
  isDateInSemester,
  isPendingStatus,
  pickAutoExcludedStatusLabel,
  pickUniqueStatusLabel,
} from './attendance';
import { pickNextSubjectColor } from './colors';
import { formatRecurrenceSummary } from './recurrence';
import { doMinuteRangesOverlap } from './rooms';
import { parseTimeToMinutes } from './time';

export const SHARE_SETTING_LABELS: Record<
  keyof ShareSettingsPatch,
  { label: string; formatValue: (val: unknown, semesters?: readonly ShareSemester[] | readonly Semester[]) => string }
> = {
  target_percentage: {
    label: 'Target attendance %',
    formatValue: (v) => `${Number(v)}%`,
  },
  timeline_start_hour: {
    label: 'Timeline start hour',
    formatValue: (v) => `${String(Number(v)).padStart(2, '0')}:00`,
  },
  timeline_end_hour: {
    label: 'Timeline end hour',
    formatValue: (v) => `${String(Number(v)).padStart(2, '0')}:00`,
  },
  week_starts_on: {
    label: 'Week starts on',
    formatValue: (v) => (Number(v) === 1 ? 'Monday' : 'Sunday'),
  },
  active_semester_id: {
    label: 'Active semester',
    formatValue: (v, semesters = []) => {
      if (!v) return 'All time';
      const found = semesters.find((s) => s.id === v);
      return found ? found.name : 'Selected semester';
    },
  },
};

export interface ShareTimetableSeriesSummary {
  recurrenceId: string;
  subjectId: string;
  subjectName: string;
  subjectColor: string;
  startTime: string;
  endTime: string;
  slotTypeId: string | null;
  count: number;
  firstDate: string;
  lastDate: string;
  ruleSummary: string;
  rule: RecurrenceRule;
  sessions: Session[];
}

export interface SummarizedTimetableCandidates {
  series: ShareTimetableSeriesSummary[];
  standaloneSessions: Session[];
}

export function summarizeTimetableCandidates(
  sessions: readonly Session[],
  subjects: readonly Subject[],
  semesters: readonly Semester[],
  scopeSemesterId: string | '__ALL__' = '__ALL__'
): SummarizedTimetableCandidates {
  const subjectMap = new Map(subjects.map((s) => [s.id, s]));
  const scopeSemester =
    scopeSemesterId !== '__ALL__' && scopeSemesterId
      ? semesters.find((sem) => sem.id === scopeSemesterId) ?? null
      : null;

  const inScope = (s: Session): boolean => {
    const subj = subjectMap.get(s.subject_id);
    if (!subj) return false;
    if (scopeSemester) {
      if (!isDateInSemester(s.date, scopeSemester)) return false;
      if (subj.semester_id && subj.semester_id !== scopeSemester.id) return false;
    }
    return true;
  };

  const seriesBuckets = new Map<string, Session[]>();
  const standaloneSessions: Session[] = [];

  for (const s of sessions) {
    if (!inScope(s)) continue;
    if (s.recurrence_id && s.recurrence_rule) {
      const list = seriesBuckets.get(s.recurrence_id);
      if (list) list.push(s);
      else seriesBuckets.set(s.recurrence_id, [s]);
    } else {
      standaloneSessions.push(s);
    }
  }

  const series: ShareTimetableSeriesSummary[] = [];
  for (const [recurrenceId, list] of seriesBuckets.entries()) {
    const sorted = [...list].sort(
      (a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time)
    );
    const rep = sorted.find((s) => s.recurrence_rule) ?? sorted[0];
    if (!rep?.recurrence_rule) continue;
    const subj = subjectMap.get(rep.subject_id);
    if (!subj) continue;
    series.push({
      recurrenceId,
      subjectId: subj.id,
      subjectName: subj.name,
      subjectColor: subj.color,
      startTime: rep.start_time,
      endTime: rep.end_time,
      slotTypeId: rep.slot_type_id ?? null,
      count: sorted.length,
      firstDate: sorted[0].date,
      lastDate: sorted[sorted.length - 1].date,
      ruleSummary: formatRecurrenceSummary(rep.recurrence_rule, rep.date),
      rule: rep.recurrence_rule,
      sessions: sorted,
    });
  }

  series.sort(
    (a, b) =>
      a.subjectName.localeCompare(b.subjectName) ||
      a.startTime.localeCompare(b.startTime) ||
      a.firstDate.localeCompare(b.firstDate)
  );
  standaloneSessions.sort(
    (a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time)
  );

  return { series, standaloneSessions };
}

export interface BuildSharePayloadInput {
  title?: string;
  description?: string;
  subjects: readonly Subject[];
  statuses: readonly Status[];
  slotTypes: readonly SlotType[];
  semesters: readonly Semester[];
  sessions: readonly Session[];
  settings: AppSettings;
  selectedSubjectIds: ReadonlySet<string>;
  selectedStatusIds: ReadonlySet<string>;
  selectedSlotTypeIds: ReadonlySet<string>;
  selectedSemesterIds: ReadonlySet<string>;
  selectedSettingsKeys: ReadonlySet<keyof ShareSettingsPatch>;
  includeTimetable: boolean;
  selectedSeriesIds: ReadonlySet<string>;
  includeNonRecurring: boolean;
  timetableScopeSemesterId?: string | '__ALL__';
}

export function buildSharePayloadFromLocal(
  input: BuildSharePayloadInput
): SharePayloadV1 | null {
  const {
    title,
    description,
    subjects,
    statuses,
    slotTypes,
    semesters,
    sessions,
    settings,
    selectedSubjectIds,
    selectedStatusIds,
    selectedSlotTypeIds,
    selectedSemesterIds,
    selectedSettingsKeys,
    includeTimetable,
    selectedSeriesIds,
    includeNonRecurring,
    timetableScopeSemesterId = '__ALL__',
  } = input;

  const effectiveSubjectIds = new Set(selectedSubjectIds);
  const effectiveSlotIds = new Set(selectedSlotTypeIds);
  const timetableSeriesMeta: Record<string, RecurrenceRule> = {};
  const timetableSessions: ShareTimetableSession[] = [];

  if (includeTimetable) {
    const candidates = summarizeTimetableCandidates(
      sessions,
      subjects,
      semesters,
      timetableScopeSemesterId
    );
    const chosenSessions: Session[] = [];

    for (const ser of candidates.series) {
      if (!selectedSeriesIds.has(ser.recurrenceId)) continue;
      timetableSeriesMeta[ser.recurrenceId] = ser.rule;
      for (const s of ser.sessions) {
        chosenSessions.push(s);
      }
    }

    if (includeNonRecurring) {
      for (const s of candidates.standaloneSessions) {
        if (effectiveSubjectIds.size === 0 || effectiveSubjectIds.has(s.subject_id)) {
          chosenSessions.push(s);
        }
      }
    }

    for (const s of chosenSessions) {
      effectiveSubjectIds.add(s.subject_id);
      timetableSessions.push({
        date: s.date,
        start_time: s.start_time,
        end_time: s.end_time,
        subject_id: s.subject_id,
        slot_type_id:
          s.slot_type_id && effectiveSlotIds.has(s.slot_type_id) ? s.slot_type_id : null,
        points: s.points,
        ...(s.recurrence_id && timetableSeriesMeta[s.recurrence_id]
          ? { recurrence_id: s.recurrence_id }
          : {}),
      });
    }
  }

  const cleanSemesters: ShareSemester[] = semesters
    .filter((sem) => selectedSemesterIds.has(sem.id))
    .map((sem) => ({
      id: sem.id,
      name: sem.name,
      start_date: sem.start_date,
      end_date: sem.end_date,
    }));
  const cleanSemesterIdSet = new Set(cleanSemesters.map((s) => s.id));

  const cleanSubjects: ShareSubject[] = subjects
    .filter((subj) => effectiveSubjectIds.has(subj.id))
    .map((subj) => ({
      id: subj.id,
      name: subj.name,
      color: subj.color,
      semester_id:
        subj.semester_id && cleanSemesterIdSet.has(subj.semester_id)
          ? subj.semester_id
          : null,
    }));

  const cleanStatuses: ShareStatus[] = statuses
    .filter((st) => selectedStatusIds.has(st.id) && !isPendingStatus(st))
    .map((st) => ({
      id: st.id,
      label: st.label,
      category: st.category,
      color: st.color,
      ...(typeof st.sort_order === 'number' ? { sort_order: st.sort_order } : {}),
    }));

  const cleanSlots: ShareSlotType[] = slotTypes
    .filter((sl) => effectiveSlotIds.has(sl.id))
    .map((sl) => ({
      id: sl.id,
      name: sl.name,
      start_time: sl.start_time,
      end_time: sl.end_time,
      weighting_mode: sl.weighting_mode,
      default_duration_hours: sl.default_duration_hours,
    }));

  const cleanSettings: ShareSettingsPatch = {};
  if (selectedSettingsKeys.has('timeline_start_hour')) {
    cleanSettings.timeline_start_hour = settings.timeline_start_hour;
  }
  if (selectedSettingsKeys.has('timeline_end_hour')) {
    cleanSettings.timeline_end_hour = settings.timeline_end_hour;
  }
  if (selectedSettingsKeys.has('target_percentage')) {
    cleanSettings.target_percentage = settings.target_percentage;
  }
  if (selectedSettingsKeys.has('week_starts_on')) {
    cleanSettings.week_starts_on = settings.week_starts_on;
  }
  if (selectedSettingsKeys.has('active_semester_id')) {
    cleanSettings.active_semester_id =
      settings.active_semester_id && cleanSemesterIdSet.has(settings.active_semester_id)
        ? settings.active_semester_id
        : null;
  }

  const candidate: Record<string, unknown> = {
    version: 1,
    ...(title?.trim() ? { title: title.trim() } : {}),
    ...(description?.trim() ? { description: description.trim() } : {}),
    ...(cleanSubjects.length > 0 ? { subjects: cleanSubjects } : {}),
    ...(cleanStatuses.length > 0 ? { statuses: cleanStatuses } : {}),
    ...(cleanSlots.length > 0 ? { slotTypes: cleanSlots } : {}),
    ...(cleanSemesters.length > 0 ? { semesters: cleanSemesters } : {}),
    ...(Object.keys(cleanSettings).length > 0 ? { settings: cleanSettings } : {}),
    ...(timetableSessions.length > 0
      ? {
          timetable: {
            seriesMeta: timetableSeriesMeta,
            sessions: timetableSessions,
          },
        }
      : {}),
  };

  return sanitizeSharePayload(candidate);
}

export type SubjectConflictAction = 'reuse' | 'update_color' | 'create_copy';
export type StatusConflictAction = 'reuse' | 'replace' | 'create_copy';
export type SlotConflictAction = 'reuse' | 'create_copy';
export type SemesterConflictAction = 'skip_map' | 'replace_dates';
export type TimetableCollisionChoice = 'replace' | 'keep_existing' | 'keep_both';

export interface RecipientShareSelection {
  selectedSubjectIds: Set<string>;
  selectedStatusIds: Set<string>;
  selectedSlotTypeIds: Set<string>;
  selectedSemesterIds: Set<string>;
  selectedSettingKeys: Set<keyof ShareSettingsPatch>;
  includeTimetable: boolean;
  subjectResolutions: Record<string, SubjectConflictAction>;
  statusResolutions: Record<string, StatusConflictAction>;
  slotResolutions: Record<string, SlotConflictAction>;
  semesterResolutions: Record<string, SemesterConflictAction>;
}

export function createInitialRecipientSelection(
  payload: SharePayloadV1
): RecipientShareSelection {
  return {
    selectedSubjectIds: new Set((payload.subjects ?? []).map((s) => s.id)),
    selectedStatusIds: new Set(
      (payload.statuses ?? []).filter((s) => !isPendingStatus(s)).map((s) => s.id)
    ),
    selectedSlotTypeIds: new Set((payload.slotTypes ?? []).map((s) => s.id)),
    selectedSemesterIds: new Set((payload.semesters ?? []).map((s) => s.id)),
    selectedSettingKeys: new Set(
      payload.settings
        ? (Object.keys(payload.settings) as (keyof ShareSettingsPatch)[])
        : []
    ),
    includeTimetable: Boolean(payload.timetable && payload.timetable.sessions.length > 0),
    subjectResolutions: {},
    statusResolutions: {},
    slotResolutions: {},
    semesterResolutions: {},
  };
}

export interface LocalWorkspaceSnapshot {
  subjects: Subject[];
  statuses: Status[];
  slotTypes: SlotType[];
  semesters: Semester[];
  sessions: Session[];
  settings: AppSettings;
}

export interface ResolvedIncomingTimetableSession {
  key: string;
  date: string;
  start_time: string;
  end_time: string;
  localSubjectId: string;
  subjectName: string;
  subjectColor: string;
  localSlotTypeId: string | null;
  points: number;
  recurrenceKey: string | null;
  recurrenceRule: RecurrenceRule | null;
}

export interface TimetableCollision {
  id: string;
  index: number;
  incoming: ResolvedIncomingTimetableSession;
  overlapping: Session[];
}

export interface ShareImportPreviewAnalysis {
  overlappingSemesters: Map<string, Semester>;
  matchingSubjects: Map<string, Subject>;
  matchingStatuses: Map<string, { existing: Status; categoryMismatch: boolean }>;
  matchingSlots: Map<string, SlotType>;
  semesterIdMap: Map<string, string | null>;
  subjectIdMap: Map<string, string>;
  statusIdMap: Map<string, string>;
  slotIdMap: Map<string, string | null>;
  semestersToAdd: Semester[];
  semestersToUpdate: Semester[];
  subjectsToAdd: Subject[];
  subjectsToUpdate: Subject[];
  statusesToAdd: Status[];
  statusesToUpdate: Status[];
  slotsToAdd: SlotType[];
  settingsPatch: Partial<AppSettings> | null;
  nonCollidingSessions: ResolvedIncomingTimetableSession[];
  timetableCollisions: TimetableCollision[];
  exactDuplicateSkippedCount: number;
  skippedUnselectedTimetableCount: number;
}

function getUniqueSubjectCopyName(
  desiredName: string,
  existingNames: Set<string>
): string {
  const base = desiredName.trim() || 'Subject';
  let candidate = `${base} (Shared)`;
  if (!existingNames.has(candidate.toLowerCase())) return candidate;
  let idx = 2;
  while (existingNames.has(`${base} (${idx})`.toLowerCase())) {
    idx += 1;
  }
  return `${base} (${idx})`;
}

export function analyzeShareImport(
  payload: SharePayloadV1,
  selection: RecipientShareSelection,
  local: LocalWorkspaceSnapshot,
  createIdFn: () => string = createId,
  nowMs = Date.now()
): ShareImportPreviewAnalysis {
  const overlappingSemesters = new Map<string, Semester>();
  const matchingSubjects = new Map<string, Subject>();
  const matchingStatuses = new Map<string, { existing: Status; categoryMismatch: boolean }>();
  const matchingSlots = new Map<string, SlotType>();

  const semesterIdMap = new Map<string, string | null>();
  const semestersToAdd: Semester[] = [];
  const semestersToUpdate: Semester[] = [];
  const workingSemesters: Semester[] = [...local.semesters];

  for (const sem of payload.semesters ?? []) {
    if (!selection.selectedSemesterIds.has(sem.id)) continue;
    const overlap = findOverlappingSemester(
      { start_date: sem.start_date, end_date: sem.end_date },
      workingSemesters
    );
    if (overlap) {
      overlappingSemesters.set(sem.id, overlap);
      const action = selection.semesterResolutions[sem.id] ?? 'skip_map';
      if (action === 'replace_dates') {
        const otherOverlap = findOverlappingSemester(
          { id: overlap.id, start_date: sem.start_date, end_date: sem.end_date },
          workingSemesters
        );
        if (!otherOverlap) {
          const updated: Semester = {
            ...overlap,
            name: sem.name,
            start_date: sem.start_date,
            end_date: sem.end_date,
          };
          semestersToUpdate.push(updated);
          const idx = workingSemesters.findIndex((s) => s.id === overlap.id);
          if (idx >= 0) workingSemesters[idx] = updated;
        }
      }
      semesterIdMap.set(sem.id, overlap.id);
      continue;
    }

    const created: Semester = {
      id: createIdFn(),
      name: sem.name,
      start_date: sem.start_date,
      end_date: sem.end_date,
      created_at: nowMs + semestersToAdd.length,
    };
    semestersToAdd.push(created);
    workingSemesters.push(created);
    semesterIdMap.set(sem.id, created.id);
  }

  // Statuses first so pickNextSubjectColor avoids status colors
  const statusIdMap = new Map<string, string>();
  const statusesToAdd: Status[] = [];
  const statusesToUpdate: Status[] = [];
  const workingStatuses: Status[] = [...local.statuses];
  let nextSortOrder = getNextStatusSortOrder(workingStatuses);

  for (const st of payload.statuses ?? []) {
    if (!selection.selectedStatusIds.has(st.id) || isPendingStatus(st)) continue;
    const dup = findDuplicateStatusLabel(st.label, workingStatuses);
    if (dup) {
      matchingStatuses.set(st.id, {
        existing: dup,
        categoryMismatch: dup.category !== st.category,
      });
      const action = selection.statusResolutions[st.id] ?? 'reuse';
      if (action === 'reuse') {
        statusIdMap.set(st.id, dup.id);
        continue;
      }
      if (action === 'replace') {
        const updated: Status = {
          ...dup,
          category: st.category,
          color: st.color,
        };
        statusesToUpdate.push(updated);
        const idx = workingStatuses.findIndex((x) => x.id === dup.id);
        if (idx >= 0) workingStatuses[idx] = updated;
        statusIdMap.set(st.id, dup.id);
        continue;
      }
      const uniqueLabel = pickUniqueStatusLabel(st.label, workingStatuses, st.category);
      const created: Status = {
        id: createIdFn(),
        label: uniqueLabel,
        category: st.category,
        color: st.color,
        sort_order: nextSortOrder++,
        created_at: nowMs + statusesToAdd.length,
      };
      statusesToAdd.push(created);
      workingStatuses.push(created);
      statusIdMap.set(st.id, created.id);
      continue;
    }

    const created: Status = {
      id: createIdFn(),
      label: st.label,
      category: st.category,
      color: st.color,
      sort_order: nextSortOrder++,
      created_at: nowMs + statusesToAdd.length,
    };
    statusesToAdd.push(created);
    workingStatuses.push(created);
    statusIdMap.set(st.id, created.id);
  }

  // Subjects
  const subjectIdMap = new Map<string, string>();
  const resolvedSubjectMeta = new Map<string, { name: string; color: string }>();
  const subjectsToAdd: Subject[] = [];
  const subjectsToUpdate: Subject[] = [];
  const workingSubjects: Subject[] = [...local.subjects];

  for (const subj of payload.subjects ?? []) {
    if (!selection.selectedSubjectIds.has(subj.id)) continue;
    const mappedSemId = subj.semester_id
      ? semesterIdMap.get(subj.semester_id) ?? null
      : null;
    const scopedExisting = filterSubjectsBySemester(workingSubjects, mappedSemId);
    const normName = subj.name.trim().toLowerCase();
    const dup = scopedExisting.find((s) => s.name.trim().toLowerCase() === normName);

    if (dup) {
      matchingSubjects.set(subj.id, dup);
      const action = selection.subjectResolutions[subj.id] ?? 'reuse';
      if (action === 'reuse') {
        subjectIdMap.set(subj.id, dup.id);
        resolvedSubjectMeta.set(dup.id, { name: dup.name, color: dup.color });
        continue;
      }
      if (action === 'update_color') {
        const updated: Subject = { ...dup, color: subj.color };
        subjectsToUpdate.push(updated);
        const idx = workingSubjects.findIndex((x) => x.id === dup.id);
        if (idx >= 0) workingSubjects[idx] = updated;
        subjectIdMap.set(subj.id, dup.id);
        resolvedSubjectMeta.set(dup.id, { name: updated.name, color: updated.color });
        continue;
      }

      const usedNames = new Set(scopedExisting.map((s) => s.name.trim().toLowerCase()));
      const copyName = getUniqueSubjectCopyName(subj.name, usedNames);
      const copyColor = pickNextSubjectColor(scopedExisting, copyName, workingStatuses);
      const created: Subject = {
        id: createIdFn(),
        name: copyName,
        color: copyColor,
        semester_id: mappedSemId,
        disabled_mode: 'none',
        disabled_from: null,
        created_at: nowMs + subjectsToAdd.length,
      };
      subjectsToAdd.push(created);
      workingSubjects.push(created);
      subjectIdMap.set(subj.id, created.id);
      resolvedSubjectMeta.set(created.id, { name: created.name, color: created.color });
      continue;
    }

    const usedColorsLower = new Set([
      ...scopedExisting.map((s) => s.color.toLowerCase()),
      ...workingStatuses.map((st) => st.color.toLowerCase()),
    ]);
    const safeColor = usedColorsLower.has(subj.color.toLowerCase())
      ? pickNextSubjectColor(scopedExisting, subj.name, workingStatuses)
      : subj.color;

    const created: Subject = {
      id: createIdFn(),
      name: subj.name,
      color: safeColor,
      semester_id: mappedSemId,
      disabled_mode: 'none',
      disabled_from: null,
      created_at: nowMs + subjectsToAdd.length,
    };
    subjectsToAdd.push(created);
    workingSubjects.push(created);
    subjectIdMap.set(subj.id, created.id);
    resolvedSubjectMeta.set(created.id, { name: created.name, color: created.color });
  }

  // Slot types
  const slotIdMap = new Map<string, string | null>();
  const slotsToAdd: SlotType[] = [];
  const workingSlots: SlotType[] = [...local.slotTypes];

  for (const sl of payload.slotTypes ?? []) {
    if (!selection.selectedSlotTypeIds.has(sl.id)) continue;
    const normSlotName = sl.name.trim().toLowerCase();
    const match = workingSlots.find(
      (existing) =>
        (existing.start_time === sl.start_time && existing.end_time === sl.end_time) ||
        existing.name.trim().toLowerCase() === normSlotName
    );
    if (match) {
      matchingSlots.set(sl.id, match);
      const action = selection.slotResolutions[sl.id] ?? 'reuse';
      if (action === 'reuse') {
        slotIdMap.set(sl.id, match.id);
        continue;
      }
    }
    const created: SlotType = {
      id: createIdFn(),
      name: sl.name,
      start_time: sl.start_time,
      end_time: sl.end_time,
      weighting_mode: sl.weighting_mode,
      default_duration_hours: sl.default_duration_hours,
      created_at: nowMs + slotsToAdd.length,
    };
    slotsToAdd.push(created);
    workingSlots.push(created);
    slotIdMap.set(sl.id, created.id);
  }

  // Settings patch
  let settingsPatch: Partial<AppSettings> | null = null;
  if (payload.settings && selection.selectedSettingKeys.size > 0) {
    const patch: Partial<AppSettings> = {};
    if (
      selection.selectedSettingKeys.has('timeline_start_hour') &&
      payload.settings.timeline_start_hour !== undefined
    ) {
      patch.timeline_start_hour = payload.settings.timeline_start_hour;
    }
    if (
      selection.selectedSettingKeys.has('timeline_end_hour') &&
      payload.settings.timeline_end_hour !== undefined
    ) {
      patch.timeline_end_hour = payload.settings.timeline_end_hour;
    }
    if (
      selection.selectedSettingKeys.has('target_percentage') &&
      payload.settings.target_percentage !== undefined
    ) {
      patch.target_percentage = payload.settings.target_percentage;
    }
    if (
      selection.selectedSettingKeys.has('week_starts_on') &&
      payload.settings.week_starts_on !== undefined
    ) {
      patch.week_starts_on = payload.settings.week_starts_on;
    }
    if (
      selection.selectedSettingKeys.has('active_semester_id') &&
      payload.settings.active_semester_id !== undefined
    ) {
      const rawSemId = payload.settings.active_semester_id;
      if (rawSemId === null) {
        patch.active_semester_id = null;
      } else if (semesterIdMap.has(rawSemId)) {
        patch.active_semester_id = semesterIdMap.get(rawSemId) ?? null;
      }
    }

    // Clamp start/end hour sanity against existing settings when only one side is imported
    const effStart = patch.timeline_start_hour ?? local.settings.timeline_start_hour;
    const effEnd = patch.timeline_end_hour ?? local.settings.timeline_end_hour;
    if (effEnd <= effStart) {
      if (patch.timeline_start_hour !== undefined && patch.timeline_end_hour === undefined) {
        patch.timeline_end_hour = Math.min(24, Math.max(effStart + 1, effEnd));
      } else if (
        patch.timeline_end_hour !== undefined &&
        patch.timeline_start_hour === undefined
      ) {
        patch.timeline_start_hour = Math.max(0, Math.min(effEnd - 1, effStart));
      }
    }

    if (Object.keys(patch).length > 0) {
      settingsPatch = patch;
    }
  }

  // Timetable sessions & overlap detection
  const nonCollidingSessions: ResolvedIncomingTimetableSession[] = [];
  const timetableCollisions: TimetableCollision[] = [];
  let exactDuplicateSkippedCount = 0;
  let skippedUnselectedTimetableCount = 0;

  if (selection.includeTimetable && payload.timetable) {
    const localSessionsByDate = new Map<string, Session[]>();
    for (const s of local.sessions) {
      const list = localSessionsByDate.get(s.date);
      if (list) list.push(s);
      else localSessionsByDate.set(s.date, [s]);
    }

    const mappedSeriesIds = new Map<string, string>();
    const rawSessions = [...payload.timetable.sessions].sort(
      (a, b) => a.date.localeCompare(b.date) || a.start_time.localeCompare(b.start_time)
    );

    for (let i = 0; i < rawSessions.length; i += 1) {
      const rawSess = rawSessions[i];
      const localSubjectId = subjectIdMap.get(rawSess.subject_id);
      if (!localSubjectId) {
        skippedUnselectedTimetableCount += 1;
        continue;
      }

      const subjectMeta = resolvedSubjectMeta.get(localSubjectId) ?? {
        name: 'Subject',
        color: '#1a73e8',
      };
      const localSlotTypeId = rawSess.slot_type_id
        ? slotIdMap.get(rawSess.slot_type_id) ?? null
        : null;

      let recurrenceKey: string | null = null;
      let recurrenceRule: RecurrenceRule | null = null;
      if (
        rawSess.recurrence_id &&
        Object.prototype.hasOwnProperty.call(
          payload.timetable.seriesMeta,
          rawSess.recurrence_id
        ) &&
        payload.timetable.seriesMeta[rawSess.recurrence_id]
      ) {
        let localRecId = mappedSeriesIds.get(rawSess.recurrence_id);
        if (!localRecId) {
          localRecId = createIdFn();
          mappedSeriesIds.set(rawSess.recurrence_id, localRecId);
        }
        recurrenceKey = localRecId;
        recurrenceRule = payload.timetable.seriesMeta[rawSess.recurrence_id];
      }

      const resolved: ResolvedIncomingTimetableSession = {
        key: `${rawSess.date}:${rawSess.start_time}:${rawSess.end_time}:${localSubjectId}:${i}`,
        date: rawSess.date,
        start_time: rawSess.start_time,
        end_time: rawSess.end_time,
        localSubjectId,
        subjectName: subjectMeta.name,
        subjectColor: subjectMeta.color,
        localSlotTypeId,
        points: rawSess.points,
        recurrenceKey,
        recurrenceRule,
      };

      const daySessions = localSessionsByDate.get(rawSess.date) ?? [];
      const isExactDup = daySessions.some(
        (ex) =>
          ex.start_time === rawSess.start_time &&
          ex.end_time === rawSess.end_time &&
          ex.subject_id === localSubjectId
      );
      if (isExactDup) {
        exactDuplicateSkippedCount += 1;
        continue;
      }

      const incStart = parseTimeToMinutes(rawSess.start_time);
      const incEndRaw = parseTimeToMinutes(rawSess.end_time);
      const incEnd = incEndRaw > incStart ? incEndRaw : incStart + 30;
      const overlapping = daySessions.filter((ex) => {
        const exStart = parseTimeToMinutes(ex.start_time);
        const exEndRaw = parseTimeToMinutes(ex.end_time);
        const exEnd = exEndRaw > exStart ? exEndRaw : exStart + 30;
        return doMinuteRangesOverlap(incStart, incEnd, exStart, exEnd);
      });

      if (overlapping.length > 0) {
        timetableCollisions.push({
          id: resolved.key,
          index: timetableCollisions.length,
          incoming: resolved,
          overlapping: [...overlapping].sort((a, b) =>
            a.start_time.localeCompare(b.start_time)
          ),
        });
      } else {
        nonCollidingSessions.push(resolved);
      }
    }
  }

  return {
    overlappingSemesters,
    matchingSubjects,
    matchingStatuses,
    matchingSlots,
    semesterIdMap,
    subjectIdMap,
    statusIdMap,
    slotIdMap,
    semestersToAdd,
    semestersToUpdate,
    subjectsToAdd,
    subjectsToUpdate,
    statusesToAdd,
    statusesToUpdate,
    slotsToAdd,
    settingsPatch,
    nonCollidingSessions,
    timetableCollisions,
    exactDuplicateSkippedCount,
    skippedUnselectedTimetableCount,
  };
}

export interface AppliedShareResult {
  addedSubjects: number;
  updatedSubjects: number;
  addedStatuses: number;
  updatedStatuses: number;
  addedSlots: number;
  addedSemesters: number;
  updatedSemesters: number;
  addedSessions: number;
  replacedSessions: number;
  skippedExactDuplicates: number;
  skippedByCollisionChoice: number;
  updatedSettings: boolean;
  previousBackup: BackupPayloadV1;
}

export async function commitShareImportPlan(
  analysis: ShareImportPreviewAnalysis,
  collisionChoices: Record<string, TimetableCollisionChoice>
): Promise<AppliedShareResult> {
  const previousBackup = await exportBackupData();
  const now = Date.now();

  const incomingToCreate: ResolvedIncomingTimetableSession[] = [
    ...analysis.nonCollidingSessions,
  ];
  const deleteSessionIds = new Set<string>();
  let skippedByCollisionChoice = 0;

  for (const collision of analysis.timetableCollisions) {
    const choice = collisionChoices[collision.id] ?? 'keep_existing';
    if (choice === 'keep_existing') {
      skippedByCollisionChoice += 1;
      continue;
    }
    if (choice === 'replace') {
      for (const existingSess of collision.overlapping) {
        deleteSessionIds.add(existingSess.id);
      }
    }
    incomingToCreate.push(collision.incoming);
  }

  await db.transaction(
    'rw',
    [db.subjects, db.statuses, db.slotTypes, db.semesters, db.sessions, db.settings],
    async () => {
      if (analysis.semestersToAdd.length > 0) {
        await db.semesters.bulkAdd(analysis.semestersToAdd);
      }
      if (analysis.semestersToUpdate.length > 0) {
        await db.semesters.bulkPut(analysis.semestersToUpdate);
      }

      if (analysis.statusesToAdd.length > 0) {
        await db.statuses.bulkAdd(analysis.statusesToAdd);
      }
      if (analysis.statusesToUpdate.length > 0) {
        await db.statuses.bulkPut(analysis.statusesToUpdate);
      }

      if (analysis.subjectsToAdd.length > 0) {
        await db.subjects.bulkAdd(analysis.subjectsToAdd);
      }
      if (analysis.subjectsToUpdate.length > 0) {
        await db.subjects.bulkPut(analysis.subjectsToUpdate);
      }

      if (analysis.slotsToAdd.length > 0) {
        await db.slotTypes.bulkAdd(analysis.slotsToAdd);
      }

      if (analysis.settingsPatch) {
        const current = (await db.settings.get('default')) ?? DEFAULT_SETTINGS;
        await db.settings.put({
          ...current,
          ...analysis.settingsPatch,
          id: 'default',
        });
      }

      if (deleteSessionIds.size > 0) {
        await db.sessions.bulkDelete(Array.from(deleteSessionIds));
      }

      if (incomingToCreate.length > 0) {
        const allStatuses = await db.statuses.toArray();
        const existingPending =
          allStatuses.find(
            (st) =>
              st.category === 'EXCLUDED' && st.label.trim().toLowerCase() === 'pending'
          ) ??
          allStatuses.find(
            (st) =>
              st.category === 'EXCLUDED' &&
              st.label.trim().toLowerCase() === 'room pending'
          );
        let pendingStatusId = existingPending?.id;
        if (!pendingStatusId) {
          const createdPending: Status = {
            id: createId(),
            label: pickAutoExcludedStatusLabel('pending', allStatuses),
            category: 'EXCLUDED',
            color: '#5f6368',
            sort_order: getNextStatusSortOrder(allStatuses),
            created_at: now,
          };
          await db.statuses.add(createdPending);
          pendingStatusId = createdPending.id;
        }

        const newSessions: Session[] = incomingToCreate.map((item, idx) => ({
          id: createId(),
          date: item.date,
          start_time: item.start_time,
          end_time: item.end_time,
          slot_type_id: item.localSlotTypeId,
          subject_id: item.localSubjectId,
          status_id: pendingStatusId!,
          points: item.points,
          ...(item.recurrenceKey && item.recurrenceRule
            ? {
                recurrence_id: item.recurrenceKey,
                recurrence_rule: item.recurrenceRule,
              }
            : {}),
          created_at: now + idx,
          updated_at: now + idx,
        }));
        await db.sessions.bulkAdd(newSessions);
      }
    }
  );

  scheduleFileSync();

  return {
    addedSubjects: analysis.subjectsToAdd.length,
    updatedSubjects: analysis.subjectsToUpdate.length,
    addedStatuses: analysis.statusesToAdd.length,
    updatedStatuses: analysis.statusesToUpdate.length,
    addedSlots: analysis.slotsToAdd.length,
    addedSemesters: analysis.semestersToAdd.length,
    updatedSemesters: analysis.semestersToUpdate.length,
    addedSessions: incomingToCreate.length,
    replacedSessions: deleteSessionIds.size,
    skippedExactDuplicates: analysis.exactDuplicateSkippedCount,
    skippedByCollisionChoice,
    updatedSettings: Boolean(analysis.settingsPatch),
    previousBackup,
  };
}
