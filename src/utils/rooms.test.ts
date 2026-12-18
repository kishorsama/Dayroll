import { describe, expect, it } from 'vitest';
import type {
  RoomMemberPreference,
  RoomSuggestion,
  Session,
  SlotType,
  Status,
  TrustPattern,
} from '../types';
import {
  buildAcceptedSessionFields,
  canAutoApplyTrustedStatusUpdate,
  classifyOverlappingLocalSessions,
  createCoalescedPreferenceScheduler,
  doesSuggestionMatchTrustPattern,
  formatRoomCode,
  getCompetingDiscardSuggestions,
  groupDaySuggestionsIntoStacks,
  hasLocalOverlapConflict,
  isUntouchedAutoAcceptedSession,
  mergeMemberPreferencePatch,
  normalizeRoomCode,
  partitionIncomingSuggestionsForAutoAccept,
  resolveOptimisticMemberPreference,
  resolvePreferredExcludedStatusId,
} from './rooms';

const SLOTS: SlotType[] = [
  {
    id: 'slot-lab',
    name: 'Morning Lab',
    start_time: '08:15',
    end_time: '10:15',
    weighting_mode: 'FIXED',
    default_duration_hours: 2,
    created_at: 1,
  },
  {
    id: 'slot-lec',
    name: 'Lecture 1',
    start_time: '10:30',
    end_time: '11:30',
    weighting_mode: 'PER_HOUR',
    default_duration_hours: 1,
    created_at: 2,
  },
];

function makeSuggestion(overrides: Partial<RoomSuggestion> = {}): RoomSuggestion {
  return {
    key: overrides.key ?? 'room-1:u2:sess-1',
    kind: 'new',
    roomId: 'room-1',
    roomName: 'Sem 6 CSE',
    sourceUser: {
      id: 'u2',
      username: 'rahul',
      displayName: 'Rahul',
    },
    sourceSessionId: 'sess-1',
    date: '2026-12-14', // Monday (getDay() === 1)
    start_time: '10:30',
    end_time: '11:30',
    points: 1,
    sourceSubjectId: 'src-dbms',
    sourceSubjectName: 'DBMS',
    localSubjectId: 'loc-dbms',
    sourceStatusLabel: 'Present',
    sourceStatusCategory: 'ATTENDED',
    isExcluded: false,
    fingerprint: '["2026-12-14","10:30","11:30","src-dbms",0]',
    isTrusted: false,
    trustPattern: null,
    sourceUpdatedAt: 100,
    ...overrides,
  };
}

