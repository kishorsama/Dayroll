import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sanitizeSharePayload } from '../../shared/sharePayload.mjs';
import type {
  AppSettings,
  RecurrenceRule,
  Semester,
  Session,
  SlotType,
  Status,
  Subject,
} from '../types';

const mockState = vi.hoisted(() => {
  let seq = 0;
  const subjects = new Map<string, Subject>();
  const statuses = new Map<string, Status>();
  const slotTypes = new Map<string, SlotType>();
  const semesters = new Map<string, Semester>();
  const sessions = new Map<string, Session>();
  let settings: AppSettings = {
    id: 'default',
    timeline_start_hour: 7,
    timeline_end_hour: 20,
    target_percentage: 75,
    week_starts_on: 0,
    active_semester_id: null,
  };
  const scheduleFileSync = vi.fn();

  const makeTable = <T extends { id: string }>(map: Map<string, T>) => ({
    async toArray() {
      return Array.from(map.values());
    },
    async bulkAdd(items: T[]) {
      for (const item of items) map.set(item.id, item);
    },
    async bulkPut(items: T[]) {
      for (const item of items) map.set(item.id, item);
    },
    async bulkDelete(ids: string[]) {
      for (const id of ids) map.delete(id);
    },
    async add(item: T) {
      map.set(item.id, item);
      return item.id;
    },
    async get(id: string) {
      return map.get(id);
    },
  });

  const db = {
    subjects: makeTable(subjects),
    statuses: makeTable(statuses),
    slotTypes: makeTable(slotTypes),
    semesters: makeTable(semesters),
    sessions: makeTable(sessions),
    settings: {
      async get() {
        return settings;
      },
      async put(next: AppSettings) {
        settings = next;
      },
    },
    async transaction(_mode: string, _tables: unknown[], fn: () => Promise<unknown>) {
      return fn();
    },
  };

  const reset = () => {
    seq = 0;
    subjects.clear();
    statuses.clear();
    slotTypes.clear();
    semesters.clear();
    sessions.clear();
    settings = {
      id: 'default',
      timeline_start_hour: 7,
      timeline_end_hour: 20,
      target_percentage: 75,
      week_starts_on: 0,
      active_semester_id: null,
    };
    scheduleFileSync.mockClear();
  };

  const nextId = () => `gen-${++seq}`;
  const getSettings = () => settings;
  const setSettings = (next: AppSettings) => {
    settings = next;
  };

  return {
    db,
    subjects,
    statuses,
    slotTypes,
    semesters,
    sessions,
    getSettings,
    setSettings,
    scheduleFileSync,
    reset,
    nextId,
  };
});

vi.mock('../db/database', () => ({
  db: mockState.db,
  createId: mockState.nextId,
  DEFAULT_SETTINGS: {
    id: 'default',
    timeline_start_hour: 7,
    timeline_end_hour: 20,
    target_percentage: 75,
    week_starts_on: 0,
    active_semester_id: null,
  },
  exportBackupData: async () => ({
    version: 1,
    exported_at: '2026-12-18T00:00:00.000Z',
    subjects: Array.from(mockState.subjects.values()),
    statuses: Array.from(mockState.statuses.values()),
    slotTypes: Array.from(mockState.slotTypes.values()),
    sessions: Array.from(mockState.sessions.values()),
    semesters: Array.from(mockState.semesters.values()),
    settings: mockState.getSettings(),
  }),
}));

vi.mock('../db/fileSync', () => ({
  scheduleFileSync: mockState.scheduleFileSync,
}));

import {
  analyzeShareImport,
  buildSharePayloadFromLocal,
  commitShareImportPlan,
  createInitialRecipientSelection,
} from './shareMerge';

const WEEKLY_MON: RecurrenceRule = {
  frequency: 'WEEKLY',
  interval: 1,
  weekdays: [1],
  endType: 'COUNT',
  count: 3,
};

