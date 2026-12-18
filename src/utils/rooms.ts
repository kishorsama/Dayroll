import type {
  RoomMemberPreference,
  RoomSuggestion,
  Session,
  SlotType,
  Status,
  Subject,
  SuggestionStack,
  TrustPattern,
  WeekdayIndex,
} from '../types';
import {
  computeDefaultPoints,
  getDefaultWeightModeForSubject,
  parseLocalDate,
  parseTimeToMinutes,
} from './time';

const SLOT_MATCH_TOLERANCE_MINUTES = 10;

export function createEmptyTrustPattern(): TrustPattern {
  return {
    enabled: false,
    anyDaySlotIds: [],
    weekdaySlots: {},
  };
}

export function normalizeTrustPattern(raw: unknown): TrustPattern {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return createEmptyTrustPattern();
  }
  const obj = raw as Record<string, unknown>;
  const enabled = Boolean(obj.enabled);

  const anyDaySlotIds: string[] = [];
  if (Array.isArray(obj.anyDaySlotIds)) {
    for (const id of obj.anyDaySlotIds) {
      if (typeof id === 'string' && id.trim() && !anyDaySlotIds.includes(id)) {
        anyDaySlotIds.push(id.trim());
      }
    }
  }

  const weekdaySlots: Partial<Record<WeekdayIndex, string[]>> = {};
  if (obj.weekdaySlots && typeof obj.weekdaySlots === 'object' && !Array.isArray(obj.weekdaySlots)) {
    const rawMap = obj.weekdaySlots as Record<string, unknown>;
    for (let day = 0; day <= 6; day += 1) {
      const val = rawMap[String(day)];
      if (!Array.isArray(val)) continue;
      const cleaned: string[] = [];
      for (const id of val) {
        if (typeof id === 'string' && id.trim() && !cleaned.includes(id)) {
          cleaned.push(id.trim());
        }
      }
      if (cleaned.length > 0) {
        weekdaySlots[day as WeekdayIndex] = cleaned;
      }
    }
  }

  return { enabled, anyDaySlotIds, weekdaySlots };
}