describe('rooms utilities', () => {
  it('normalizes and formats invite codes cleanly', () => {
    expect(normalizeRoomCode(' abcd-efgh ')).toBe('ABCDEFGH');
    expect(formatRoomCode('abcdefgh')).toBe('ABCD-EFGH');
  });

  it('requires created slots to match and evaluates trusted member weekly slot patterns', () => {
    const pattern: TrustPattern = {
      enabled: true,
      anyDaySlotIds: ['slot-lab'],
      weekdaySlots: {
        1: ['slot-lec'], // Monday Lecture only
      },
    };

    // No user slots created -> NEVER auto-accepts (even when trusted or pattern enabled/disabled)
    expect(
      doesSuggestionMatchTrustPattern(makeSuggestion(), [], null)
    ).toBe(false);
    expect(
      doesSuggestionMatchTrustPattern(makeSuggestion(), [], pattern)
    ).toBe(false);

    // Slots exist without custom pattern -> auto-accepts only when session matches a SlotType
    expect(
      doesSuggestionMatchTrustPattern(
        makeSuggestion({ date: '2026-12-15', start_time: '10:30', end_time: '11:30' }),
        SLOTS,
        null
      )
    ).toBe(true);
    expect(
      doesSuggestionMatchTrustPattern(
        makeSuggestion({ date: '2026-12-15', start_time: '14:00', end_time: '15:00' }),
        SLOTS,
        null
      )
    ).toBe(false);

    // Monday Lecture -> matches weekdaySlots[1]
    expect(
      doesSuggestionMatchTrustPattern(
        makeSuggestion({ date: '2026-12-14', start_time: '10:30', end_time: '11:30' }),
        SLOTS,
        pattern
      )
    ).toBe(true);

    // Tuesday Lecture -> outside pattern
    expect(
      doesSuggestionMatchTrustPattern(
        makeSuggestion({ date: '2026-12-15', start_time: '10:30', end_time: '11:30' }),
        SLOTS,
        pattern
      )
    ).toBe(false);

    // Any-day Lab on Tuesday (within 5 min tolerance) -> matches anyDaySlotIds
    expect(
      doesSuggestionMatchTrustPattern(
        makeSuggestion({ date: '2026-12-15', start_time: '08:15', end_time: '10:10' }),
        SLOTS,
        pattern
      )
    ).toBe(true);

    // Custom afternoon slot not in user's slots -> outside pattern
    expect(
      doesSuggestionMatchTrustPattern(
        makeSuggestion({ date: '2026-12-14', start_time: '14:00', end_time: '15:00' }),
        SLOTS,
        pattern
      )
    ).toBe(false);
  });

  it('groups overlapping suggestions into stacks and finds competing discard siblings', () => {
    const s1 = makeSuggestion({
      key: 'r1:u2:s1',
      sourceUser: { id: 'u2', username: 'rahul', displayName: 'Rahul' },
      start_time: '10:30',
      end_time: '11:30',
    });
    const s2 = makeSuggestion({
      key: 'r1:u3:s2',
      sourceUser: { id: 'u3', username: 'priya', displayName: 'Priya' },
      start_time: '10:30',
      end_time: '12:00',
    });
    const s3 = makeSuggestion({
      key: 'r1:u2:s3',
      start_time: '13:00',
      end_time: '14:00',
    });
    const upd = makeSuggestion({
      key: 'r1:u2:s4',
      kind: 'update',
      start_time: '10:30',
      end_time: '11:30',
    });

    const stacks = groupDaySuggestionsIntoStacks([s1, s2, s3, upd]);
    expect(stacks).toHaveLength(2);
    expect(stacks[0].items.map((x) => x.key)).toEqual(['r1:u3:s2', 'r1:u2:s1']);
    expect(stacks[1].items.map((x) => x.key)).toEqual(['r1:u2:s3']);

    // Accepting s1 discards s2, but leaves non-overlapping s3 and update item untouched
    const discards = getCompetingDiscardSuggestions(s1, [s1, s2, s3, upd]);
    expect(discards.map((d) => d.key)).toEqual(['r1:u3:s2']);
  });

  it('partitions trusted auto-accepts while guarding local conflicts and competing siblings', () => {
    const localSubjects = new Set(['loc-dbms']);
    const existingSessions: Session[] = [
      {
        id: 'existing-1',
        date: '2026-12-14',
        start_time: '08:15',
        end_time: '10:15',
        subject_id: 'loc-dbms',
        status_id: 'st-p',
        points: 1,
        created_at: 1,
        updated_at: 1,
      },
    ];

    const pattern: TrustPattern = {
      enabled: true,
      anyDaySlotIds: ['slot-lab', 'slot-lec'],
      weekdaySlots: {},
    };

    const items: RoomSuggestion[] = [
      // Safe trusted auto-accept
      makeSuggestion({
        key: 'ok-auto',
        date: '2026-12-15',
        start_time: '10:30',
        end_time: '11:30',
        isTrusted: true,
        trustPattern: pattern,
      }),
      // Trusted but conflicts with existing local session -> manual
      makeSuggestion({
        key: 'local-conflict',
        date: '2026-12-14',
        start_time: '08:30',
        end_time: '09:30',
        isTrusted: true,
        trustPattern: pattern,
      }),
      // Trusted but outside slot pattern -> manual
      makeSuggestion({
        key: 'outside-pattern',
        date: '2026-12-15',
        start_time: '15:00',
        end_time: '16:00',
        isTrusted: true,
        trustPattern: pattern,
      }),
      // Two trusted items overlapping each other on Dec 16 -> both held as manual stack
      makeSuggestion({
        key: 'pair-a',
        date: '2026-12-16',
        start_time: '10:30',
        end_time: '11:30',
        isTrusted: true,
        trustPattern: pattern,
      }),
      makeSuggestion({
        key: 'pair-b',
        sourceUser: { id: 'u3', username: 'priya', displayName: 'Priya' },
        date: '2026-12-16',
        start_time: '10:30',
        end_time: '11:30',
        isTrusted: true,
        trustPattern: pattern,
      }),
    ];

    const { autoAccept, manual } = partitionIncomingSuggestionsForAutoAccept(
      items,
      existingSessions,
      SLOTS,
      localSubjects
    );

    expect(autoAccept.map((i) => i.key)).toEqual(['ok-auto']);
    expect(manual.map((i) => i.key).sort()).toEqual([
      'local-conflict',
      'outside-pattern',
      'pair-a',
      'pair-b',
    ]);
    expect(hasLocalOverlapConflict(items[1], existingSessions)).toBe(true);

    // When no slots exist, even a trusted member without a pattern does not auto-accept
    const noSlotsResult = partitionIncomingSuggestionsForAutoAccept(
      [makeSuggestion({ key: 'trusted-no-slots', isTrusted: true, trustPattern: null })],
      [],
      [],
      localSubjects
    );
    expect(noSlotsResult.autoAccept).toHaveLength(0);
    expect(noSlotsResult.manual.map((i) => i.key)).toEqual(['trusted-no-slots']);
  });

  it('resolves Pending vs Off excluded status and builds slot-weighted session fields', () => {
    const statuses: Status[] = [
      { id: 'st-p', label: 'Present', category: 'ATTENDED', color: '#0b8043', created_at: 1 },
      { id: 'st-pend', label: 'Pending', category: 'EXCLUDED', color: '#5f6368', created_at: 2 },
      { id: 'st-off', label: 'Off', category: 'EXCLUDED', color: '#5f6368', created_at: 3 },
    ];

    expect(resolvePreferredExcludedStatusId(statuses, false)).toEqual({
      existingId: 'st-pend',
      createKind: 'pending',
    });
    expect(resolvePreferredExcludedStatusId(statuses, true)).toEqual({
      existingId: 'st-off',
      createKind: 'off',
    });

    const fields = buildAcceptedSessionFields(
      makeSuggestion({
        start_time: '08:15',
        end_time: '10:15',
        isExcluded: true,
        sourceStatusLabel: 'Holiday',
      }),
      'st-off',
      SLOTS,
      { name: 'DBMS Lab' }
    );
    expect(fields.slot_type_id).toBe('slot-lab');
    expect(fields.points).toBe(1); // Fixed 1 pt from Lab slot
    expect(fields.status_id).toBe('st-off');
    expect(fields.note).toContain('Holiday (per Rahul)');
    expect(fields.room_source).toEqual({
      userId: 'u2',
      username: 'rahul',
      displayName: 'Rahul',
      roomName: 'Sem 6 CSE',
    });
  });

  it('classifies exact-time overlaps vs different-length or partial overlaps', () => {
    const baseSession: Omit<Session, 'id' | 'date' | 'start_time' | 'end_time' | 'status_id'> = {
      subject_id: 'subj-aai',
      points: 1,
      created_at: 1,
      updated_at: 1,
    };

    const existingSessions: Session[] = [
      // Same slot (10:30-11:30), even with Attended status -> exact time match
      {
        ...baseSession,
        id: 'exact-present',
        date: '2026-12-15',
        start_time: '10:30',
        end_time: '11:30',
        status_id: 'st-p',
      },
      // Bigger (2h) non-overlapping session -> ignored
      {
        ...baseSession,
        id: 'bigger-non-overlap',
        date: '2026-12-15',
        start_time: '08:15',
        end_time: '10:15',
        status_id: 'st-pend',
      },
      // Adjacent (11:30-12:30) non-overlapping -> ignored
      {
        ...baseSession,
        id: 'adjacent-later',
        date: '2026-12-15',
        start_time: '11:30',
        end_time: '12:30',
        status_id: 'st-pend',
      },
      // Different date same time -> ignored
      {
        ...baseSession,
        id: 'other-day',
        date: '2026-12-14',
        start_time: '10:30',
        end_time: '11:30',
        status_id: 'st-p',
      },
      // Bigger (2h 10:30-12:30) on Dec 16 overlapping smaller 1h suggestion
      {
        ...baseSession,
        id: 'bigger-overlapping',
        date: '2026-12-16',
        start_time: '10:30',
        end_time: '12:30',
        status_id: 'st-off',
      },
      // Partial overlap (10:00-11:00) on Dec 17
      {
        ...baseSession,
        id: 'partial-overlap',
        date: '2026-12-17',
        start_time: '10:00',
        end_time: '11:00',
        status_id: 'st-pend',
      },
    ];

    const exactResult = classifyOverlappingLocalSessions(
      { date: '2026-12-15', start_time: '10:30', end_time: '11:30' },
      existingSessions
    );
    expect(exactResult.overlapping.map((s) => s.id)).toEqual(['exact-present']);
    expect(exactResult.allExactTimeMatch).toBe(true);

    const biggerVsSmaller = classifyOverlappingLocalSessions(
      { date: '2026-12-16', start_time: '10:30', end_time: '11:30' },
      existingSessions
    );
    expect(biggerVsSmaller.overlapping.map((s) => s.id)).toEqual(['bigger-overlapping']);
    expect(biggerVsSmaller.allExactTimeMatch).toBe(false);

    const partialResult = classifyOverlappingLocalSessions(
      { date: '2026-12-17', start_time: '10:30', end_time: '11:30' },
      existingSessions
    );
    expect(partialResult.overlapping.map((s) => s.id)).toEqual(['partial-overlap']);
    expect(partialResult.allExactTimeMatch).toBe(false);

    const cleanResult = classifyOverlappingLocalSessions(
      { date: '2026-12-18', start_time: '10:30', end_time: '11:30' },
      existingSessions
    );
    expect(cleanResult.overlapping).toEqual([]);
    expect(cleanResult.allExactTimeMatch).toBe(false);
  });

  it('detects untouched auto-accepted sessions for silent cleanup vs modified or manually accepted ones', () => {
    const statusMap = new Map<string, Status>([
      ['st-p', { id: 'st-p', label: 'Present', category: 'ATTENDED', color: '#0b8043', created_at: 1 }],
      ['st-pend', { id: 'st-pend', label: 'Pending', category: 'EXCLUDED', color: '#5f6368', created_at: 2 }],
      ['st-off', { id: 'st-off', label: 'Off', category: 'EXCLUDED', color: '#5f6368', created_at: 3 }],
    ]);

    const delAutoSuggestion = makeSuggestion({
      kind: 'delete',
      autoAccepted: true,
      date: '2026-12-15',
      start_time: '10:30',
      end_time: '11:30',
      localSubjectId: 'loc-dbms',
    });

    const untouchedPending: Session = {
      id: 'sess-1',
      date: '2026-12-15',
      start_time: '10:30',
      end_time: '11:30',
      subject_id: 'loc-dbms',
      status_id: 'st-pend',
      points: 1,
      created_at: 500,
      updated_at: 500,
    };
    expect(
      isUntouchedAutoAcceptedSession(delAutoSuggestion, untouchedPending, statusMap)
    ).toBe(true);

    // Marked Present -> NOT untouched (keep & inform user)
    expect(
      isUntouchedAutoAcceptedSession(
        delAutoSuggestion,
        { ...untouchedPending, status_id: 'st-p', updated_at: 600 },
        statusMap
      )
    ).toBe(false);

    // Manually edited time/note later -> NOT untouched
    expect(
      isUntouchedAutoAcceptedSession(
        delAutoSuggestion,
        { ...untouchedPending, updated_at: 700 },
        statusMap
      )
    ).toBe(false);

    // Manually accepted (autoAccepted: false) -> NOT auto-deleted, keep & inform user
    expect(
      isUntouchedAutoAcceptedSession(
        { ...delAutoSuggestion, autoAccepted: false },
        untouchedPending,
        statusMap
      )
    ).toBe(false);
  });

  it('auto-applies trusted status updates only when local session is untouched Excluded and matches Trust pattern', () => {
    const statusMap = new Map<string, Status>([
      ['st-p', { id: 'st-p', label: 'Present', category: 'ATTENDED', color: '#0b8043', created_at: 1 }],
      ['st-a', { id: 'st-a', label: 'Absent', category: 'HELD_NOT_ATTENDED', color: '#d93025', created_at: 2 }],
      ['st-pend', { id: 'st-pend', label: 'Pending', category: 'EXCLUDED', color: '#5f6368', created_at: 3 }],
    ]);
    const pattern: TrustPattern = {
      enabled: true,
      anyDaySlotIds: ['slot-lec'],
      weekdaySlots: {},
    };
    const updateSuggestion = makeSuggestion({
      kind: 'update',
      isTrusted: true,
      trustPattern: pattern,
      viewerSessionId: 'loc-s1',
      localStatusId: 'st-p',
      date: '2026-12-15',
      start_time: '10:30',
      end_time: '11:30',
      localSubjectId: 'loc-dbms',
    });

    const untouchedLocal: Session = {
      id: 'loc-s1',
      date: '2026-12-15',
      start_time: '10:30',
      end_time: '11:30',
      subject_id: 'loc-dbms',
      status_id: 'st-pend',
      points: 1,
      created_at: 1000,
      updated_at: 1000,
    };

    expect(
      canAutoApplyTrustedStatusUpdate(updateSuggestion, untouchedLocal, statusMap, SLOTS)
    ).toBe(true);

    // If user already marked Absent (non-EXCLUDED) -> do NOT auto-overwrite!
    expect(
      canAutoApplyTrustedStatusUpdate(
        updateSuggestion,
        { ...untouchedLocal, status_id: 'st-a', updated_at: 1200 },
        statusMap,
        SLOTS
      )
    ).toBe(false);

    // If user edited time/schedule manually -> do NOT auto-overwrite!
    expect(
      canAutoApplyTrustedStatusUpdate(
        updateSuggestion,
        { ...untouchedLocal, updated_at: 1100 },
        statusMap,
        SLOTS
      )
    ).toBe(false);

    // If local status mapping isn't present -> do NOT auto-apply
    expect(
      canAutoApplyTrustedStatusUpdate(
        { ...updateSuggestion, localStatusId: null },
        untouchedLocal,
        statusMap,
        SLOTS
      )
    ).toBe(false);
  });

  it('merges optimistic member preferences cleanly while keeping Mute and Trust mutually exclusive', () => {
    const trusted = resolveOptimisticMemberPreference('u2', null, {
      isTrusted: true,
      isMuted: false,
    });
    expect(trusted).toMatchObject({
      targetUserId: 'u2',
      isTrusted: true,
      isMuted: false,
    });

    const patternUpdate: TrustPattern = {
      enabled: true,
      anyDaySlotIds: ['slot-lab'],
      weekdaySlots: { 1: ['slot-lec'] },
    };
    const withPattern = resolveOptimisticMemberPreference('u2', trusted, {
      trustPattern: patternUpdate,
    });
    expect(withPattern).toMatchObject({
      isTrusted: true,
      isMuted: false,
      trustPattern: patternUpdate,
    });

    const muted = resolveOptimisticMemberPreference('u2', withPattern, {
      isMuted: true,
    });
    expect(muted).toMatchObject({
      isMuted: true,
      isTrusted: false,
      trustPattern: patternUpdate,
    });

    expect(
      mergeMemberPreferencePatch({ isTrusted: true, isMuted: false }, { isMuted: true })
    ).toEqual({
      isTrusted: false,
      isMuted: true,
    });
  });

  it('coalesces rapid in-flight preference updates per member in order', async () => {
    const sent: Array<{
      roomId: string;
      targetUserId: string;
      patch: { isMuted?: boolean; isTrusted?: boolean; trustPattern?: TrustPattern };
    }> = [];
    const resolvers: Array<(pref: RoomMemberPreference) => void> = [];

    const scheduler = createCoalescedPreferenceScheduler((roomId, targetUserId, patch) => {
      sent.push({ roomId, targetUserId, patch });
      return new Promise<RoomMemberPreference>((resolve) => {
        resolvers.push(resolve);
      });
    });

    const p1 = scheduler.enqueue('r1', 'u2', { isTrusted: true, isMuted: false });
    const p2 = scheduler.enqueue('r1', 'u2', {
      trustPattern: { enabled: true, anyDaySlotIds: ['slot-lab'], weekdaySlots: {} },
    });
    const p3 = scheduler.enqueue('r1', 'u2', {
      trustPattern: {
        enabled: true,
        anyDaySlotIds: ['slot-lab', 'slot-lec'],
        weekdaySlots: {},
      },
    });

    // Only the first request is in flight while p2 and p3 coalesce
    expect(sent).toHaveLength(1);
    expect(sent[0].patch).toEqual({ isTrusted: true, isMuted: false });

    resolvers[0]({
      targetUserId: 'u2',
      isMuted: false,
      isTrusted: true,
      trustPattern: { enabled: false, anyDaySlotIds: [], weekdaySlots: {} },
      sessionsSinceMs: 12345,
    });
    await p1;

    // Microtask flush triggers single coalesced follow-up request with latest pattern
    await Promise.resolve();
    expect(sent).toHaveLength(2);
    expect(sent[1].patch).toEqual({
      trustPattern: {
        enabled: true,
        anyDaySlotIds: ['slot-lab', 'slot-lec'],
        weekdaySlots: {},
      },
    });

    const finalPref: RoomMemberPreference = {
      targetUserId: 'u2',
      isMuted: false,
      isTrusted: true,
      trustPattern: sent[1].patch.trustPattern!,
      sessionsSinceMs: 12345,
    };
    resolvers[1](finalPref);

    expect(await p2).toEqual(finalPref);
    expect(await p3).toEqual(finalPref);
  });
});
