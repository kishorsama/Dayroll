import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../db/database';
import type { FileSyncState } from '../db/fileSync';
import type {
  RoomDetail,
  RoomMemberPreference,
  RoomMemberStatus,
  RoomSuggestion,
  RoomSummary,
  Session,
  SlotType,
  Subject,
} from '../types';
import {
  buildAcceptedSessionFields,
  canAutoApplyTrustedStatusUpdate,
  classifyOverlappingLocalSessions,
  createCoalescedPreferenceScheduler,
  getCompetingDiscardSuggestions,
  groupDaySuggestionsIntoStacks,
  isUntouchedAutoAcceptedSession,
  partitionIncomingSuggestionsForAutoAccept,
  type MemberPreferencePatch,
  type OverlappingLocalSessionResult,
} from '../utils/rooms';
import {
  applyRoomSessionUpdate,
  createSessionsFromRoomSuggestions,
  deleteSession,
  deleteSessions,
  restoreSession,
  restoreSessions,
} from './useAttendanceData';

const FEED_POLL_INTERVAL_MS = 30_000;

interface RoomsListResponse {
  rooms?: RoomSummary[];
  pendingRooms?: RoomSummary[];
  unconfiguredCount?: number;
  pendingApprovalCount?: number;
  error?: string;
}

interface RoomsFeedResponse {
  suggestions?: RoomSuggestion[];
  unconfiguredRooms?: Array<{ id: string; name: string }>;
  pendingApprovalCount?: number;
  error?: string;
}

interface ResolveOperationPayload {
  action:
    | 'accept'
    | 'auto_accept'
    | 'reject'
    | 'discard'
    | 'apply_update'
    | 'dismiss_update'
    | 'undo_pending';
  roomId: string;
  sourceUserId: string;
  sourceSessionId: string;
  viewerSessionId?: string | null;
  fingerprint: string;
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    cache: 'no-store',
    credentials: 'same-origin',
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  const json = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok) {
    throw new Error(json?.error || `Request failed (HTTP ${res.status})`);
  }
  return (json ?? {}) as T;
}

export type AcceptOverlapMode = 'replace' | 'keep_both';
export type { MemberPreferencePatch };

export interface UseRoomsOptions {
  fileSync: FileSyncState;
  subjects: Subject[];
  slotTypes: SlotType[];
  disabled?: boolean;
  onAutoAccepted?: (count: number, sourceNames: string[]) => void;
  onAutoUpdatedStatuses?: (count: number, sourceNames: string[]) => void;
  onMemberDeletedSessions?: (items: RoomSuggestion[]) => void;
}