export function normalizeRoomCode(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

export function formatRoomCode(code: string): string {
  const clean = normalizeRoomCode(code);
  if (clean.length === 8) {
    return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  }
  return clean;
}

function getEffectiveEndMinutes(startMin: number, endMin: number): number {
  return endMin > startMin ? endMin : startMin + 30;
}

export function doMinuteRangesOverlap(
  aStart: number,
  aEnd: number,
  bStart: number,
  bEnd: number
): boolean {
  const effAEnd = getEffectiveEndMinutes(aStart, aEnd);
  const effBEnd = getEffectiveEndMinutes(bStart, bEnd);
  return aStart < effBEnd && bStart < effAEnd;
}

export function findMatchingSlotForSuggestion(
  slotTypes: readonly SlotType[],
  startTime: string,
  endTime: string
): SlotType | undefined {
  const exact = slotTypes.find(
    (slot) => slot.start_time === startTime && slot.end_time === endTime
  );
  if (exact) return exact;

  const targetStart = parseTimeToMinutes(startTime);
  const targetEnd = parseTimeToMinutes(endTime);
  if (targetEnd <= targetStart) return undefined;

  let best: SlotType | undefined;
  let bestDiff = Infinity;
  for (const slot of slotTypes) {
    const slotStart = parseTimeToMinutes(slot.start_time);
    const slotEnd = parseTimeToMinutes(slot.end_time);
    const startDiff = Math.abs(slotStart - targetStart);
    const endDiff = Math.abs(slotEnd - targetEnd);
    if (
      startDiff <= SLOT_MATCH_TOLERANCE_MINUTES &&
      endDiff <= SLOT_MATCH_TOLERANCE_MINUTES
    ) {
      const total = startDiff + endDiff;
      if (total < bestDiff) {
        best = slot;
        bestDiff = total;
      }
    }
  }
  return best;
}

export function isTrustPatternActive(
  pattern: TrustPattern | null | undefined,
  slotTypes: readonly SlotType[]
): boolean {
  return Boolean(pattern?.enabled && slotTypes.length > 0);
}

/**
 * Evaluates whether an incoming session should auto-accept for a trusted member.
 * Auto-accept requires the user to have created at least one SlotType and the incoming
 * session to match a slot (plus the weekly slot pattern when pattern filtering is enabled).
 */
export function doesSuggestionMatchTrustPattern(
  suggestion: Pick<RoomSuggestion, 'date' | 'start_time' | 'end_time'>,
  slotTypes: readonly SlotType[],
  pattern: TrustPattern | null | undefined
): boolean {
  if (slotTypes.length === 0) {
    return false;
  }

  const matchedSlot = findMatchingSlotForSuggestion(
    slotTypes,
    suggestion.start_time,
    suggestion.end_time
  );
  if (!matchedSlot) {
    return false;
  }

  if (!pattern?.enabled) {
    return true;
  }

  if (pattern.anyDaySlotIds.includes(matchedSlot.id)) {
    return true;
  }

  const weekday = parseLocalDate(suggestion.date).getDay() as WeekdayIndex;
  const daySlots = pattern.weekdaySlots[weekday];
  return Boolean(daySlots && daySlots.includes(matchedSlot.id));
}

export function hasLocalOverlapConflict(
  candidate: Pick<RoomSuggestion, 'date' | 'start_time' | 'end_time'>,
  existingSessions: readonly Session[]
): boolean {
  const cStart = parseTimeToMinutes(candidate.start_time);
  const cEnd = parseTimeToMinutes(candidate.end_time);

  return existingSessions.some((sess) => {
    if (sess.date !== candidate.date) return false;
    const sStart = parseTimeToMinutes(sess.start_time);
    const sEnd = parseTimeToMinutes(sess.end_time);
    return doMinuteRangesOverlap(cStart, cEnd, sStart, sEnd);
  });
}

export interface OverlappingLocalSessionResult {
  overlapping: Session[];
  allExactTimeMatch: boolean;
}

/**
 * Classifies local sessions on the same date that overlap an incoming suggestion,
 * distinguishing exact-time matches (automatically replaced on accept) from
 * mismatched-length or partial overlaps (where the user chooses how to resolve).
 */
export function classifyOverlappingLocalSessions(
  candidate: Pick<RoomSuggestion, 'date' | 'start_time' | 'end_time'>,
  existingSessions: readonly Session[]
): OverlappingLocalSessionResult {
  const cStart = parseTimeToMinutes(candidate.start_time);
  const cEnd = getEffectiveEndMinutes(cStart, parseTimeToMinutes(candidate.end_time));

  const overlapping: Session[] = [];
  let allExactTimeMatch = true;

  for (const sess of existingSessions) {
    if (sess.date !== candidate.date) continue;
    const sStart = parseTimeToMinutes(sess.start_time);
    const sEnd = getEffectiveEndMinutes(sStart, parseTimeToMinutes(sess.end_time));
    if (!doMinuteRangesOverlap(cStart, cEnd, sStart, sEnd)) continue;

    overlapping.push(sess);
    if (cStart !== sStart || cEnd !== sEnd) {
      allExactTimeMatch = false;
    }
  }

  return {
    overlapping,
    allExactTimeMatch: overlapping.length > 0 && allExactTimeMatch,
  };
}

export function isUntouchedAutoAcceptedSession(
  suggestion: Pick<
    RoomSuggestion,
    'kind' | 'autoAccepted' | 'date' | 'start_time' | 'end_time' | 'localSubjectId'
  >,
  localSession: Session | undefined,
  statusMap: ReadonlyMap<string, Status>
): boolean {
  if (suggestion.kind !== 'delete' || !suggestion.autoAccepted || !localSession) {
    return false;
  }
  const status = statusMap.get(localSession.status_id);
  if (status && status.category !== 'EXCLUDED') {
    return false;
  }
  if (localSession.updated_at !== localSession.created_at) {
    return false;
  }
  return (
    localSession.date === suggestion.date &&
    localSession.start_time === suggestion.start_time &&
    localSession.end_time === suggestion.end_time &&
    localSession.subject_id === suggestion.localSubjectId
  );
}

export function canAutoApplyTrustedStatusUpdate(
  suggestion: Pick<
    RoomSuggestion,
    | 'kind'
    | 'isTrusted'
    | 'localStatusId'
    | 'viewerSessionId'
    | 'date'
    | 'start_time'
    | 'end_time'
    | 'localSubjectId'
    | 'trustPattern'
  >,
  localSession: Session | undefined,
  statusMap: ReadonlyMap<string, Status>,
  slotTypes: readonly SlotType[]
): boolean {
  if (
    suggestion.kind !== 'update' ||
    !suggestion.isTrusted ||
    !suggestion.localStatusId ||
    !suggestion.viewerSessionId ||
    !localSession
  ) {
    return false;
  }
  const targetStatus = statusMap.get(suggestion.localStatusId);
  if (!targetStatus) return false;
  if (localSession.status_id === suggestion.localStatusId) return false;

  const currentStatus = statusMap.get(localSession.status_id);
  if (currentStatus && currentStatus.category !== 'EXCLUDED') {
    return false;
  }
  if (localSession.updated_at !== localSession.created_at) {
    return false;
  }
  if (
    localSession.date !== suggestion.date ||
    localSession.start_time !== suggestion.start_time ||
    localSession.end_time !== suggestion.end_time ||
    localSession.subject_id !== suggestion.localSubjectId
  ) {
    return false;
  }

  return doesSuggestionMatchTrustPattern(suggestion, slotTypes, suggestion.trustPattern);
}

export function resolvePreferredExcludedStatusId(
  statuses: readonly Status[],
  isExcludedFromSharer: boolean
): { existingId: string | null; createKind: 'pending' | 'off' } {
  const excludedStatuses = statuses.filter((st) => st.category === 'EXCLUDED');
  if (isExcludedFromSharer) {
    const offMatch = excludedStatuses.find(
      (st) => st.label.trim().toLowerCase() !== 'pending'
    );
    if (offMatch) return { existingId: offMatch.id, createKind: 'off' };
    const pendingMatch = excludedStatuses.find(
      (st) => st.label.trim().toLowerCase() === 'pending'
    );
    return { existingId: pendingMatch?.id ?? null, createKind: 'off' };
  }

  const pendingMatch = excludedStatuses.find(
    (st) => st.label.trim().toLowerCase() === 'pending'
  );
  return { existingId: pendingMatch?.id ?? null, createKind: 'pending' };
}

export function buildAcceptedSessionFields(
  suggestion: RoomSuggestion,
  targetStatusId: string,
  slotTypes: readonly SlotType[],
  localSubject?: Pick<Subject, 'name'>
): Omit<Session, 'id' | 'created_at' | 'updated_at'> {
  const matchedSlot = findMatchingSlotForSuggestion(
    slotTypes,
    suggestion.start_time,
    suggestion.end_time
  );
  const weightMode = matchedSlot
    ? matchedSlot.weighting_mode
    : getDefaultWeightModeForSubject(localSubject?.name ?? suggestion.sourceSubjectName);
  const derivedPoints = computeDefaultPoints(
    weightMode,
    suggestion.start_time,
    suggestion.end_time
  );

  const noteParts: string[] = [];
  if (suggestion.note?.trim()) {
    noteParts.push(suggestion.note.trim());
  }
  if (suggestion.isExcluded && !suggestion.localStatusId && suggestion.sourceStatusLabel) {
    const tag = `${suggestion.sourceStatusLabel} (per ${suggestion.sourceUser.displayName})`;
    if (!noteParts.includes(tag)) {
      noteParts.push(tag);
    }
  }

  return {
    date: suggestion.date,
    start_time: suggestion.start_time,
    end_time: suggestion.end_time,
    slot_type_id: matchedSlot?.id ?? null,
    subject_id: suggestion.localSubjectId,
    status_id: targetStatusId,
    points: derivedPoints > 0 ? derivedPoints : suggestion.points,
    note: noteParts.length > 0 ? noteParts.join(' · ') : undefined,
    room_source: {
      userId: suggestion.sourceUser.id,
      username: suggestion.sourceUser.username,
      displayName: suggestion.sourceUser.displayName,
      roomName: suggestion.roomName,
    },
  };
}

/**
 * Groups `new` suggestions on each day into connected overlapping clusters (`SuggestionStack`).
 * Single-item clusters render as individual suggestion pills; 2+ items render as a stack widget.
 */
export function groupDaySuggestionsIntoStacks(
  suggestions: readonly RoomSuggestion[]
): SuggestionStack[] {
  const newItems = suggestions.filter((s) => s.kind === 'new');
  if (newItems.length === 0) return [];

  const byDate = new Map<string, RoomSuggestion[]>();
  for (const item of newItems) {
    const list = byDate.get(item.date);
    if (list) list.push(item);
    else byDate.set(item.date, [item]);
  }

  const stacks: SuggestionStack[] = [];

  for (const [date, list] of byDate.entries()) {
    const sorted = [...list]
      .map((item) => {
        const startMinutes = parseTimeToMinutes(item.start_time);
        const endMinutes = getEffectiveEndMinutes(
          startMinutes,
          parseTimeToMinutes(item.end_time)
        );
        return { item, startMinutes, endMinutes };
      })
      .sort(
        (a, b) =>
          a.startMinutes - b.startMinutes ||
          b.endMinutes - a.endMinutes ||
          b.item.sourceUpdatedAt - a.item.sourceUpdatedAt
      );

    let cluster: typeof sorted = [];
    let clusterStart = 0;
    let clusterEnd = -1;

    const flush = () => {
      if (cluster.length === 0) return;
      stacks.push({
        id: `${date}:${clusterStart}-${clusterEnd}:${cluster[0].item.key}`,
        date,
        startMinutes: clusterStart,
        endMinutes: clusterEnd,
        items: cluster.map((c) => c.item),
      });
    };

    for (const entry of sorted) {
      if (cluster.length === 0 || entry.startMinutes < clusterEnd) {
        if (cluster.length === 0) {
          clusterStart = entry.startMinutes;
        }
        cluster.push(entry);
        clusterEnd = Math.max(clusterEnd, entry.endMinutes);
      } else {
        flush();
        cluster = [entry];
        clusterStart = entry.startMinutes;
        clusterEnd = entry.endMinutes;
      }
    }
    flush();
  }

  return stacks;
}

/**
 * Finds all competing `new` suggestions on the same day that overlap the accepted suggestion,
 * so accepting one uniquely discards the remaining competing suggestions in that slot.
 */
export function getCompetingDiscardSuggestions(
  accepted: RoomSuggestion,
  allSuggestions: readonly RoomSuggestion[]
): RoomSuggestion[] {
  const accStart = parseTimeToMinutes(accepted.start_time);
  const accEnd = parseTimeToMinutes(accepted.end_time);

  return allSuggestions.filter((candidate) => {
    if (candidate.key === accepted.key || candidate.kind !== 'new') return false;
    if (candidate.date !== accepted.date) return false;
    const cStart = parseTimeToMinutes(candidate.start_time);
    const cEnd = parseTimeToMinutes(candidate.end_time);
    return doMinuteRangesOverlap(accStart, accEnd, cStart, cEnd);
  });
}

/**
 * Partitions incoming `new` suggestions into those that can be safely auto-accepted
 * (from trusted members matching their pattern without local or sibling overlap conflicts)
 * and those that remain manual timeline suggestions.
 */
export function partitionIncomingSuggestionsForAutoAccept(
  suggestions: readonly RoomSuggestion[],
  existingSessions: readonly Session[],
  slotTypes: readonly SlotType[],
  localSubjectIds: ReadonlySet<string>
): { autoAccept: RoomSuggestion[]; manual: RoomSuggestion[] } {
  const eligible: RoomSuggestion[] = [];
  const manual: RoomSuggestion[] = [];

  for (const s of suggestions) {
    if (s.kind !== 'new') {
      manual.push(s);
      continue;
    }
    const validLocalSubject = localSubjectIds.has(s.localSubjectId);
    const matchesPattern = doesSuggestionMatchTrustPattern(s, slotTypes, s.trustPattern);
    const conflictsWithLocal = hasLocalOverlapConflict(s, existingSessions);

    if (s.isTrusted && validLocalSubject && matchesPattern && !conflictsWithLocal) {
      eligible.push(s);
    } else {
      manual.push(s);
    }
  }

  // If multiple trusted items in the same sync batch overlap one another on the same day,
  // hold them as manual suggestions in a stack widget so the user chooses uniquely.
  const autoAccept: RoomSuggestion[] = [];
  for (let i = 0; i < eligible.length; i += 1) {
    const item = eligible[i];
    const iStart = parseTimeToMinutes(item.start_time);
    const iEnd = parseTimeToMinutes(item.end_time);

    const overlapsSibling = eligible.some((other, j) => {
      if (i === j || other.date !== item.date) return false;
      return doMinuteRangesOverlap(
        iStart,
        iEnd,
        parseTimeToMinutes(other.start_time),
        parseTimeToMinutes(other.end_time)
      );
    });

    if (overlapsSibling) {
      manual.push(item);
    } else {
      autoAccept.push(item);
    }
  }

  return { autoAccept, manual };
}

export function countActiveTrustPatternSlots(pattern: TrustPattern): number {
  if (!pattern.enabled) return 0;
  let count = pattern.anyDaySlotIds.length;
  for (const daySlots of Object.values(pattern.weekdaySlots)) {
    if (Array.isArray(daySlots)) {
      count += daySlots.length;
    }
  }
  return count;
}

export type MemberPreferencePatch = {
  isMuted?: boolean;
  isTrusted?: boolean;
  trustPattern?: TrustPattern;
};

/**
 * Merges queued preference patches for a single member while preserving
 * Mute/Trust mutual exclusivity.
 */
export function mergeMemberPreferencePatch(
  base: MemberPreferencePatch | null,
  incoming: MemberPreferencePatch
): MemberPreferencePatch {
  const merged: MemberPreferencePatch = { ...(base ?? {}), ...incoming };
  if (incoming.isMuted === true) {
    merged.isTrusted = false;
  } else if (incoming.isTrusted === true) {
    merged.isMuted = false;
  }
  return merged;
}

/**
 * Computes the immediate optimistic RoomMemberPreference for UI updates.
 */
export function resolveOptimisticMemberPreference(
  targetUserId: string,
  current: RoomMemberPreference | null | undefined,
  patch: MemberPreferencePatch
): RoomMemberPreference {
  const base: RoomMemberPreference = current ?? {
    targetUserId,
    isMuted: false,
    isTrusted: false,
    trustPattern: createEmptyTrustPattern(),
    sessionsSinceMs: null,
  };
  const resolvedMuted =
    patch.isTrusted === true
      ? false
      : typeof patch.isMuted === 'boolean'
        ? patch.isMuted
        : base.isMuted;
  const resolvedTrusted =
    patch.isMuted === true
      ? false
      : resolvedMuted
        ? false
        : typeof patch.isTrusted === 'boolean'
          ? patch.isTrusted
          : base.isTrusted;
  return {
    targetUserId,
    isMuted: resolvedMuted,
    isTrusted: resolvedTrusted,
    trustPattern: patch.trustPattern ?? base.trustPattern,
    sessionsSinceMs: base.sessionsSinceMs ?? null,
  };
}

/**
 * Serializes preference updates per (roomId, targetUserId) and coalesces
 * intermediate clicks while a request is already in flight.
 */
export function createCoalescedPreferenceScheduler(
  send: (
    roomId: string,
    targetUserId: string,
    patch: MemberPreferencePatch
  ) => Promise<RoomMemberPreference>
) {
  const queues = new Map<
    string,
    {
      inFlight: Promise<RoomMemberPreference> | null;
      pendingPatch: MemberPreferencePatch | null;
      pendingPromise: Promise<RoomMemberPreference> | null;
      resolvePending: ((pref: RoomMemberPreference) => void) | null;
      rejectPending: ((err: unknown) => void) | null;
    }
  >();

  const enqueue = (
    roomId: string,
    targetUserId: string,
    patch: MemberPreferencePatch
  ): Promise<RoomMemberPreference> => {
    const queueKey = `${roomId}:${targetUserId}`;
    let entry = queues.get(queueKey);
    if (!entry) {
      entry = {
        inFlight: null,
        pendingPatch: null,
        pendingPromise: null,
        resolvePending: null,
        rejectPending: null,
      };
      queues.set(queueKey, entry);
    }

    const startRequest = (
      reqPatch: MemberPreferencePatch
    ): Promise<RoomMemberPreference> => {
      const promise = send(roomId, targetUserId, reqPatch).finally(() => {
        const cur = queues.get(queueKey);
        if (!cur) return;
        cur.inFlight = null;
        if (cur.pendingPatch) {
          const nextPatch = cur.pendingPatch;
          const resFn = cur.resolvePending;
          const rejFn = cur.rejectPending;
          cur.pendingPatch = null;
          cur.pendingPromise = null;
          cur.resolvePending = null;
          cur.rejectPending = null;
          const nextFlight = startRequest(nextPatch);
          nextFlight.then(
            (pref) => resFn?.(pref),
            (err) => rejFn?.(err)
          );
        } else {
          queues.delete(queueKey);
        }
      });
      entry!.inFlight = promise;
      return promise;
    };

    if (!entry.inFlight) {
      return startRequest(patch);
    }

    entry.pendingPatch = mergeMemberPreferencePatch(entry.pendingPatch, patch);
    if (!entry.pendingPromise) {
      entry.pendingPromise = new Promise<RoomMemberPreference>((resolve, reject) => {
        entry!.resolvePending = resolve;
        entry!.rejectPending = reject;
      });
    }
    return entry.pendingPromise;
  };

  return {
    enqueue,
    clear: () => queues.clear(),
  };
}