describe('sharePayload & shareMerge', () => {
  beforeEach(() => {
    mockState.reset();
  });

  it('rejects empty share payloads and broken timetable references', () => {
    expect(sanitizeSharePayload({ version: 1 })).toBeNull();
    expect(
      sanitizeSharePayload({
        version: 1,
        subjects: [{ id: 's1', name: 'DBMS', color: '#1a73e8' }],
        timetable: {
          seriesMeta: {},
          sessions: [
            {
              date: '2026-12-21',
              start_time: '09:00',
              end_time: '10:00',
              subject_id: 'missing-subj',
              points: 1,
            },
          ],
        },
      })
    ).toBeNull();

    // Unshared semester_id on a subject normalizes cleanly to null
    const clean = sanitizeSharePayload({
      version: 1,
      subjects: [
        { id: 's1', name: 'DBMS', color: '#1a73e8', semester_id: 'not-shared-sem' },
      ],
      statuses: [
        { id: 'st-p', label: 'Present', category: 'ATTENDED', color: '#1e8e3e' },
        { id: 'st-pend', label: 'Pending', category: 'EXCLUDED', color: '#5f6368' },
      ],
    });
    expect(clean?.subjects?.[0].semester_id).toBeNull();
    expect(clean?.statuses?.map((s) => s.label)).toEqual(['Present']);

    // Share containing only default Pending status is rejected as empty
    expect(
      sanitizeSharePayload({
        version: 1,
        statuses: [
          { id: 'st-pend', label: 'Pending', category: 'EXCLUDED', color: '#5f6368' },
        ],
      })
    ).toBeNull();
  });

  it('preserves moved and deleted recurring sessions without attendance marks and supports non-recurring sub-toggle', () => {
    const subjects: Subject[] = [
      {
        id: 'sub-dbms',
        name: 'DBMS',
        color: '#1a73e8',
        semester_id: 'sem-8',
        disabled_mode: 'all',
        disabled_from: null,
        created_at: 1,
      },
    ];
    const semesters: Semester[] = [
      {
        id: 'sem-8',
        name: 'Sem 8',
        start_date: '2026-12-01',
        end_date: '2027-04-30',
        created_at: 1,
      },
    ];
    const statuses: Status[] = [
      { id: 'st-p', label: 'Present', category: 'ATTENDED', color: '#1e8e3e', created_at: 1 },
      { id: 'st-pend', label: 'Pending', category: 'EXCLUDED', color: '#5f6368', created_at: 2 },
    ];
    const slotTypes: SlotType[] = [
      {
        id: 'slot-1',
        name: 'Morning',
        start_time: '09:00',
        end_time: '10:00',
        weighting_mode: 'FIXED',
        default_duration_hours: 1,
        created_at: 1,
      },
    ];
    const sessions: Session[] = [
      // Recurring series where Dec 21 was moved to Dec 22 at 14:00, and Dec 28 was deleted
      {
        id: 'sess-1',
        date: '2026-12-14',
        start_time: '09:00',
        end_time: '10:00',
        slot_type_id: 'slot-1',
        subject_id: 'sub-dbms',
        status_id: 'st-p',
        points: 1,
        note: 'Private note',
        recurrence_id: 'rec-1',
        recurrence_rule: WEEKLY_MON,
        created_at: 1,
        updated_at: 1,
      },
      {
        id: 'sess-2-moved',
        date: '2026-12-22',
        start_time: '14:00',
        end_time: '15:00',
        slot_type_id: null,
        subject_id: 'sub-dbms',
        status_id: 'st-p',
        points: 1,
        recurrence_id: 'rec-1',
        recurrence_rule: WEEKLY_MON,
        created_at: 2,
        updated_at: 2,
      },
      // Detached / one-off makeup session
      {
        id: 'sess-3-single',
        date: '2026-12-24',
        start_time: '11:00',
        end_time: '12:00',
        slot_type_id: null,
        subject_id: 'sub-dbms',
        status_id: 'st-p',
        points: 1,
        created_at: 3,
        updated_at: 3,
      },
    ];
    const settings: AppSettings = {
      id: 'default',
      timeline_start_hour: 8,
      timeline_end_hour: 18,
      target_percentage: 80,
      week_starts_on: 1,
      active_semester_id: 'sem-8',
    };

    // Without non-recurring toggle: only rec-1 occurrences (Dec 14 + moved Dec 22), zero marks/notes
    const payloadRecurringOnly = buildSharePayloadFromLocal({
      title: 'Sem 8 Timetable',
      subjects,
      statuses,
      slotTypes,
      semesters,
      sessions,
      settings,
      selectedSubjectIds: new Set(), // auto-included by series!
      selectedStatusIds: new Set(),
      selectedSlotTypeIds: new Set(['slot-1']),
      selectedSemesterIds: new Set(['sem-8']),
      selectedSettingsKeys: new Set(['target_percentage']),
      includeTimetable: true,
      selectedSeriesIds: new Set(['rec-1']),
      includeNonRecurring: false,
    });

    expect(payloadRecurringOnly?.subjects).toHaveLength(1);
    expect(payloadRecurringOnly?.timetable?.sessions).toEqual([
      {
        date: '2026-12-14',
        start_time: '09:00',
        end_time: '10:00',
        subject_id: 'sub-dbms',
        slot_type_id: 'slot-1',
        points: 1,
        recurrence_id: 'rec-1',
      },
      {
        date: '2026-12-22',
        start_time: '14:00',
        end_time: '15:00',
        subject_id: 'sub-dbms',
        slot_type_id: null,
        points: 1,
        recurrence_id: 'rec-1',
      },
    ]);
    expect(
      JSON.stringify(payloadRecurringOnly)
    ).not.toContain('Private note');
    expect(
      JSON.stringify(payloadRecurringOnly)
    ).not.toContain('st-p');

    // With non-recurring sub-toggle enabled: includes standalone Dec 24 class too
    const payloadWithSingle = buildSharePayloadFromLocal({
      subjects,
      statuses,
      slotTypes,
      semesters,
      sessions,
      settings,
      selectedSubjectIds: new Set(['sub-dbms']),
      selectedStatusIds: new Set(['st-p', 'st-pend']),
      selectedSlotTypeIds: new Set(),
      selectedSemesterIds: new Set(),
      selectedSettingsKeys: new Set(),
      includeTimetable: true,
      selectedSeriesIds: new Set(['rec-1']),
      includeNonRecurring: true,
    });
    expect(payloadWithSingle?.statuses?.map((st) => st.label)).toEqual(['Present']);
    expect(payloadWithSingle?.timetable?.sessions).toHaveLength(3);
    expect(payloadWithSingle?.timetable?.sessions[2]).toMatchObject({
      date: '2026-12-24',
      start_time: '11:00',
      end_time: '12:00',
    });
  });

  it('detects collisions and applies atomic merge with per-collision replace/keep_existing/keep_both choices', async () => {
    const localSubj: Subject = {
      id: 'local-dbms',
      name: 'DBMS',
      color: '#1a73e8',
      semester_id: null,
      disabled_mode: 'none',
      disabled_from: null,
      created_at: 1,
    };
    const localPresent: Status = {
      id: 'local-present',
      label: 'Present',
      category: 'ATTENDED',
      color: '#1e8e3e',
      sort_order: 0,
      created_at: 1,
    };
    const localExisting1: Session = {
      id: 'ex-exact-dup',
      date: '2026-12-14',
      start_time: '09:00',
      end_time: '10:00',
      slot_type_id: null,
      subject_id: 'local-dbms',
      status_id: 'local-present',
      points: 1,
      created_at: 1,
      updated_at: 1,
    };
    const localOverlap1: Session = {
      id: 'ex-overlap-1',
      date: '2026-12-21',
      start_time: '09:30',
      end_time: '10:30',
      slot_type_id: null,
      subject_id: 'local-dbms',
      status_id: 'local-present',
      points: 1,
      created_at: 2,
      updated_at: 2,
    };
    const localOverlap2: Session = {
      id: 'ex-overlap-2',
      date: '2026-12-28',
      start_time: '09:00',
      end_time: '11:00',
      slot_type_id: null,
      subject_id: 'local-dbms',
      status_id: 'local-present',
      points: 2,
      created_at: 3,
      updated_at: 3,
    };

    mockState.subjects.set(localSubj.id, localSubj);
    mockState.statuses.set(localPresent.id, localPresent);
    mockState.sessions.set(localExisting1.id, localExisting1);
    mockState.sessions.set(localOverlap1.id, localOverlap1);
    mockState.sessions.set(localOverlap2.id, localOverlap2);

    const incomingPayload = sanitizeSharePayload({
      version: 1,
      subjects: [
        { id: 'sh-dbms', name: 'DBMS', color: '#fb8c00', semester_id: null },
        { id: 'sh-ml', name: 'ML', color: '#3949ab', semester_id: null },
      ],
      statuses: [
        { id: 'sh-p', label: 'Present', category: 'ATTENDED', color: '#1e8e3e' },
      ],
      settings: { target_percentage: 85 },
      timetable: {
        seriesMeta: { 'sh-rec': WEEKLY_MON },
        sessions: [
          // Exact duplicate of localExisting1 -> skipped automatically
          {
            date: '2026-12-14',
            start_time: '09:00',
            end_time: '10:00',
            subject_id: 'sh-dbms',
            points: 1,
            recurrence_id: 'sh-rec',
          },
          // Overlaps localOverlap1
          {
            date: '2026-12-21',
            start_time: '09:00',
            end_time: '10:00',
            subject_id: 'sh-ml',
            points: 1,
            recurrence_id: 'sh-rec',
          },
          // Overlaps localOverlap2
          {
            date: '2026-12-28',
            start_time: '09:00',
            end_time: '10:00',
            subject_id: 'sh-ml',
            points: 1,
            recurrence_id: 'sh-rec',
          },
          // Clean, non-colliding
          {
            date: '2027-01-04',
            start_time: '09:00',
            end_time: '10:00',
            subject_id: 'sh-ml',
            points: 1,
            recurrence_id: 'sh-rec',
          },
        ],
      },
    })!;

    const selection = createInitialRecipientSelection(incomingPayload);
    const analysis = analyzeShareImport(
      incomingPayload,
      selection,
      {
        subjects: [localSubj],
        statuses: [localPresent],
        slotTypes: [],
        semesters: [],
        sessions: [localExisting1, localOverlap1, localOverlap2],
        settings: mockState.getSettings(),
      },
      mockState.nextId,
      1000
    );

    expect(analysis.matchingSubjects.has('sh-dbms')).toBe(true);
    expect(analysis.subjectsToAdd.map((s) => s.name)).toEqual(['ML']);
    expect(analysis.matchingStatuses.has('sh-p')).toBe(true);
    expect(analysis.statusesToAdd).toEqual([]);
    expect(analysis.exactDuplicateSkippedCount).toBe(1);
    expect(analysis.nonCollidingSessions).toHaveLength(1);
    expect(analysis.timetableCollisions).toHaveLength(2);

    const c1 = analysis.timetableCollisions[0];
    const c2 = analysis.timetableCollisions[1];
    const result = await commitShareImportPlan(analysis, {
      [c1.id]: 'replace',
      [c2.id]: 'keep_existing',
    });

    expect(result.addedSubjects).toBe(1);
    expect(result.replacedSessions).toBe(1);
    expect(result.skippedByCollisionChoice).toBe(1);
    // Added: Pending status auto-created + 2 sessions (Dec 21 replaced + Jan 4 clean)
    expect(result.addedSessions).toBe(2);
    expect(mockState.sessions.has('ex-overlap-1')).toBe(false);
    expect(mockState.sessions.has('ex-overlap-2')).toBe(true);
    expect(mockState.getSettings().target_percentage).toBe(85);
    expect(mockState.scheduleFileSync).toHaveBeenCalledTimes(1);

    // Every imported session uses the Pending (EXCLUDED) status and preserves recurrence_rule
    const addedSessions = Array.from(mockState.sessions.values()).filter(
      (s) => s.date === '2026-12-21' || s.date === '2027-01-04'
    );
    expect(addedSessions).toHaveLength(2);
    const pendingStatus = Array.from(mockState.statuses.values()).find(
      (st) => st.category === 'EXCLUDED'
    );
    expect(pendingStatus?.label).toBe('Pending');
    for (const s of addedSessions) {
      expect(s.status_id).toBe(pendingStatus?.id);
      expect(s.recurrence_rule).toEqual(WEEKLY_MON);
    }
  });

  it('ignores inherited Object.prototype keys when resolving timetable seriesMeta', () => {
    const incomingPayload = {
      version: 1 as const,
      subjects: [{ id: 'sh-dbms', name: 'DBMS', color: '#1a73e8', semester_id: null }],
      timetable: {
        seriesMeta: {},
        sessions: [
          {
            date: '2027-01-04',
            start_time: '09:00',
            end_time: '10:00',
            subject_id: 'sh-dbms',
            points: 1,
            recurrence_id: 'toString',
          },
        ],
      },
    };
    const plan = analyzeShareImport(
      incomingPayload,
      createInitialRecipientSelection(incomingPayload),
      {
        subjects: [],
        statuses: [],
        slotTypes: [],
        semesters: [],
        sessions: [],
        settings: mockState.getSettings(),
      },
      mockState.nextId,
      1000
    );

    expect(plan.nonCollidingSessions).toHaveLength(1);
    expect(plan.nonCollidingSessions[0].recurrenceKey).toBeNull();
    expect(plan.nonCollidingSessions[0].recurrenceRule).toBeNull();
  });
});