export function useRooms({
  fileSync,
  subjects,
  slotTypes,
  disabled = false,
  onAutoAccepted,
  onAutoUpdatedStatuses,
  onMemberDeletedSessions,
}: UseRoomsOptions) {
  const isCloudReady =
    !disabled &&
    fileSync.storage === 'cloud' &&
    Boolean(fileSync.user?.id) &&
    fileSync.status !== 'locked' &&
    fileSync.status !== 'checking' &&
    fileSync.status !== 'conflict';

  const currentUserId = fileSync.user?.id ?? null;

  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [pendingRooms, setPendingRooms] = useState<RoomSummary[]>([]);
  const [unconfiguredRooms, setUnconfiguredRooms] = useState<
    Array<{ id: string; name: string }>
  >([]);
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);
  const [suggestions, setSuggestions] = useState<RoomSuggestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reconcileQueueRef = useRef<Promise<void>>(Promise.resolve());
  const subjectsRef = useRef(subjects);
  subjectsRef.current = subjects;
  const slotTypesRef = useRef(slotTypes);
  slotTypesRef.current = slotTypes;
  const onAutoAcceptedRef = useRef(onAutoAccepted);
  onAutoAcceptedRef.current = onAutoAccepted;
  const onAutoUpdatedStatusesRef = useRef(onAutoUpdatedStatuses);
  onAutoUpdatedStatusesRef.current = onAutoUpdatedStatuses;
  const onMemberDeletedSessionsRef = useRef(onMemberDeletedSessions);
  onMemberDeletedSessionsRef.current = onMemberDeletedSessions;
  const notifiedDeleteKeysRef = useRef<Set<string>>(new Set());
  const activeUserRef = useRef<string | null>(currentUserId);
  activeUserRef.current = currentUserId;
  const roomDetailCacheRef = useRef<Map<string, RoomDetail>>(new Map());
  const bgRefreshTimerRef = useRef<number | null>(null);
  const sendPreferenceRequestRef = useRef<
    (
      roomId: string,
      targetUserId: string,
      patch: MemberPreferencePatch
    ) => Promise<RoomMemberPreference>
  >(async () => {
    throw new Error('Preference sender not initialized');
  });
  const prefSchedulerRef = useRef(
    createCoalescedPreferenceScheduler((roomId, targetUserId, patch) =>
      sendPreferenceRequestRef.current(roomId, targetUserId, patch)
    )
  );

  useEffect(() => {
    notifiedDeleteKeysRef.current.clear();
    roomDetailCacheRef.current.clear();
    prefSchedulerRef.current.clear();
  }, [currentUserId]);

  useEffect(() => {
    if (!isCloudReady) {
      notifiedDeleteKeysRef.current.clear();
      roomDetailCacheRef.current.clear();
      prefSchedulerRef.current.clear();
      if (bgRefreshTimerRef.current !== null) {
        window.clearTimeout(bgRefreshTimerRef.current);
        bgRefreshTimerRef.current = null;
      }
      setRooms([]);
      setPendingRooms([]);
      setUnconfiguredRooms([]);
      setPendingApprovalCount(0);
      setSuggestions([]);
      setError(null);
    }
  }, [isCloudReady, currentUserId]);

  useEffect(() => {
    return () => {
      if (bgRefreshTimerRef.current !== null) {
        window.clearTimeout(bgRefreshTimerRef.current);
        bgRefreshTimerRef.current = null;
      }
    };
  }, []);

  const postResolveOperations = useCallback(
    async (operations: ResolveOperationPayload[]) => {
      if (operations.length === 0) return;
      await apiJson('/api/rooms/suggestions/resolve', {
        method: 'POST',
        body: JSON.stringify({ operations }),
      });
    },
    []
  );

  const refreshRooms = useCallback(async () => {
    if (!isCloudReady || !currentUserId) return;

    const runSync = async () => {
      const requestUserId = currentUserId;
      setLoading(true);
      setError(null);
      try {
        const [listData, feedData] = await Promise.all([
          apiJson<RoomsListResponse>('/api/rooms'),
          apiJson<RoomsFeedResponse>('/api/rooms/feed'),
        ]);
        if (activeUserRef.current !== requestUserId) return;

        setRooms(Array.isArray(listData.rooms) ? listData.rooms : []);
        setPendingRooms(
          Array.isArray(listData.pendingRooms) ? listData.pendingRooms : []
        );
        setUnconfiguredRooms(
          Array.isArray(feedData.unconfiguredRooms) ? feedData.unconfiguredRooms : []
        );
        setPendingApprovalCount(
          Number(feedData.pendingApprovalCount ?? listData.pendingApprovalCount ?? 0)
        );

        const rawSuggestions = Array.isArray(feedData.suggestions)
          ? feedData.suggestions
          : [];
        const [latestSessions, latestStatuses, latestSlotTypes, latestSubjects] =
          await Promise.all([
            db.sessions.toArray(),
            db.statuses.toArray(),
            db.slotTypes.toArray(),
            db.subjects.toArray(),
          ]);
        if (activeUserRef.current !== requestUserId) return;

        const sessionMap = new Map(latestSessions.map((s) => [s.id, s]));
        const statusMap = new Map(latestStatuses.map((st) => [st.id, st]));

        const activeRawSuggestions: RoomSuggestion[] = [];
        const autoDeletedSessions: Session[] = [];
        const cleanupOps: ResolveOperationPayload[] = [];
        const keptDeleteNotices: RoomSuggestion[] = [];

        for (const item of rawSuggestions) {
          if (item.kind !== 'delete') {
            activeRawSuggestions.push(item);
            continue;
          }
          const localSess = item.viewerSessionId
            ? sessionMap.get(item.viewerSessionId)
            : undefined;

          if (!localSess) {
            cleanupOps.push({
              action: item.autoAccepted ? 'undo_pending' : 'dismiss_update',
              roomId: item.roomId,
              sourceUserId: item.sourceUser.id,
              sourceSessionId: item.sourceSessionId,
              viewerSessionId: item.viewerSessionId ?? null,
              fingerprint: item.fingerprint,
            });
            continue;
          }

          if (isUntouchedAutoAcceptedSession(item, localSess, statusMap)) {
            autoDeletedSessions.push(localSess);
            cleanupOps.push({
              action: 'undo_pending',
              roomId: item.roomId,
              sourceUserId: item.sourceUser.id,
              sourceSessionId: item.sourceSessionId,
              fingerprint: item.fingerprint,
            });
            continue;
          }

          activeRawSuggestions.push(item);
          keptDeleteNotices.push(item);
        }

        if (autoDeletedSessions.length > 0) {
          await deleteSessions(autoDeletedSessions.map((s) => s.id));
        }
        if (cleanupOps.length > 0) {
          try {
            await postResolveOperations(cleanupOps);
          } catch (cleanupErr) {
            if (autoDeletedSessions.length > 0) {
              await restoreSessions(autoDeletedSessions);
            }
            throw cleanupErr;
          }
        }

        const deletedIdSet = new Set(autoDeletedSessions.map((s) => s.id));
        const remainingSessions =
          deletedIdSet.size > 0
            ? latestSessions.filter((s) => !deletedIdSet.has(s.id))
            : latestSessions;

        const localSubjectMap = new Map(latestSubjects.map((s) => [s.id, s]));
        const localSubjectIds = new Set(localSubjectMap.keys());
        const remainingSessionMap = new Map(remainingSessions.map((s) => [s.id, s]));

        // Auto-apply status updates from Trusted members when the viewer's session is still untouched Pending/Off
        const autoStatusUpdates: RoomSuggestion[] = [];
        const remainingActiveSuggestions: RoomSuggestion[] = [];
        for (const item of activeRawSuggestions) {
          const localSess = item.viewerSessionId
            ? remainingSessionMap.get(item.viewerSessionId)
            : undefined;
          if (
            canAutoApplyTrustedStatusUpdate(
              item,
              localSess,
              statusMap,
              latestSlotTypes
            )
          ) {
            autoStatusUpdates.push(item);
          } else {
            remainingActiveSuggestions.push(item);
          }
        }

        if (autoStatusUpdates.length > 0) {
          const prevSnapshots: Session[] = [];
          const appliedOps: ResolveOperationPayload[] = [];
          for (const item of autoStatusUpdates) {
            const localSubject = localSubjectMap.get(item.localSubjectId);
            const dummyFields = buildAcceptedSessionFields(
              item,
              '',
              latestSlotTypes,
              localSubject
            );
            const { previous, updated } = await applyRoomSessionUpdate(
              item.viewerSessionId,
              {
                date: dummyFields.date,
                start_time: dummyFields.start_time,
                end_time: dummyFields.end_time,
                slot_type_id: dummyFields.slot_type_id,
                subject_id: dummyFields.subject_id,
                points: dummyFields.points,
                note: dummyFields.note,
                room_source: dummyFields.room_source,
                targetStatusId: item.localStatusId ?? null,
                isExcluded: item.isExcluded,
              }
            );
            if (previous) prevSnapshots.push(previous);
            appliedOps.push({
              action: 'apply_update',
              roomId: item.roomId,
              sourceUserId: item.sourceUser.id,
              sourceSessionId: item.sourceSessionId,
              viewerSessionId: updated.id,
              fingerprint: item.fingerprint,
            });
          }
          try {
            await postResolveOperations(appliedOps);
            const names = Array.from(
              new Set(autoStatusUpdates.map((item) => item.sourceUser.displayName))
            );
            onAutoUpdatedStatusesRef.current?.(autoStatusUpdates.length, names);
          } catch (updErr) {
            if (prevSnapshots.length > 0) {
              await restoreSessions(prevSnapshots);
            }
            throw updErr;
          }
        }

        const { autoAccept, manual } = partitionIncomingSuggestionsForAutoAccept(
          remainingActiveSuggestions,
          remainingSessions,
          latestSlotTypes,
          localSubjectIds
        );

        if (autoAccept.length > 0) {
          const { created: createdSessions } = await createSessionsFromRoomSuggestions(
            autoAccept.map((item) => ({
              isExcluded: item.isExcluded,
              targetStatusId: item.localStatusId ?? null,
              buildFields: (statusId) =>
                buildAcceptedSessionFields(
                  item,
                  statusId,
                  latestSlotTypes,
                  localSubjectMap.get(item.localSubjectId)
                ),
            }))
          );

          try {
            await postResolveOperations(
              autoAccept.map((item, idx) => ({
                action: 'auto_accept',
                roomId: item.roomId,
                sourceUserId: item.sourceUser.id,
                sourceSessionId: item.sourceSessionId,
                viewerSessionId: createdSessions[idx]?.id ?? null,
                fingerprint: item.fingerprint,
              }))
            );
            const names = Array.from(
              new Set(autoAccept.map((item) => item.sourceUser.displayName))
            );
            onAutoAcceptedRef.current?.(autoAccept.length, names);
          } catch (resolveErr) {
            await deleteSessions(createdSessions.map((s) => s.id));
            throw resolveErr;
          }
        }

        if (activeUserRef.current === requestUserId) {
          const keptDeleteKeySet = new Set(keptDeleteNotices.map((d) => d.key));
          for (const existingKey of Array.from(notifiedDeleteKeysRef.current)) {
            if (!keptDeleteKeySet.has(existingKey)) {
              notifiedDeleteKeysRef.current.delete(existingKey);
            }
          }
          const newlyObservedDeletes = keptDeleteNotices.filter(
            (d) => !notifiedDeleteKeysRef.current.has(d.key)
          );
          for (const d of newlyObservedDeletes) {
            notifiedDeleteKeysRef.current.add(d.key);
          }
          if (newlyObservedDeletes.length > 0) {
            onMemberDeletedSessionsRef.current?.(newlyObservedDeletes);
          }
          setSuggestions(manual);
        }
      } catch (err) {
        if (activeUserRef.current === requestUserId) {
          setError(
            err instanceof Error ? err.message : 'Failed to sync rooms & suggestions.'
          );
        }
      } finally {
        if (activeUserRef.current === requestUserId) {
          setLoading(false);
        }
      }
    };

    const next = reconcileQueueRef.current.catch(() => {}).then(runSync);
    reconcileQueueRef.current = next;
    await next;
  }, [currentUserId, isCloudReady, postResolveOperations]);

  const slotTypesSignature = useMemo(
    () =>
      slotTypes
        .map((s) => `${s.id}:${s.start_time}-${s.end_time}`)
        .join('|'),
    [slotTypes]
  );

  useEffect(() => {
    if (!isCloudReady) return;
    void refreshRooms();

    const onVisibilityOrFocus = () => {
      if (
        typeof document === 'undefined' ||
        document.visibilityState === 'visible'
      ) {
        void refreshRooms();
      }
    };
    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshRooms();
      }
    }, FEED_POLL_INTERVAL_MS);

    return () => {
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.clearInterval(interval);
    };
  }, [isCloudReady, refreshRooms, slotTypesSignature]);

  const scheduleBackgroundRefresh = useCallback(
    (delayMs = 200) => {
      if (bgRefreshTimerRef.current !== null) {
        window.clearTimeout(bgRefreshTimerRef.current);
      }
      bgRefreshTimerRef.current = window.setTimeout(() => {
        bgRefreshTimerRef.current = null;
        void refreshRooms();
      }, delayMs);
    },
    [refreshRooms]
  );

  const patchCachedRoomDetail = useCallback(
    (roomId: string, updater: (prev: RoomDetail) => RoomDetail) => {
      const cached = roomDetailCacheRef.current.get(roomId);
      if (!cached) return;
      roomDetailCacheRef.current.set(roomId, updater(cached));
    },
    []
  );

  const getCachedRoomDetail = useCallback(
    (roomId: string): RoomDetail | null => {
      return roomDetailCacheRef.current.get(roomId) ?? null;
    },
    []
  );

  const createRoom = useCallback(
    async (
      name: string,
      description?: string,
      options?: { icon?: string | null; iconColor?: string | null }
    ): Promise<RoomSummary> => {
      const res = await apiJson<{ room: RoomSummary }>('/api/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name,
          description,
          icon: options?.icon ?? null,
          iconColor: options?.iconColor ?? null,
        }),
      });
      setRooms((prev) => [res.room, ...prev.filter((r) => r.id !== res.room.id)]);
      scheduleBackgroundRefresh(50);
      return res.room;
    },
    [scheduleBackgroundRefresh]
  );

  const updateRoomAppearance = useCallback(
    async (
      roomId: string,
      appearance: { icon: string | null; iconColor: string | null }
    ): Promise<{ icon: string | null; iconColor: string | null }> => {
      const res = await apiJson<{
        icon: string | null;
        iconColor: string | null;
      }>(`/api/rooms/${encodeURIComponent(roomId)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          icon: appearance.icon,
          iconColor: appearance.iconColor,
        }),
      });
      const nextIcon = res.icon ?? null;
      const nextIconColor = res.iconColor ?? null;
      setRooms((prev) =>
        prev.map((r) =>
          r.id === roomId ? { ...r, icon: nextIcon, iconColor: nextIconColor } : r
        )
      );
      patchCachedRoomDetail(roomId, (prev) => ({
        ...prev,
        room: { ...prev.room, icon: nextIcon, iconColor: nextIconColor },
      }));
      scheduleBackgroundRefresh(50);
      return { icon: nextIcon, iconColor: nextIconColor };
    },
    [patchCachedRoomDetail, scheduleBackgroundRefresh]
  );

  const joinRoom = useCallback(
    async (code: string): Promise<{ roomId: string; roomName: string; message?: string }> => {
      const res = await apiJson<{
        roomId: string;
        roomName: string;
        message?: string;
      }>('/api/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ code }),
      });
      await refreshRooms();
      return res;
    },
    [refreshRooms]
  );

  const fetchRoomDetail = useCallback(async (roomId: string): Promise<RoomDetail> => {
    const requestUserId = activeUserRef.current;
    const detail = await apiJson<RoomDetail>(`/api/rooms/${encodeURIComponent(roomId)}`);
    if (activeUserRef.current === requestUserId) {
      roomDetailCacheRef.current.set(roomId, detail);
    }
    return detail;
  }, []);

  const reviewJoinRequest = useCallback(
    async (
      roomId: string,
      targetUserId: string,
      action: 'accept' | 'reject' | 'dismiss'
    ) => {
      const res = await apiJson<{
        ok: boolean;
        action: 'accept' | 'reject' | 'dismiss';
        previousStatus?: RoomMemberStatus;
      }>(
        `/api/rooms/${encodeURIComponent(roomId)}/requests/${encodeURIComponent(targetUserId)}`,
        {
          method: 'POST',
          body: JSON.stringify({ action }),
        }
      );
      const isDismiss = action === 'dismiss';
      const wasPending = !isDismiss && res.previousStatus !== 'rejected';
      if (wasPending) {
        setRooms((prev) =>
          prev.map((r) =>
            r.id === roomId
              ? {
                  ...r,
                  pendingRequestCount: Math.max(0, r.pendingRequestCount - 1),
                  memberCount:
                    action === 'accept' ? r.memberCount + 1 : r.memberCount,
                }
              : r
          )
        );
        setPendingApprovalCount((c) => Math.max(0, c - 1));
      }
      patchCachedRoomDetail(roomId, (prev) => {
        const matchedPending = prev.joinRequests.find(
          (req) => req.user.id === targetUserId
        );
        const existingRejected = prev.rejectedRequests ?? [];
        const nextRejected =
          action === 'reject'
            ? matchedPending &&
              !existingRejected.some((req) => req.user.id === targetUserId)
              ? [
                  {
                    ...matchedPending,
                    user: { ...matchedPending.user, avatarUrl: null },
                  },
                  ...existingRejected,
                ]
              : existingRejected
            : existingRejected.filter((req) => req.user.id !== targetUserId);
        return {
          ...prev,
          room: {
            ...prev.room,
            pendingRequestCount: wasPending
              ? Math.max(0, prev.room.pendingRequestCount - 1)
              : prev.room.pendingRequestCount,
            memberCount:
              wasPending && action === 'accept'
                ? prev.room.memberCount + 1
                : prev.room.memberCount,
          },
          joinRequests: wasPending
            ? prev.joinRequests.filter((req) => req.user.id !== targetUserId)
            : prev.joinRequests,
          rejectedRequests: nextRejected,
        };
      });
      scheduleBackgroundRefresh(50);
    },
    [patchCachedRoomDetail, scheduleBackgroundRefresh]
  );

  const regenerateRoomCode = useCallback(
    async (roomId: string): Promise<string> => {
      const res = await apiJson<{ code: string }>(
        `/api/rooms/${encodeURIComponent(roomId)}/code`,
        { method: 'POST', body: JSON.stringify({}) }
      );
      setRooms((prev) =>
        prev.map((r) => (r.id === roomId ? { ...r, code: res.code } : r))
      );
      patchCachedRoomDetail(roomId, (prev) => ({
        ...prev,
        room: { ...prev.room, code: res.code },
      }));
      scheduleBackgroundRefresh(50);
      return res.code;
    },
    [patchCachedRoomDetail, scheduleBackgroundRefresh]
  );

  const removeOrLeaveRoom = useCallback(
    async (roomId: string, targetUserId: string) => {
      const res = await apiJson<{ ok: boolean; removedStatus?: RoomMemberStatus }>(
        `/api/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(targetUserId)}`,
        { method: 'DELETE' }
      );
      if (targetUserId === activeUserRef.current) {
        roomDetailCacheRef.current.delete(roomId);
        setRooms((prev) => prev.filter((r) => r.id !== roomId));
        setUnconfiguredRooms((prev) => prev.filter((r) => r.id !== roomId));
        setSuggestions((prev) => prev.filter((s) => s.roomId !== roomId));
      } else if (res.removedStatus === 'rejected') {
        patchCachedRoomDetail(roomId, (prev) => ({
          ...prev,
          rejectedRequests: (prev.rejectedRequests ?? []).filter(
            (req) => req.user.id !== targetUserId
          ),
        }));
      } else if (res.removedStatus === 'pending') {
        setRooms((prev) =>
          prev.map((r) =>
            r.id === roomId
              ? { ...r, pendingRequestCount: Math.max(0, r.pendingRequestCount - 1) }
              : r
          )
        );
        setPendingApprovalCount((c) => Math.max(0, c - 1));
        patchCachedRoomDetail(roomId, (prev) => ({
          ...prev,
          room: {
            ...prev.room,
            pendingRequestCount: Math.max(0, prev.room.pendingRequestCount - 1),
          },
          joinRequests: prev.joinRequests.filter((req) => req.user.id !== targetUserId),
        }));
      } else {
        setRooms((prev) =>
          prev.map((r) =>
            r.id === roomId
              ? { ...r, memberCount: Math.max(1, r.memberCount - 1) }
              : r
          )
        );
        setSuggestions((prev) =>
          prev.filter(
            (s) => !(s.roomId === roomId && s.sourceUser.id === targetUserId)
          )
        );
        patchCachedRoomDetail(roomId, (prev) => {
          const nextInheritances = prev.inheritances.filter(
            (i) => i.sourceUserId !== targetUserId
          );
          const nextStatusInheritances = (prev.statusInheritances ?? []).filter(
            (i) => i.sourceUserId !== targetUserId
          );
          return {
            ...prev,
            room: {
              ...prev.room,
              memberCount: Math.max(1, prev.room.memberCount - 1),
              inheritedCount: nextInheritances.length,
            },
            members: prev.members.filter((m) => m.user.id !== targetUserId),
            inheritances: nextInheritances,
            statusInheritances: nextStatusInheritances,
          };
        });
      }
      scheduleBackgroundRefresh(50);
    },
    [patchCachedRoomDetail, scheduleBackgroundRefresh]
  );

  const deleteRoom = useCallback(
    async (roomId: string) => {
      await apiJson(`/api/rooms/${encodeURIComponent(roomId)}`, {
        method: 'DELETE',
      });
      roomDetailCacheRef.current.delete(roomId);
      setRooms((prev) => prev.filter((r) => r.id !== roomId));
      setUnconfiguredRooms((prev) => prev.filter((r) => r.id !== roomId));
      setSuggestions((prev) => prev.filter((s) => s.roomId !== roomId));
      scheduleBackgroundRefresh(50);
    },
    [scheduleBackgroundRefresh]
  );

  const saveRoomInheritances = useCallback(
    async (
      roomId: string,
      items: Array<{
        sourceUserId: string;
        sourceSubjectId: string;
        sourceSubjectName: string;
        localSubjectId: string;
      }>,
      completeOnboarding = true,
      statusItems?: Array<{
        sourceUserId: string;
        sourceStatusId: string;
        sourceStatusLabel: string;
        localStatusId: string;
      }>
    ) => {
      await apiJson(`/api/rooms/${encodeURIComponent(roomId)}/inheritances`, {
        method: 'PUT',
        body: JSON.stringify({
          items,
          completeOnboarding,
          ...(statusItems !== undefined ? { statusItems } : {}),
        }),
      });
      setRooms((prev) =>
        prev.map((r) =>
          r.id === roomId
            ? {
                ...r,
                onboardingCompleted: completeOnboarding
                  ? true
                  : r.onboardingCompleted,
                inheritedCount: items.length,
              }
            : r
        )
      );
      if (completeOnboarding) {
        setUnconfiguredRooms((prev) => prev.filter((r) => r.id !== roomId));
      }
      patchCachedRoomDetail(roomId, (prev) => ({
        ...prev,
        room: {
          ...prev.room,
          onboardingCompleted: completeOnboarding
            ? true
            : prev.room.onboardingCompleted,
          inheritedCount: items.length,
        },
      }));
      scheduleBackgroundRefresh(50);
    },
    [patchCachedRoomDetail, scheduleBackgroundRefresh]
  );

  const sendPreferenceRequest = useCallback(
    async (
      roomId: string,
      targetUserId: string,
      patch: MemberPreferencePatch
    ): Promise<RoomMemberPreference> => {
      const res = await apiJson<{ ok: boolean; preference: RoomMemberPreference }>(
        `/api/rooms/${encodeURIComponent(roomId)}/members/${encodeURIComponent(targetUserId)}/preferences`,
        {
          method: 'PUT',
          body: JSON.stringify(patch),
        }
      );
      const updatedPref = res.preference;
      patchCachedRoomDetail(roomId, (prev) => ({
        ...prev,
        members: prev.members.map((m) =>
          m.user.id === targetUserId ? { ...m, preference: updatedPref } : m
        ),
      }));
      scheduleBackgroundRefresh(250);
      return updatedPref;
    },
    [patchCachedRoomDetail, scheduleBackgroundRefresh]
  );

  sendPreferenceRequestRef.current = sendPreferenceRequest;

  const updateMemberPreference = useCallback(
    (
      roomId: string,
      targetUserId: string,
      patch: MemberPreferencePatch
    ): Promise<RoomMemberPreference> => {
      return prefSchedulerRef.current.enqueue(roomId, targetUserId, patch);
    },
    []
  );

  const inspectAcceptConflicts = useCallback(
    async (chosen: RoomSuggestion): Promise<OverlappingLocalSessionResult> => {
      const latestSessions = await db.sessions.toArray();
      return classifyOverlappingLocalSessions(chosen, latestSessions);
    },
    []
  );

  const acceptSuggestion = useCallback(
    async (
      chosen: RoomSuggestion,
      overlapMode: AcceptOverlapMode = 'replace'
    ): Promise<{
      createdSession: Session;
      discardedCount: number;
      replacedCount: number;
      undo: () => Promise<void>;
    }> => {
      const latestSlotTypes = slotTypesRef.current;
      const localSubject = subjectsRef.current.find(
        (s) => s.id === chosen.localSubjectId
      );
      const latestSessions = await db.sessions.toArray();
      const replaceIds =
        overlapMode === 'keep_both'
          ? []
          : classifyOverlappingLocalSessions(chosen, latestSessions).overlapping.map(
              (s) => s.id
            );

      const { created: createdArr, replacedSessions } =
        await createSessionsFromRoomSuggestions(
          [
            {
              isExcluded: chosen.isExcluded,
              targetStatusId: chosen.localStatusId ?? null,
              buildFields: (statusId) =>
                buildAcceptedSessionFields(chosen, statusId, latestSlotTypes, localSubject),
            },
          ],
          replaceIds
        );
      const created = createdArr[0];

      const discardedSiblings = getCompetingDiscardSuggestions(chosen, suggestions);
      const replacedIdSet = new Set(replacedSessions.map((s) => s.id));
      const staleUpdateSuggestions =
        replacedIdSet.size > 0
          ? suggestions.filter(
              (item) =>
                item.kind !== 'new' &&
                item.viewerSessionId &&
                replacedIdSet.has(item.viewerSessionId)
            )
          : [];
      const removedKeys = new Set([
        chosen.key,
        ...discardedSiblings.map((d) => d.key),
        ...staleUpdateSuggestions.map((u) => u.key),
      ]);

      const ops: ResolveOperationPayload[] = [
        {
          action: 'accept',
          roomId: chosen.roomId,
          sourceUserId: chosen.sourceUser.id,
          sourceSessionId: chosen.sourceSessionId,
          viewerSessionId: created.id,
          fingerprint: chosen.fingerprint,
        },
        ...discardedSiblings.map((sib) => ({
          action: 'discard' as const,
          roomId: sib.roomId,
          sourceUserId: sib.sourceUser.id,
          sourceSessionId: sib.sourceSessionId,
          fingerprint: sib.fingerprint,
        })),
        ...staleUpdateSuggestions.map((upd) => ({
          action: 'dismiss_update' as const,
          roomId: upd.roomId,
          sourceUserId: upd.sourceUser.id,
          sourceSessionId: upd.sourceSessionId,
          viewerSessionId: upd.viewerSessionId ?? null,
          fingerprint: upd.fingerprint,
        })),
      ];

      try {
        await postResolveOperations(ops);
      } catch (err) {
        await deleteSession(created.id);
        if (replacedSessions.length > 0) {
          await restoreSessions(replacedSessions);
        }
        throw err;
      }

      setSuggestions((prev) => prev.filter((item) => !removedKeys.has(item.key)));

      const undoOps = ops
        .filter((op) => op.action === 'accept' || op.action === 'discard')
        .map((op) => ({
          action: 'undo_pending' as const,
          roomId: op.roomId,
          sourceUserId: op.sourceUserId,
          sourceSessionId: op.sourceSessionId,
          fingerprint: op.fingerprint,
        }));

      return {
        createdSession: created,
        discardedCount: discardedSiblings.length,
        replacedCount: replacedSessions.length,
        undo: async () => {
          await deleteSession(created.id);
          if (replacedSessions.length > 0) {
            await restoreSessions(replacedSessions);
          }
          if (undoOps.length > 0) {
            await postResolveOperations(undoOps);
          }
          await refreshRooms();
        },
      };
    },
    [postResolveOperations, refreshRooms, suggestions]
  );

  const rejectSuggestion = useCallback(
    async (
      target: RoomSuggestion
    ): Promise<{ undo: () => Promise<void> }> => {
      const op: ResolveOperationPayload = {
        action: 'reject',
        roomId: target.roomId,
        sourceUserId: target.sourceUser.id,
        sourceSessionId: target.sourceSessionId,
        fingerprint: target.fingerprint,
      };
      await postResolveOperations([op]);
      setSuggestions((prev) => prev.filter((item) => item.key !== target.key));

      return {
        undo: async () => {
          await postResolveOperations([
            { ...op, action: 'undo_pending' },
          ]);
          await refreshRooms();
        },
      };
    },
    [postResolveOperations, refreshRooms]
  );

  const applySuggestionUpdate = useCallback(
    async (
      target: RoomSuggestion
    ): Promise<{ undo: () => Promise<void> }> => {
      if (target.kind === 'delete') {
        const prevSession = target.viewerSessionId
          ? await db.sessions.get(target.viewerSessionId)
          : undefined;
        if (prevSession) {
          await deleteSession(prevSession.id);
        }
        await postResolveOperations([
          {
            action: 'dismiss_update',
            roomId: target.roomId,
            sourceUserId: target.sourceUser.id,
            sourceSessionId: target.sourceSessionId,
            fingerprint: target.fingerprint,
          },
        ]);
        setSuggestions((prev) => prev.filter((item) => item.key !== target.key));

        return {
          undo: async () => {
            if (prevSession) {
              await restoreSession(prevSession);
            }
            await postResolveOperations([
              {
                action: 'accept',
                roomId: target.roomId,
                sourceUserId: target.sourceUser.id,
                sourceSessionId: target.sourceSessionId,
                viewerSessionId: prevSession?.id ?? target.viewerSessionId ?? null,
                fingerprint: target.fingerprint,
              },
            ]);
            await refreshRooms();
          },
        };
      }

      const localSubject = subjectsRef.current.find(
        (s) => s.id === target.localSubjectId
      );
      const dummyFields = buildAcceptedSessionFields(
        target,
        '',
        slotTypesRef.current,
        localSubject
      );
      const { previous, updated } = await applyRoomSessionUpdate(
        target.viewerSessionId,
        {
          date: dummyFields.date,
          start_time: dummyFields.start_time,
          end_time: dummyFields.end_time,
          slot_type_id: dummyFields.slot_type_id,
          subject_id: dummyFields.subject_id,
          points: dummyFields.points,
          note: dummyFields.note,
          room_source: dummyFields.room_source,
          targetStatusId: target.localStatusId ?? null,
          isExcluded: target.isExcluded,
        }
      );

      await postResolveOperations([
        {
          action: 'apply_update',
          roomId: target.roomId,
          sourceUserId: target.sourceUser.id,
          sourceSessionId: target.sourceSessionId,
          viewerSessionId: updated.id,
          fingerprint: target.fingerprint,
        },
      ]);
      setSuggestions((prev) => prev.filter((item) => item.key !== target.key));

      return {
        undo: async () => {
          if (previous) {
            await restoreSession(previous);
          } else {
            await deleteSession(updated.id);
          }
          if (target.previousFingerprint) {
            await postResolveOperations([
              {
                action: 'accept',
                roomId: target.roomId,
                sourceUserId: target.sourceUser.id,
                sourceSessionId: target.sourceSessionId,
                viewerSessionId: previous?.id ?? updated.id,
                fingerprint: target.previousFingerprint,
              },
            ]);
          }
          await refreshRooms();
        },
      };
    },
    [postResolveOperations, refreshRooms]
  );

  const dismissSuggestionUpdate = useCallback(
    async (target: RoomSuggestion): Promise<{ undo: () => Promise<void> }> => {
      await postResolveOperations([
        {
          action: 'dismiss_update',
          roomId: target.roomId,
          sourceUserId: target.sourceUser.id,
          sourceSessionId: target.sourceSessionId,
          fingerprint: target.fingerprint,
        },
      ]);
      setSuggestions((prev) => prev.filter((item) => item.key !== target.key));

      return {
        undo: async () => {
          const restoreFingerprint =
            target.kind === 'delete'
              ? target.fingerprint
              : target.previousFingerprint;
          if (restoreFingerprint) {
            await postResolveOperations([
              {
                action: 'accept',
                roomId: target.roomId,
                sourceUserId: target.sourceUser.id,
                sourceSessionId: target.sourceSessionId,
                viewerSessionId: target.viewerSessionId ?? null,
                fingerprint: restoreFingerprint,
              },
            ]);
          }
          await refreshRooms();
        },
      };
    },
    [postResolveOperations, refreshRooms]
  );

  const suggestionStacksByDate = useMemo(() => {
    const stacks = groupDaySuggestionsIntoStacks(suggestions);
    const map = new Map<string, ReturnType<typeof groupDaySuggestionsIntoStacks>>();
    for (const st of stacks) {
      const list = map.get(st.date);
      if (list) list.push(st);
      else map.set(st.date, [st]);
    }
    return map;
  }, [suggestions]);

  const updateSuggestionsByDate = useMemo(() => {
    const map = new Map<string, RoomSuggestion[]>();
    for (const s of suggestions) {
      if (s.kind === 'new') continue;
      const list = map.get(s.date);
      if (list) list.push(s);
      else map.set(s.date, [s]);
    }
    return map;
  }, [suggestions]);

  const totalPendingSuggestionsCount = suggestions.length;
  const roomsBadgeCount =
    pendingApprovalCount + unconfiguredRooms.length + totalPendingSuggestionsCount;

  return {
    isCloudReady,
    rooms,
    pendingRooms,
    unconfiguredRooms,
    pendingApprovalCount,
    suggestions,
    suggestionStacksByDate,
    updateSuggestionsByDate,
    totalPendingSuggestionsCount,
    roomsBadgeCount,
    loading,
    error,
    refreshRooms,
    createRoom,
    updateRoomAppearance,
    joinRoom,
    fetchRoomDetail,
    getCachedRoomDetail,
    reviewJoinRequest,
    regenerateRoomCode,
    removeOrLeaveRoom,
    deleteRoom,
    saveRoomInheritances,
    updateMemberPreference,
    inspectAcceptConflicts,
    acceptSuggestion,
    rejectSuggestion,
    applySuggestionUpdate,
    dismissSuggestionUpdate,
  };
}
