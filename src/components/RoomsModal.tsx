import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  BellOff,
  Calendar,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { DEFAULT_SETTINGS } from '../db/database';
import type { FileSyncState } from '../db/fileSync';
import type {
  AppSettings,
  RoomDetail,
  RoomJoinRequest,
  RoomMemberDetail,
  RoomMemberPreference,
  RoomSuggestion,
  RoomSummary,
  Semester,
  Session,
  SlotType,
  Status,
  StatusCategory,
  Subject,
  TrustPattern,
  WeekdayIndex,
} from '../types';
import {
  formatStatusCategoryHint,
  isPendingStatus,
  pickUniqueStatusLabel,
} from '../utils/attendance';
import { buildRoomInviteUrl, parseInviteCodeFromPath } from '../utils/appRoute';
import { DEFAULT_SUBJECT_COLOR } from '../utils/colors';
import {
  countActiveTrustPatternSlots,
  createEmptyTrustPattern,
  formatRoomCode,
  normalizeRoomCode,
  resolveOptimisticMemberPreference,
} from '../utils/rooms';
import {
  formatDurationCompact,
  formatShortDateLabel,
  parseLocalDate,
  parseTimeToMinutes,
} from '../utils/time';
import { PushNotificationsControl } from './PushNotificationsControl';
import { RoomIconBadge } from './RoomIconBadge';
import { RoomIconPicker, type RoomIconValue } from './RoomIconPicker';
import { ShareSetupSection } from './ShareSetupSection';
import { UserAvatar } from './UserAvatar';

export type RoomsLobbyTab = 'rooms' | 'share';

interface RoomsModalProps {
  open: boolean;
  isCloudReady: boolean;
  currentUserId: string | null;
  initialRoomId?: string | null;
  initialLobbyTab?: RoomsLobbyTab;
  fileSync?: FileSyncState;
  semesters?: Semester[];
  activeSemesterId?: string | null;
  sessions?: Session[];
  settings?: AppSettings;
  rooms: RoomSummary[];
  pendingRooms: RoomSummary[];
  suggestions: RoomSuggestion[];
  localSubjects: Subject[];
  localStatuses: Status[];
  slotTypes: SlotType[];
  weekStartsOn: 0 | 1;
  loading: boolean;
  error: string | null;
  onClose: () => void;
  onOpenCloudSignIn: () => void;
  onOpenSlotTypesSettings: () => void;
  onRefresh: () => Promise<void>;
  onAcceptSuggestion: (suggestion: RoomSuggestion) => Promise<void>;
  onRejectSuggestion: (suggestion: RoomSuggestion) => Promise<void>;
  onApplySuggestionUpdate: (suggestion: RoomSuggestion) => Promise<void>;
  onDismissSuggestionUpdate: (suggestion: RoomSuggestion) => Promise<void>;
  onJumpToSuggestionDate: (dateStr: string) => void;
  onCreateRoom: (
    name: string,
    description?: string,
    options?: { icon?: string | null; iconColor?: string | null }
  ) => Promise<RoomSummary>;
  onUpdateRoomAppearance?: (
    roomId: string,
    appearance: { icon: string | null; iconColor: string | null }
  ) => Promise<{ icon: string | null; iconColor: string | null }>;
  onJoinRoom: (
    code: string
  ) => Promise<{ roomId: string; roomName: string; message?: string }>;
  onFetchRoomDetail: (roomId: string) => Promise<RoomDetail>;
  onGetCachedRoomDetail?: (roomId: string) => RoomDetail | null;
  onReviewJoinRequest: (
    roomId: string,
    targetUserId: string,
    action: 'accept' | 'reject' | 'dismiss'
  ) => Promise<void>;
  onRegenerateCode: (roomId: string) => Promise<string>;
  onRemoveOrLeave: (roomId: string, targetUserId: string) => Promise<void>;
  onDeleteRoom: (roomId: string) => Promise<void>;
  onCreateLocalSubject: (name: string, color?: string) => Promise<Subject>;
  onCreateLocalStatus: (input: {
    label: string;
    category: StatusCategory;
    color: string;
  }) => Promise<Status>;
  onSaveInheritances: (
    roomId: string,
    items: Array<{
      sourceUserId: string;
      sourceSubjectId: string;
      sourceSubjectName: string;
      localSubjectId: string;
    }>,
    completeOnboarding?: boolean,
    statusItems?: Array<{
      sourceUserId: string;
      sourceStatusId: string;
      sourceStatusLabel: string;
      localStatusId: string;
    }>
  ) => Promise<void>;
  onUpdateMemberPreference: (
    roomId: string,
    targetUserId: string,
    patch: { isMuted?: boolean; isTrusted?: boolean; trustPattern?: TrustPattern }
  ) => Promise<RoomMemberPreference | void>;
}

type DetailTab = 'subjects' | 'members' | 'suggestions' | 'settings';

const WEEKDAY_LABELS: Record<WeekdayIndex, string> = {
  0: 'Sun',
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
};

function formatSuggestionDateLabel(dateStr: string): string {
  const date = parseLocalDate(dateStr);
  const weekday = WEEKDAY_LABELS[date.getDay() as WeekdayIndex] ?? '';
  const base = `${weekday}, ${formatShortDateLabel(dateStr)}`;
  return date.getFullYear() !== new Date().getFullYear()
    ? `${base} ${date.getFullYear()}`
    : base;
}

export function CollapsibleCardHeader({
  collapsed,
  labelTarget,
  surfaceClass = 'bg-gcal-surface',
  buttonClassName = 'p-3.5 hover:bg-gcal-hover/40',
  onToggle,
  children,
}: {
  collapsed: boolean;
  labelTarget: string;
  surfaceClass?: string;
  buttonClassName?: string;
  onToggle: () => void;
  children: ReactNode;
}) {
  const label = collapsed ? `Expand ${labelTarget}` : `Minimize ${labelTarget}`;
  return (
    <button
      type="button"
      aria-expanded={!collapsed}
      aria-label={label}
      onClick={onToggle}
      className={`group w-full flex items-center justify-between gap-2 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-gcal-blue/40 transition-colors ${buttonClassName}`}
    >
      <div className="min-w-0 flex-1">{children}</div>
      <span
        aria-hidden="true"
        title={label}
        className={`w-7 h-7 rounded-full border border-gcal-border ${surfaceClass} group-hover:bg-gcal-hover text-gcal-textMuted inline-flex items-center justify-center shrink-0 transition-colors`}
      >
        {collapsed ? (
          <ChevronDown className="w-4 h-4" />
        ) : (
          <ChevronUp className="w-4 h-4" />
        )}
      </span>
    </button>
  );
}

export interface InheritanceDraftEntry {
  selected: boolean;
  localSubjectId: string;
}

export interface StatusInheritanceDraftEntry {
  selected: boolean;
  localStatusId: string;
}

export function hasUnsavedInheritanceChanges(
  members: RoomMemberDetail[],
  subjectDraft: Record<string, InheritanceDraftEntry>,
  subjectBaseline: Record<string, InheritanceDraftEntry>,
  statusDraft: Record<string, StatusInheritanceDraftEntry>,
  statusBaseline: Record<string, StatusInheritanceDraftEntry>
): boolean {
  for (const member of members) {
    for (const subj of member.subjects) {
      const key = `${member.user.id}:${subj.id}`;
      const draft = subjectDraft[key];
      const saved = subjectBaseline[key];
      const draftSelected = Boolean(draft?.selected);
      const savedSelected = Boolean(saved?.selected);
      if (draftSelected !== savedSelected) return true;
      if (
        draftSelected &&
        (draft?.localSubjectId ?? '__NEW__') !== (saved?.localSubjectId ?? '__NEW__')
      ) {
        return true;
      }
    }
    for (const st of (member.statuses ?? []).filter((s) => !isPendingStatus(s))) {
      const key = `${member.user.id}:${st.id}`;
      const draft = statusDraft[key];
      const saved = statusBaseline[key];
      const draftSelected = Boolean(draft?.selected);
      const savedSelected = Boolean(saved?.selected);
      if (draftSelected !== savedSelected) return true;
      if (
        draftSelected &&
        (draft?.localStatusId ?? '__NEW__') !== (saved?.localStatusId ?? '__NEW__')
      ) {
        return true;
      }
    }
  }
  return false;
}

export function DeclinedRequestsCard({
  requests,
  hasMore = false,
  collapsed,
  busyAction,
  onToggle,
  onAllowReRequest,
  onDismiss,
}: {
  requests: RoomJoinRequest[];
  hasMore?: boolean;
  collapsed: boolean;
  busyAction: {
    userId: string;
    action: 'accept' | 'reject' | 'allow' | 'dismiss';
  } | null;
  onToggle: () => void;
  onAllowReRequest: (req: RoomJoinRequest) => void;
  onDismiss: (req: RoomJoinRequest) => void;
}) {
  if (requests.length === 0) return null;
  return (
    <div className="rounded-2xl bg-gcal-surfaceAlt/50 border border-gcal-borderLight overflow-hidden">
      <CollapsibleCardHeader
        collapsed={collapsed}
        labelTarget="Declined Requests"
        surfaceClass="bg-gcal-surfaceAlt/50"
        buttonClassName="px-3.5 py-2.5 hover:bg-gcal-hover/40"
        onToggle={onToggle}
      >
        <div className="flex items-center gap-2 text-[13px] font-medium text-gcal-text">
          <UserX className="w-4 h-4 text-gcal-textMuted shrink-0" />
          <span>
            Declined Requests ({requests.length}
            {hasMore ? '+' : ''})
          </span>
        </div>
      </CollapsibleCardHeader>
      {!collapsed && (
        <div className="px-3.5 pb-3.5 pt-1 space-y-2.5 border-t border-gcal-borderLight/70">
          <p className="text-[11.5px] text-gcal-textMuted leading-relaxed">
            Declined users cannot re-request on their own. Allow them to request
            again, or dismiss to hide them while keeping them blocked.
          </p>
          {hasMore && (
            <p className="text-[11px] text-gcal-textSubtle">
              Showing the 100 most recent declined requests.
            </p>
          )}
          <div className="space-y-2">
            {requests.map((req) => {
              const rowBusy = busyAction?.userId === req.user.id;
              const allowing = rowBusy && busyAction?.action === 'allow';
              const dismissing = rowBusy && busyAction?.action === 'dismiss';
              return (
                <div
                  key={req.user.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gcal-surface border border-gcal-borderLight"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar user={{ ...req.user, avatarUrl: null }} size="sm" />
                    <div className="min-w-0">
                      <div className="text-[13px] font-medium text-gcal-text truncate">
                        {req.user.displayName}
                      </div>
                      <div className="text-[11px] text-gcal-textSubtle truncate">
                        @{req.user.username}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={rowBusy}
                      onClick={() => onAllowReRequest(req)}
                      className="h-8 px-3 rounded-full border border-gcal-border text-[12px] text-gcal-textMuted hover:bg-gcal-hover hover:text-gcal-text inline-flex items-center gap-1 disabled:opacity-60"
                    >
                      {allowing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="w-3.5 h-3.5" />
                      )}
                      <span>{allowing ? 'Allowing...' : 'Allow re-request'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={rowBusy}
                      onClick={() => onDismiss(req)}
                      className="h-8 px-3 rounded-full border border-gcal-border text-[12px] text-gcal-textMuted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400 inline-flex items-center gap-1 disabled:opacity-60"
                    >
                      {dismissing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <X className="w-3.5 h-3.5" />
                      )}
                      <span>{dismissing ? 'Dismissing...' : 'Dismiss'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function RoomsModal({
  open,
  isCloudReady,
  currentUserId,
  initialRoomId = null,
  initialLobbyTab = 'rooms',
  fileSync,
  semesters = [],
  activeSemesterId = null,
  sessions = [],
  settings = DEFAULT_SETTINGS,
  rooms,
  pendingRooms,
  suggestions,
  localSubjects,
  localStatuses,
  slotTypes,
  weekStartsOn,
  loading,
  error,
  onClose,
  onOpenCloudSignIn,
  onOpenSlotTypesSettings,
  onRefresh,
  onAcceptSuggestion,
  onRejectSuggestion,
  onApplySuggestionUpdate,
  onDismissSuggestionUpdate,
  onJumpToSuggestionDate,
  onCreateRoom,
  onUpdateRoomAppearance,
  onJoinRoom,
  onFetchRoomDetail,
  onGetCachedRoomDetail,
  onReviewJoinRequest,
  onRegenerateCode,
  onRemoveOrLeave,
  onDeleteRoom,
  onCreateLocalSubject,
  onCreateLocalStatus,
  onSaveInheritances,
  onUpdateMemberPreference,
}: RoomsModalProps) {
  const [lobbyTab, setLobbyTab] = useState<RoomsLobbyTab>(initialLobbyTab);
  const [selectedRoomId, setSelectedRoomId] = useState<string | null>(initialRoomId);
  const [detail, setDetail] = useState<RoomDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<DetailTab>('members');
  const modalBodyRef = useRef<HTMLDivElement>(null);

  // Create / Join forms
  const [lobbyAction, setLobbyAction] = useState<'join' | 'create'>('join');
  const [createName, setCreateName] = useState('');
  const [createDesc, setCreateDesc] = useState('');
  const [createAppearance, setCreateAppearance] = useState<RoomIconValue>({
    icon: null,
    iconColor: null,
  });
  const [updatingAppearance, setUpdatingAppearance] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [copiedCodeRoomId, setCopiedCodeRoomId] = useState<string | null>(null);
  const [copiedLinkRoomId, setCopiedLinkRoomId] = useState<string | null>(null);

  // Inheritance draft map: `${sourceUserId}:${sourceSubjectId}` -> { selected, localSubjectId }
  const [inheritanceDraft, setInheritanceDraft] = useState<
    Record<string, InheritanceDraftEntry>
  >({});
  const [inheritanceBaseline, setInheritanceBaseline] = useState<
    Record<string, InheritanceDraftEntry>
  >({});

  // Status inheritance draft map: `${sourceUserId}:${sourceStatusId}` -> { selected, localStatusId }
  const [statusInheritanceDraft, setStatusInheritanceDraft] = useState<
    Record<string, StatusInheritanceDraftEntry>
  >({});
  const [statusInheritanceBaseline, setStatusInheritanceBaseline] = useState<
    Record<string, StatusInheritanceDraftEntry>
  >({});

  // Expanded pattern editor per member ID
  const [expandedPatternUserId, setExpandedPatternUserId] = useState<string | null>(null);
  const [confirmDanger, setConfirmDanger] = useState<'leave' | 'delete' | null>(null);
  const [busySuggestionKey, setBusySuggestionKey] = useState<string | null>(null);
  const [suggestionsCollapsed, setSuggestionsCollapsed] = useState(true);
  const [declinedRequestsCollapsed, setDeclinedRequestsCollapsed] = useState(true);
  const [expandedInheritMemberIds, setExpandedInheritMemberIds] = useState<
    Record<string, boolean>
  >({});
  const [savingPrefCountByUserId, setSavingPrefCountByUserId] = useState<
    Record<string, number>
  >({});
  const [busyJoinRequestAction, setBusyJoinRequestAction] = useState<{
    userId: string;
    action: 'accept' | 'reject' | 'allow' | 'dismiss';
  } | null>(null);
  const [regeneratingCode, setRegeneratingCode] = useState(false);

  const suggestionsRef = useRef(suggestions);
  suggestionsRef.current = suggestions;
  const detailRef = useRef(detail);
  detailRef.current = detail;
  const selectedRoomIdRef = useRef(selectedRoomId);
  selectedRoomIdRef.current = selectedRoomId;
  const currentUserIdRef = useRef(currentUserId);
  currentUserIdRef.current = currentUserId;
  const localSubjectsRef = useRef(localSubjects);
  localSubjectsRef.current = localSubjects;
  const localStatusesRef = useRef(localStatuses);
  localStatusesRef.current = localStatuses;
  const onGetCachedRoomDetailRef = useRef(onGetCachedRoomDetail);
  onGetCachedRoomDetailRef.current = onGetCachedRoomDetail;
  const loadSeqRef = useRef(0);
  const detailMutationSeqRef = useRef(0);
  const draftDirtySeqRef = useRef(0);
  const prefVersionByUserRef = useRef<Map<string, number>>(new Map());
  const confirmedPrefByUserRef = useRef<Map<string, RoomMemberPreference | null>>(
    new Map()
  );

  const selectedRoomSummary = useMemo(
    () => (selectedRoomId ? rooms.find((r) => r.id === selectedRoomId) ?? null : null),
    [rooms, selectedRoomId]
  );

  const localSubjectMap = useMemo(
    () => new Map(localSubjects.map((s) => [s.id, s])),
    [localSubjects]
  );
  const localStatusMap = useMemo(
    () => new Map(localStatuses.map((s) => [s.id, s])),
    [localStatuses]
  );

  const sortedSuggestions = useMemo(
    () =>
      [...suggestions].sort((a, b) =>
        a.date !== b.date
          ? a.date.localeCompare(b.date)
          : a.start_time.localeCompare(b.start_time)
      ),
    [suggestions]
  );

  const suggestionCountByRoomId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const s of suggestions) {
      counts.set(s.roomId, (counts.get(s.roomId) ?? 0) + 1);
    }
    return counts;
  }, [suggestions]);

  const detailRoomSuggestions = useMemo(
    () =>
      detail
        ? sortedSuggestions.filter((s) => s.roomId === detail.room.id)
        : [],
    [detail, sortedSuggestions]
  );

  const orderedWeekdays: WeekdayIndex[] = useMemo(
    () =>
      weekStartsOn === 1
        ? [1, 2, 3, 4, 5, 6, 0]
        : [0, 1, 2, 3, 4, 5, 6],
    [weekStartsOn]
  );

  const pickDefaultTab = useCallback((roomDetail: RoomDetail): DetailTab => {
    const hasRoomSuggestions = suggestionsRef.current.some(
      (s) => s.roomId === roomDetail.room.id
    );
    if (!roomDetail.room.onboardingCompleted) return 'subjects';
    if (roomDetail.joinRequests.length > 0) return 'members';
    if (hasRoomSuggestions) return 'suggestions';
    return 'members';
  }, []);

  const syncConfirmedPreferences = useCallback((roomDetail: RoomDetail) => {
    for (const m of roomDetail.members) {
      confirmedPrefByUserRef.current.set(m.user.id, m.preference);
    }
  }, []);

  const hydrateInheritanceDraft = useCallback((roomDetail: RoomDetail) => {
    const activeUserId = currentUserIdRef.current;
    const subjectsList = localSubjectsRef.current;
    const statusesList = localStatusesRef.current;

    const existingMap = new Map<string, string>();
    for (const inh of roomDetail.inheritances) {
      existingMap.set(`${inh.sourceUserId}:${inh.sourceSubjectId}`, inh.localSubjectId);
    }

    const next: Record<string, { selected: boolean; localSubjectId: string }> = {};
    for (const member of roomDetail.members) {
      if (member.user.id === activeUserId) continue;
      for (const subj of member.subjects) {
        const key = `${member.user.id}:${subj.id}`;
        const savedLocalId = existingMap.get(key);
        const nameMatch = subjectsList.find(
          (ls) => ls.name.trim().toLowerCase() === subj.name.trim().toLowerCase()
        );
        const defaultTarget =
          savedLocalId && subjectsList.some((ls) => ls.id === savedLocalId)
            ? savedLocalId
            : nameMatch?.id ?? '__NEW__';
        next[key] = {
          selected: Boolean(savedLocalId),
          localSubjectId: defaultTarget,
        };
      }
    }
    setInheritanceDraft(next);
    setInheritanceBaseline(next);

    const existingStatusMap = new Map<string, string>();
    for (const sInh of roomDetail.statusInheritances ?? []) {
      existingStatusMap.set(
        `${sInh.sourceUserId}:${sInh.sourceStatusId}`,
        sInh.localStatusId
      );
    }

    const nextStatuses: Record<string, StatusInheritanceDraftEntry> = {};
    for (const member of roomDetail.members) {
      if (member.user.id === activeUserId) continue;
      for (const st of (member.statuses ?? []).filter((s) => !isPendingStatus(s))) {
        const key = `${member.user.id}:${st.id}`;
        const savedLocalId = existingStatusMap.get(key);
        const normLabel = st.label.trim().toLowerCase();
        const exactMatch = statusesList.find(
          (ls) =>
            ls.label.trim().toLowerCase() === normLabel &&
            ls.category === st.category
        );
        const defaultTarget =
          savedLocalId && statusesList.some((ls) => ls.id === savedLocalId)
            ? savedLocalId
            : exactMatch?.id ?? '__NEW__';
        nextStatuses[key] = {
          selected: Boolean(savedLocalId),
          localStatusId: defaultTarget,
        };
      }
    }
    setStatusInheritanceDraft(nextStatuses);
    setStatusInheritanceBaseline(nextStatuses);
  }, []);

  const loadRoomDetail = useCallback(
    async (
      roomId: string,
      preserveTab = false,
      options?: { force?: boolean }
    ) => {
      const loadSeq = (loadSeqRef.current += 1);
      const cached = !options?.force
        ? onGetCachedRoomDetailRef.current?.(roomId) ?? null
        : null;

      if (cached) {
        setDetail(cached);
        syncConfirmedPreferences(cached);
        hydrateInheritanceDraft(cached);
        if (!preserveTab) {
          setExpandedInheritMemberIds({});
          setDetailTab(pickDefaultTab(cached));
        }
      }

      setDetailLoading(true);
      setLocalError(null);
      const mutSeqAtStart = detailMutationSeqRef.current;
      const draftSeqAtStart = draftDirtySeqRef.current;

      try {
        const fetched = await onFetchRoomDetail(roomId);
        if (loadSeqRef.current !== loadSeq || selectedRoomIdRef.current !== roomId) {
          return;
        }
        if (detailRef.current && detailMutationSeqRef.current !== mutSeqAtStart) {
          return;
        }
        setDetail(fetched);
        syncConfirmedPreferences(fetched);
        if (draftDirtySeqRef.current === draftSeqAtStart) {
          hydrateInheritanceDraft(fetched);
        }
        if (!preserveTab && !cached) {
          setExpandedInheritMemberIds({});
          setDetailTab(pickDefaultTab(fetched));
        }
      } catch (err) {
        if (loadSeqRef.current === loadSeq && selectedRoomIdRef.current === roomId) {
          setLocalError(
            err instanceof Error ? err.message : 'Failed to load room details.'
          );
        }
      } finally {
        if (loadSeqRef.current === loadSeq) {
          setDetailLoading(false);
        }
      }
    },
    [hydrateInheritanceDraft, onFetchRoomDetail, pickDefaultTab, syncConfirmedPreferences]
  );

  const handleSelectRoom = useCallback((roomId: string) => {
    setLocalError(null);
    setStatusMessage(null);
    setConfirmDanger(null);
    setExpandedPatternUserId(null);
    setDeclinedRequestsCollapsed(true);
    prefVersionByUserRef.current.clear();
    confirmedPrefByUserRef.current.clear();
    setSavingPrefCountByUserId({});
    setInheritanceDraft({});
    setInheritanceBaseline({});
    setStatusInheritanceDraft({});
    setStatusInheritanceBaseline({});
    draftDirtySeqRef.current = 0;
    const cached = onGetCachedRoomDetailRef.current?.(roomId) ?? null;
    setDetail(cached);
    setSelectedRoomId(roomId);
  }, []);

  useEffect(() => {
    if (!open) {
      loadSeqRef.current += 1;
      setLobbyTab('rooms');
      setSelectedRoomId(null);
      setDetail(null);
      setDetailLoading(false);
      setLocalError(null);
      setStatusMessage(null);
      setExpandedPatternUserId(null);
      setConfirmDanger(null);
      setSuggestionsCollapsed(true);
      setDeclinedRequestsCollapsed(true);
      setExpandedInheritMemberIds({});
      setSavingPrefCountByUserId({});
      setBusyJoinRequestAction(null);
      setRegeneratingCode(false);
      setCopiedCodeRoomId(null);
      setCopiedLinkRoomId(null);
      setInheritanceDraft({});
      setInheritanceBaseline({});
      setStatusInheritanceDraft({});
      setStatusInheritanceBaseline({});
      prefVersionByUserRef.current.clear();
      confirmedPrefByUserRef.current.clear();
      draftDirtySeqRef.current = 0;
      return;
    }
    setLobbyTab(initialLobbyTab);
    if (initialRoomId) {
      setDetail(onGetCachedRoomDetailRef.current?.(initialRoomId) ?? null);
      setSelectedRoomId(initialRoomId);
    }
  }, [open, initialRoomId, initialLobbyTab]);

  useEffect(() => {
    if (!open || !isCloudReady || !selectedRoomId) return;
    void loadRoomDetail(selectedRoomId, false);
  }, [open, isCloudReady, selectedRoomId, loadRoomDetail]);

  if (!open) return null;

  const displayedError = localError || error;

  const runSuggestionAction = async (
    key: string,
    fn: () => Promise<void>
  ): Promise<void> => {
    setBusySuggestionKey(key);
    setLocalError(null);
    try {
      await fn();
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Failed to process suggestion.'
      );
    } finally {
      setBusySuggestionKey(null);
    }
  };

  const renderSuggestionsList = (
    items: RoomSuggestion[],
    options: { showRoomName: boolean }
  ) => (
    <div className="space-y-2">
      {items.map((item) => {
        const localSubj = localSubjectMap.get(item.localSubjectId);
        const subjName = localSubj?.name ?? item.sourceSubjectName;
        const subjColor = localSubj?.color ?? DEFAULT_SUBJECT_COLOR;
        const mappedStatus = item.localStatusId
          ? localStatusMap.get(item.localStatusId)
          : undefined;
        const sMin = parseTimeToMinutes(item.start_time);
        const eMin = parseTimeToMinutes(item.end_time);
        const isBusy = busySuggestionKey === item.key;

        const kindMeta =
          item.kind === 'delete'
            ? {
                label: 'Removed by sharer',
                badgeClass:
                  'bg-red-100 dark:bg-red-950/60 text-red-700 dark:text-red-300',
              }
            : item.kind === 'update'
              ? {
                  label: 'Schedule update',
                  badgeClass:
                    'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200',
                }
              : {
                  label: 'New session',
                  badgeClass: 'bg-gcal-blueTint text-gcal-blue',
                };

        return (
          <div
            key={item.key}
            className="p-3 rounded-2xl border border-gcal-borderLight bg-gcal-surface space-y-2"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0">
                <span
                  className="w-3 h-3 rounded-full shrink-0 mt-1"
                  style={{ backgroundColor: subjColor }}
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[13px] font-medium text-gcal-text truncate">
                      {subjName}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${kindMeta.badgeClass}`}
                    >
                      {kindMeta.label}
                    </span>
                  </div>
                  <div className="text-[12px] text-gcal-textMuted tabular-nums mt-0.5">
                    {formatSuggestionDateLabel(item.date)} · {item.start_time} –{' '}
                    {item.end_time} · {formatDurationCompact(sMin, eMin)}
                  </div>
                </div>
              </div>

              {mappedStatus ? (
                <span className="px-2 py-0.5 rounded-full bg-gcal-shell border border-gcal-borderLight text-[10px] font-medium text-gcal-text inline-flex items-center gap-1 shrink-0">
                  <span
                    className="w-1.5 h-1.5 rounded-full"
                    style={{ backgroundColor: mappedStatus.color }}
                  />
                  {mappedStatus.label}
                </span>
              ) : (
                <span className="px-2 py-0.5 rounded-full bg-gcal-shell border border-gcal-borderLight text-[10px] font-medium text-gcal-textMuted shrink-0">
                  {item.isExcluded
                    ? item.sourceStatusLabel || 'Excluded'
                    : `Sharer: ${item.sourceStatusLabel}`}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 text-[11px] text-gcal-textSubtle min-w-0">
              <UserAvatar user={item.sourceUser} size="xs" />
              <span className="truncate">
                From {item.sourceUser.displayName} (@{item.sourceUser.username})
                {options.showRoomName ? ` · ${item.roomName}` : ''}
              </span>
            </div>

            {item.note && (
              <p className="text-[11px] text-gcal-textMuted bg-gcal-shell px-2.5 py-1.5 rounded-lg">
                {item.note}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <button
                type="button"
                disabled={busySuggestionKey !== null}
                onClick={() => onJumpToSuggestionDate(item.date)}
                className="h-7 px-2.5 rounded-full border border-gcal-border bg-gcal-shell hover:bg-gcal-hover text-[11px] font-medium text-gcal-text inline-flex items-center gap-1 disabled:opacity-50"
              >
                <Calendar className="w-3 h-3 text-gcal-blue" />
                <span>View on timeline</span>
              </button>

              <div className="flex items-center gap-1.5">
                {item.kind === 'delete' ? (
                  <button
                    type="button"
                    disabled={busySuggestionKey !== null}
                    onClick={() =>
                      void runSuggestionAction(item.key, () =>
                        onDismissSuggestionUpdate(item)
                      )
                    }
                    className="h-7 px-3 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[11px] font-medium disabled:opacity-50"
                  >
                    {isBusy ? 'Saving...' : 'Got it'}
                  </button>
                ) : item.kind === 'update' ? (
                  <>
                    <button
                      type="button"
                      disabled={busySuggestionKey !== null}
                      onClick={() =>
                        void runSuggestionAction(item.key, () =>
                          onDismissSuggestionUpdate(item)
                        )
                      }
                      className="h-7 px-2.5 rounded-full border border-gcal-border text-[11px] font-medium text-gcal-textMuted hover:bg-gcal-hover disabled:opacity-50"
                    >
                      Keep mine
                    </button>
                    <button
                      type="button"
                      disabled={busySuggestionKey !== null}
                      onClick={() =>
                        void runSuggestionAction(item.key, () =>
                          onApplySuggestionUpdate(item)
                        )
                      }
                      className="h-7 px-3 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <Check className="w-3 h-3" />
                      <span>{isBusy ? 'Applying...' : 'Apply update'}</span>
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={busySuggestionKey !== null}
                      onClick={() =>
                        void runSuggestionAction(item.key, () =>
                          onRejectSuggestion(item)
                        )
                      }
                      className="h-7 px-2.5 rounded-full border border-gcal-border text-[11px] font-medium text-gcal-textMuted hover:bg-gcal-hover disabled:opacity-50"
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      disabled={busySuggestionKey !== null}
                      onClick={() =>
                        void runSuggestionAction(item.key, () =>
                          onAcceptSuggestion(item)
                        )
                      }
                      className="h-7 px-3 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[11px] font-medium inline-flex items-center gap-1 disabled:opacity-50"
                    >
                      <Check className="w-3 h-3" />
                      <span>{isBusy ? 'Adding...' : 'Accept'}</span>
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  const handleCopyCode = async (roomId: string, code: string) => {
    try {
      await navigator.clipboard.writeText(formatRoomCode(code));
      setCopiedCodeRoomId(roomId);
      setTimeout(() => setCopiedCodeRoomId(null), 2000);
    } catch {
      setStatusMessage(`Room code: ${formatRoomCode(code)}`);
    }
  };

  const handleCopyInviteLink = async (roomId: string, code: string) => {
    const inviteUrl = buildRoomInviteUrl(code);
    try {
      await navigator.clipboard.writeText(inviteUrl);
      setCopiedLinkRoomId(roomId);
      setTimeout(() => setCopiedLinkRoomId(null), 2000);
    } catch {
      setStatusMessage(`Invite link: ${inviteUrl}`);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setStatusMessage(null);
    const trimmed = createName.trim();
    if (trimmed.length < 2) {
      setLocalError('Room name must be at least 2 characters.');
      return;
    }
    setActionBusy(true);
    try {
      const created = await onCreateRoom(trimmed, createDesc.trim() || undefined, {
        icon: createAppearance.icon,
        iconColor: createAppearance.iconColor,
      });
      setCreateName('');
      setCreateDesc('');
      setCreateAppearance({ icon: null, iconColor: null });
      setStatusMessage(
        `Created "${created.name}". Share code ${created.code ?? ''} with your classmates.`
      );
      handleSelectRoom(created.id);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to create room.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setStatusMessage(null);
    const trimmedInput = joinCode.trim();
    let parsedFromLink: string | null = null;
    if (trimmedInput.toLowerCase().includes('/invite/')) {
      try {
        const parsedUrl = new URL(trimmedInput, 'https://dayroll.local');
        parsedFromLink = parseInviteCodeFromPath(parsedUrl.pathname);
      } catch {
        parsedFromLink = null;
      }
    }
    const clean = parsedFromLink ?? normalizeRoomCode(trimmedInput);
    if (clean.length < 6) {
      setLocalError('Enter a valid room invite code.');
      return;
    }
    setActionBusy(true);
    try {
      const res = await onJoinRoom(clean);
      setJoinCode('');
      setStatusMessage(
        res.message ||
          `Join request sent to "${res.roomName}". Only the room creator can approve it.`
      );
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Failed to join room.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveInheritancesSubmit = async () => {
    if (!detail) return;
    setLocalError(null);
    setStatusMessage(null);
    setActionBusy(true);
    try {
      const createdLocalByKey = new Map<string, Subject>();
      const itemsToSave: Array<{
        sourceUserId: string;
        sourceSubjectId: string;
        sourceSubjectName: string;
        localSubjectId: string;
      }> = [];

      for (const member of detail.members) {
        if (member.user.id === currentUserId) continue;
        for (const subj of member.subjects) {
          const key = `${member.user.id}:${subj.id}`;
          const draft = inheritanceDraft[key];
          if (!draft?.selected) continue;

          let targetLocalId = draft.localSubjectId;
          if (!targetLocalId || targetLocalId === '__NEW__') {
            const normName = subj.name.trim().toLowerCase();
            let createdOrFound =
              createdLocalByKey.get(normName) ??
              localSubjects.find((ls) => ls.name.trim().toLowerCase() === normName);
            if (!createdOrFound) {
              createdOrFound = await onCreateLocalSubject(subj.name, subj.color);
              createdLocalByKey.set(normName, createdOrFound);
            }
            targetLocalId = createdOrFound.id;
          }

          itemsToSave.push({
            sourceUserId: member.user.id,
            sourceSubjectId: subj.id,
            sourceSubjectName: subj.name,
            localSubjectId: targetLocalId,
          });
        }
      }

      const createdLocalStatusByKey = new Map<string, Status>();
      const knownLocalStatuses: Status[] = [...localStatuses];
      const statusItemsToSave: Array<{
        sourceUserId: string;
        sourceStatusId: string;
        sourceStatusLabel: string;
        localStatusId: string;
      }> = [];

      for (const member of detail.members) {
        if (member.user.id === currentUserId) continue;
        for (const st of (member.statuses ?? []).filter((s) => !isPendingStatus(s))) {
          const key = `${member.user.id}:${st.id}`;
          const draft = statusInheritanceDraft[key];
          if (!draft?.selected) continue;

          let targetLocalId = draft.localStatusId;
          if (!targetLocalId || targetLocalId === '__NEW__') {
            const normKey = `${st.label.trim().toLowerCase()}:${st.category}`;
            let createdOrFound =
              createdLocalStatusByKey.get(normKey) ??
              knownLocalStatuses.find(
                (ls) =>
                  ls.label.trim().toLowerCase() === st.label.trim().toLowerCase() &&
                  ls.category === st.category
              );
            if (!createdOrFound) {
              const uniqueLabel = pickUniqueStatusLabel(
                st.label,
                knownLocalStatuses,
                st.category
              );
              createdOrFound = await onCreateLocalStatus({
                label: uniqueLabel,
                category: st.category,
                color: st.color,
              });
              createdLocalStatusByKey.set(normKey, createdOrFound);
              knownLocalStatuses.push(createdOrFound);
            }
            targetLocalId = createdOrFound.id;
          }

          statusItemsToSave.push({
            sourceUserId: member.user.id,
            sourceStatusId: st.id,
            sourceStatusLabel: st.label,
            localStatusId: targetLocalId,
          });
        }
      }

      detailMutationSeqRef.current += 1;
      draftDirtySeqRef.current = 0;
      await onSaveInheritances(detail.room.id, itemsToSave, true, statusItemsToSave);
      await loadRoomDetail(detail.room.id, true, { force: true });
      if (itemsToSave.length === 0 && statusItemsToSave.length === 0) {
        setStatusMessage('Room setup saved (nothing inherited yet).');
      } else {
        const parts: string[] = [];
        if (itemsToSave.length > 0) {
          parts.push(
            `${itemsToSave.length} subject${itemsToSave.length === 1 ? '' : 's'}`
          );
        }
        if (statusItemsToSave.length > 0) {
          parts.push(
            `${statusItemsToSave.length} status${
              statusItemsToSave.length === 1 ? '' : 'es'
            }`
          );
        }
        setStatusMessage(
          `Saved ${parts.join(' and ')} inherited. Suggestions will sync to your timeline.`
        );
      }
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Failed to save subject inheritance.'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleTogglePreference = async (
    member: RoomMemberDetail,
    patch: { isMuted?: boolean; isTrusted?: boolean; trustPattern?: TrustPattern }
  ) => {
    const currentDetail = detailRef.current;
    if (!currentDetail) return;
    const roomId = currentDetail.room.id;
    const targetUserId = member.user.id;
    const latestMember =
      currentDetail.members.find((m) => m.user.id === targetUserId) ?? member;

    if (!confirmedPrefByUserRef.current.has(targetUserId)) {
      confirmedPrefByUserRef.current.set(targetUserId, latestMember.preference);
    }

    const optimisticPref = resolveOptimisticMemberPreference(
      targetUserId,
      latestMember.preference,
      patch
    );

    if (optimisticPref.isMuted) {
      setExpandedPatternUserId((cur) => (cur === targetUserId ? null : cur));
    }

    setLocalError(null);
    detailMutationSeqRef.current += 1;
    const nextVersion = (prefVersionByUserRef.current.get(targetUserId) ?? 0) + 1;
    prefVersionByUserRef.current.set(targetUserId, nextVersion);

    setSavingPrefCountByUserId((prev) => ({
      ...prev,
      [targetUserId]: (prev[targetUserId] ?? 0) + 1,
    }));

    setDetail((prev) => {
      if (!prev || prev.room.id !== roomId) return prev;
      return {
        ...prev,
        members: prev.members.map((m) =>
          m.user.id === targetUserId ? { ...m, preference: optimisticPref } : m
        ),
      };
    });

    try {
      const serverPref = await onUpdateMemberPreference(roomId, targetUserId, {
        isMuted: optimisticPref.isMuted,
        isTrusted: optimisticPref.isTrusted,
        trustPattern: optimisticPref.trustPattern,
      });
      if (serverPref) {
        confirmedPrefByUserRef.current.set(targetUserId, serverPref);
      } else {
        confirmedPrefByUserRef.current.set(targetUserId, optimisticPref);
      }
      if (prefVersionByUserRef.current.get(targetUserId) === nextVersion) {
        const finalPref = serverPref ?? optimisticPref;
        setDetail((prev) => {
          if (!prev || prev.room.id !== roomId) return prev;
          return {
            ...prev,
            members: prev.members.map((m) =>
              m.user.id === targetUserId ? { ...m, preference: finalPref } : m
            ),
          };
        });
      }
    } catch (err) {
      if (prefVersionByUserRef.current.get(targetUserId) === nextVersion) {
        const rollbackPref = confirmedPrefByUserRef.current.get(targetUserId) ?? null;
        setDetail((prev) => {
          if (!prev || prev.room.id !== roomId) return prev;
          return {
            ...prev,
            members: prev.members.map((m) =>
              m.user.id === targetUserId ? { ...m, preference: rollbackPref } : m
            ),
          };
        });
        if (!rollbackPref?.isTrusted || rollbackPref.isMuted) {
          setExpandedPatternUserId((cur) => (cur === targetUserId ? null : cur));
        }
        setLocalError(
          err instanceof Error ? err.message : 'Failed to update member preference.'
        );
      }
    } finally {
      setSavingPrefCountByUserId((prev) => {
        const nextCount = Math.max(0, (prev[targetUserId] ?? 1) - 1);
        if (nextCount === 0) {
          const rest = { ...prev };
          delete rest[targetUserId];
          return rest;
        }
        return { ...prev, [targetUserId]: nextCount };
      });
    }
  };

  const toggleSlotInPattern = (
    member: RoomMemberDetail,
    slotId: string,
    mode: 'anyDay' | WeekdayIndex
  ) => {
    const latestMember =
      detailRef.current?.members.find((m) => m.user.id === member.user.id) ?? member;
    const current = latestMember.preference?.trustPattern ?? createEmptyTrustPattern();
    const next: TrustPattern = {
      enabled: true,
      anyDaySlotIds: [...current.anyDaySlotIds],
      weekdaySlots: { ...current.weekdaySlots },
    };

    if (mode === 'anyDay') {
      if (next.anyDaySlotIds.includes(slotId)) {
        next.anyDaySlotIds = next.anyDaySlotIds.filter((id) => id !== slotId);
      } else {
        next.anyDaySlotIds.push(slotId);
      }
    } else {
      const dayList = [...(next.weekdaySlots[mode] ?? [])];
      if (dayList.includes(slotId)) {
        const filtered = dayList.filter((id) => id !== slotId);
        if (filtered.length > 0) next.weekdaySlots[mode] = filtered;
        else delete next.weekdaySlots[mode];
      } else {
        dayList.push(slotId);
        next.weekdaySlots[mode] = dayList;
      }
    }

    void handleTogglePreference(latestMember, { trustPattern: next });
  };

  const effectiveFileSync: FileSyncState = fileSync ?? {
    status: isCloudReady ? 'synced' : 'locked',
    storage: isCloudReady ? 'cloud' : null,
    error: null,
    lastSavedAt: null,
    remoteUpdatedAt: null,
    stayOfflineOptOut: false,
    user: currentUserId
      ? { id: currentUserId, username: '', email: null, displayName: 'Account' }
      : null,
    googleEnabled: false,
  };

  const otherMembers = detail
    ? detail.members.filter((m) => m.user.id !== currentUserId)
    : [];
  const hasInheritanceChanges = hasUnsavedInheritanceChanges(
    otherMembers,
    inheritanceDraft,
    inheritanceBaseline,
    statusInheritanceDraft,
    statusInheritanceBaseline
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/30 dark:bg-black/60"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-[24px] sm:rounded-[28px] bg-gcal-elevated shadow-gcal-popover ring-1 ring-black/[0.04] dark:ring-white/10 overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="rooms-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 pt-4 pb-3 border-b border-gcal-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            {selectedRoomId && (
              <button
                type="button"
                onClick={() => {
                  loadSeqRef.current += 1;
                  setDetailLoading(false);
                  setSelectedRoomId(null);
                  setDetail(null);
                  setExpandedPatternUserId(null);
                  setLocalError(null);
                  setStatusMessage(null);
                  setConfirmDanger(null);
                  setSavingPrefCountByUserId({});
                  prefVersionByUserRef.current.clear();
                  confirmedPrefByUserRef.current.clear();
                }}
                aria-label="Back to all rooms"
                className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            {selectedRoomId ? (
              <RoomIconBadge
                icon={detail?.room.icon ?? selectedRoomSummary?.icon}
                iconColor={detail?.room.iconColor ?? selectedRoomSummary?.iconColor}
                size="sm"
              />
            ) : (
              <Users className="w-5 h-5 text-gcal-blue shrink-0" />
            )}
            <div className="min-w-0">
              <h2
                id="rooms-modal-title"
                className="text-[17px] sm:text-[18px] font-medium text-gcal-text truncate"
              >
                {detail
                  ? detail.room.name
                  : selectedRoomSummary?.name ??
                    (selectedRoomId ? 'Loading room...' : 'Rooms & Clubs')}
              </h2>
              {(detail?.room.description ?? selectedRoomSummary?.description) && (
                <p className="text-[11px] text-gcal-textSubtle truncate">
                  {detail?.room.description ?? selectedRoomSummary?.description}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isCloudReady && (selectedRoomId || lobbyTab === 'rooms') && (
              <button
                type="button"
                disabled={loading || detailLoading}
                onClick={() => {
                  void onRefresh();
                  if (selectedRoomId) void loadRoomDetail(selectedRoomId, true, { force: true });
                }}
                title="Refresh rooms & suggestions"
                aria-label="Refresh rooms"
                className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-4 h-4 ${loading || detailLoading ? 'animate-spin' : ''}`}
                />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Lobby Tabs */}
        {!selectedRoomId && (
          <div className="shrink-0 border-b border-gcal-border bg-gcal-shell/60 overflow-x-auto no-scrollbar">
            <div
              role="tablist"
              aria-label="Rooms and classmate sharing"
              className="px-4 sm:px-5 pt-2 flex gap-1 min-w-max"
            >
              <button
                type="button"
                role="tab"
                id="rooms-lobby-tab-rooms"
                aria-selected={lobbyTab === 'rooms'}
                aria-controls="rooms-lobby-tabpanel-rooms"
                onClick={() => {
                  setLobbyTab('rooms');
                  if (modalBodyRef.current) modalBodyRef.current.scrollTop = 0;
                }}
                className={`px-3 sm:px-3.5 py-2 text-[13px] font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-gcal-blue/40 rounded-t-lg ${
                  lobbyTab === 'rooms'
                    ? 'border-gcal-blue text-gcal-blue'
                    : 'border-transparent text-gcal-textMuted hover:text-gcal-text'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>Rooms</span>
                {sortedSuggestions.length > 0 && (
                  <span className="px-1.5 py-[1px] rounded-full bg-gcal-blue text-gcal-onBlue text-[10px] font-semibold tabular-nums">
                    {sortedSuggestions.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                role="tab"
                id="rooms-lobby-tab-share"
                aria-selected={lobbyTab === 'share'}
                aria-controls="rooms-lobby-tabpanel-share"
                onClick={() => {
                  setLobbyTab('share');
                  if (modalBodyRef.current) modalBodyRef.current.scrollTop = 0;
                }}
                className={`px-3 sm:px-3.5 py-2 text-[13px] font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-gcal-blue/40 rounded-t-lg ${
                  lobbyTab === 'share'
                    ? 'border-gcal-blue text-gcal-blue'
                    : 'border-transparent text-gcal-textMuted hover:text-gcal-text'
                }`}
              >
                <Share2 className="w-3.5 h-3.5" />
                <span>Share with Classmates</span>
              </button>
            </div>
          </div>
        )}

        {/* Body */}
        <div
          ref={modalBodyRef}
          className="flex-1 overflow-y-auto gcal-scroll p-4 sm:p-5 space-y-4"
        >
          {(selectedRoomId || lobbyTab === 'rooms') &&
            (!isCloudReady ? (
            <div className="p-6 rounded-2xl bg-gcal-surfaceAlt/60 border border-gcal-borderLight text-center space-y-3">
              <div className="w-12 h-12 rounded-2xl bg-gcal-blueTint text-gcal-blue flex items-center justify-center mx-auto">
                <Cloud className="w-6 h-6" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h3 className="text-[15px] font-medium text-gcal-text">
                  Sign in to Cloud Sync to use Rooms
                </h3>
                <p className="text-[13px] text-gcal-textMuted leading-relaxed">
                  Rooms let you join a class or study club via code, inherit subjects from
                  members, mute or trust specific classmates, and review suggested classes on
                  your timeline.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenCloudSignIn();
                }}
                className="h-10 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center gap-2 transition-colors"
              >
                <Cloud className="w-4 h-4" />
                <span>Sign in / Create Cloud Account</span>
              </button>
            </div>
          ) : selectedRoomId && !detail ? (
            <div className="space-y-4">
              {/* Room Invite Code Strip */}
              <div className="p-3 sm:p-3.5 rounded-2xl bg-gcal-surfaceAlt/70 border border-gcal-borderLight flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="text-[12px] text-gcal-textMuted font-medium">
                    Room Code:
                  </span>
                  {selectedRoomSummary?.code ? (
                    <code className="px-2.5 py-1 rounded-lg bg-gcal-surface border border-gcal-border font-mono text-[13px] font-semibold tracking-wider text-gcal-text">
                      {selectedRoomSummary.code}
                    </code>
                  ) : (
                    <span className="h-6 w-24 rounded-lg bg-gcal-shell animate-pulse inline-block" />
                  )}
                </div>

                {selectedRoomSummary && (
                  <div className="text-[11px] text-gcal-textSubtle">
                    {selectedRoomSummary.role === 'creator'
                      ? 'You are the room creator · Only you can approve join requests'
                      : `Member · ${selectedRoomSummary.memberCount} members`}
                  </div>
                )}
              </div>

              {displayedError ? (
                <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 text-[12px] text-red-700 dark:text-red-200 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{displayedError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void onRefresh();
                      void loadRoomDetail(selectedRoomId, false, { force: true });
                    }}
                    className="h-8 px-3 rounded-full bg-red-600 text-white text-[12px] font-medium hover:bg-red-700 shrink-0"
                  >
                    Retry
                  </button>
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2 px-1 text-[12px] text-gcal-textMuted">
                    <Loader2 className="w-4 h-4 animate-spin text-gcal-blue shrink-0" />
                    <span>Loading room details…</span>
                  </div>

                  <div className="flex items-center gap-3 border-b border-gcal-border pb-2.5 px-1">
                    <span className="h-4 w-20 rounded bg-gcal-shell animate-pulse" />
                    <span className="h-4 w-24 rounded bg-gcal-shell animate-pulse" />
                    <span className="h-4 w-28 rounded bg-gcal-shell animate-pulse" />
                    <span className="h-4 w-20 rounded bg-gcal-shell animate-pulse" />
                  </div>

                  <div className="space-y-2.5">
                    {[0, 1, 2].map((idx) => (
                      <div
                        key={idx}
                        className="rounded-2xl border border-gcal-borderLight bg-gcal-surface p-3.5 flex items-center justify-between gap-3 animate-pulse"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-8 h-8 rounded-full bg-gcal-shell shrink-0" />
                          <div className="space-y-1.5">
                            <div className="h-3.5 w-32 rounded bg-gcal-shell" />
                            <div className="h-2.5 w-24 rounded bg-gcal-shell" />
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <div className="h-8 w-16 rounded-full bg-gcal-shell" />
                          <div className="h-8 w-16 rounded-full bg-gcal-shell" />
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          ) : detail ? (
            <>
              {/* Room Invite Code Strip */}
              <div className="p-3 sm:p-3.5 rounded-2xl bg-gcal-surfaceAlt/70 border border-gcal-borderLight flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="text-[12px] text-gcal-textMuted font-medium">
                    Room Code:
                  </span>
                  <code className="px-2.5 py-1 rounded-lg bg-gcal-surface border border-gcal-border font-mono text-[13px] font-semibold tracking-wider text-gcal-text">
                    {detail.room.code}
                  </code>
                  <button
                    type="button"
                    onClick={() =>
                      detail.room.code && void handleCopyCode(detail.room.id, detail.room.code)
                    }
                    className="h-7 px-2.5 rounded-full border border-gcal-border bg-gcal-surface hover:bg-gcal-hover text-[11px] font-medium text-gcal-text inline-flex items-center gap-1"
                  >
                    {copiedCodeRoomId === detail.room.id ? (
                      <>
                        <Check className="w-3 h-3 text-gcal-green" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy code</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      detail.room.code &&
                      void handleCopyInviteLink(detail.room.id, detail.room.code)
                    }
                    className="h-7 px-2.5 rounded-full bg-gcal-blueTint hover:bg-gcal-blue/15 text-[11px] font-medium text-gcal-blue inline-flex items-center gap-1 transition-colors"
                  >
                    {copiedLinkRoomId === detail.room.id ? (
                      <>
                        <Check className="w-3 h-3 text-gcal-green" />
                        <span>Link copied</span>
                      </>
                    ) : (
                      <>
                        <Link2 className="w-3 h-3" />
                        <span>Copy invite link</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="text-[11px] text-gcal-textSubtle">
                  {detail.room.role === 'creator'
                    ? 'You are the room creator · Only you can approve join requests'
                    : `Member · ${detail.room.memberCount} members`}
                </div>
              </div>

              {displayedError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 text-[12px] text-red-700 dark:text-red-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{displayedError}</span>
                </div>
              )}

              {statusMessage && (
                <div className="p-3 rounded-xl bg-gcal-greenBg/70 border border-gcal-green/30 text-[12px] text-gcal-text flex items-center gap-2">
                  <Check className="w-4 h-4 text-gcal-green shrink-0" />
                  <span>{statusMessage}</span>
                </div>
              )}

              {/* Room Sub-tabs */}
              <div className="flex items-center gap-1 border-b border-gcal-border overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setDetailTab('subjects')}
                  className={`px-3 sm:px-3.5 py-2 text-[13px] font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    detailTab === 'subjects'
                      ? 'border-gcal-blue text-gcal-blue'
                      : 'border-transparent text-gcal-textMuted hover:text-gcal-text'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {detail.room.onboardingCompleted
                      ? `Inherit (${detail.inheritances.length + (detail.statusInheritances?.length ?? 0)})`
                      : 'Accept & Inherit'}
                  </span>
                  {!detail.room.onboardingCompleted && (
                    <span className="w-2 h-2 rounded-full bg-gcal-blue" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setDetailTab('members')}
                  className={`px-3 sm:px-3.5 py-2 text-[13px] font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    detailTab === 'members'
                      ? 'border-gcal-blue text-gcal-blue'
                      : 'border-transparent text-gcal-textMuted hover:text-gcal-text'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Members ({detail.members.length})</span>
                  {detail.joinRequests.length > 0 && (
                    <span className="px-1.5 py-[1px] rounded-full bg-amber-500 text-white text-[10px] font-semibold">
                      {detail.joinRequests.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setDetailTab('suggestions')}
                  className={`px-3 sm:px-3.5 py-2 text-[13px] font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    detailTab === 'suggestions'
                      ? 'border-gcal-blue text-gcal-blue'
                      : 'border-transparent text-gcal-textMuted hover:text-gcal-text'
                  }`}
                >
                  <CalendarClock className="w-3.5 h-3.5" />
                  <span>Suggestions ({detailRoomSuggestions.length})</span>
                  {detailRoomSuggestions.length > 0 && (
                    <span className="px-1.5 py-[1px] rounded-full bg-gcal-blue text-gcal-onBlue text-[10px] font-semibold">
                      {detailRoomSuggestions.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setDetailTab('settings')}
                  className={`px-3 sm:px-3.5 py-2 text-[13px] font-medium border-b-2 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                    detailTab === 'settings'
                      ? 'border-gcal-blue text-gcal-blue'
                      : 'border-transparent text-gcal-textMuted hover:text-gcal-text'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Room Info</span>
                </button>
              </div>

              {/* TAB 1: SUBJECT INHERITANCE */}
              {detailTab === 'subjects' && (
                <div className="space-y-4">
                  <div className="p-3.5 rounded-2xl bg-gcal-blueTint/35 border border-gcal-blue/25 space-y-1">
                    <div className="text-[13px] font-medium text-gcal-text">
                      {detail.room.onboardingCompleted
                        ? 'Choose which subjects and statuses to inherit'
                        : `Welcome to ${detail.room.name}! Choose subjects & statuses to inherit`}
                    </div>
                    <p className="text-[12px] text-gcal-textMuted leading-relaxed">
                      Pick the member subjects you want to follow, and optionally inherit
                      specific statuses (e.g. Present, Absent, or Off) so synced sessions apply
                      your mapped status instead of defaulting to Pending / Off.
                    </p>
                  </div>

                  {otherMembers.length === 0 ? (
                    <div className="p-6 rounded-2xl border border-dashed border-gcal-border text-center text-[13px] text-gcal-textMuted">
                      No other accepted members in this room yet. Share the room code{' '}
                      <strong className="text-gcal-text">{detail.room.code}</strong> so
                      classmates can request to join!
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {otherMembers.map((member) => {
                        const isMuted = Boolean(member.preference?.isMuted);
                        const isTrusted = !isMuted && Boolean(member.preference?.isTrusted);
                        const isMemberCollapsed = !expandedInheritMemberIds[member.user.id];
                        const selectedSubjCount = member.subjects.filter(
                          (subj) => inheritanceDraft[`${member.user.id}:${subj.id}`]?.selected
                        ).length;
                        const shareableMemberStatuses = (member.statuses ?? []).filter(
                          (st) => !isPendingStatus(st)
                        );
                        const selectedStatusCount = shareableMemberStatuses.filter(
                          (st) =>
                            statusInheritanceDraft[`${member.user.id}:${st.id}`]?.selected
                        ).length;
                        const totalSelectedForMember =
                          selectedSubjCount + selectedStatusCount;
                        return (
                          <div
                            key={member.user.id}
                            className="rounded-2xl border border-gcal-borderLight bg-gcal-surface overflow-hidden"
                          >
                            <CollapsibleCardHeader
                              collapsed={isMemberCollapsed}
                              labelTarget={member.user.displayName}
                              surfaceClass="bg-gcal-shell"
                              onToggle={() =>
                                setExpandedInheritMemberIds((prev) => ({
                                  ...prev,
                                  [member.user.id]: !prev[member.user.id],
                                }))
                              }
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <UserAvatar user={member.user} size="sm" />
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[14px] font-medium text-gcal-text truncate">
                                      {member.user.displayName}
                                    </span>
                                    {member.role === 'creator' && (
                                      <span className="px-1.5 py-0.5 rounded bg-gcal-blueTint text-gcal-blue text-[10px] font-semibold">
                                        Creator
                                      </span>
                                    )}
                                    {isMuted && (
                                      <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-200 text-[10px] font-medium inline-flex items-center gap-1">
                                        <VolumeX className="w-2.5 h-2.5" />
                                        Muted
                                      </span>
                                    )}
                                    {!isMuted && isTrusted && (
                                      <span className="px-1.5 py-0.5 rounded bg-gcal-greenBg text-gcal-green text-[10px] font-medium inline-flex items-center gap-1">
                                        <ShieldCheck className="w-2.5 h-2.5" />
                                        Trusted
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-gcal-textSubtle truncate">
                                    @{member.user.username} · {member.subjects.length} subject
                                    {member.subjects.length === 1 ? '' : 's'}
                                    {totalSelectedForMember > 0
                                      ? ` (${totalSelectedForMember} selected)`
                                      : ''}
                                  </div>
                                </div>
                              </div>
                            </CollapsibleCardHeader>

                            {!isMemberCollapsed && (
                              <div className="px-3.5 pb-3.5 space-y-2.5">
                                {member.subjects.length === 0 ? (
                              <p className="text-[12px] text-gcal-textSubtle pl-1">
                                This member hasn&apos;t synced any subjects yet.
                              </p>
                            ) : (
                              <div className="space-y-1.5">
                                {member.subjects.map((subj) => {
                                  const key = `${member.user.id}:${subj.id}`;
                                  const draft = inheritanceDraft[key] ?? {
                                    selected: false,
                                    localSubjectId: '__NEW__',
                                  };
                                  return (
                                    <div
                                      key={subj.id}
                                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-xl border transition-colors ${
                                        draft.selected
                                          ? 'border-gcal-blue/50 bg-gcal-blueTint/20'
                                          : 'border-gcal-borderLight bg-gcal-shell/50'
                                      }`}
                                    >
                                      <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                                        <input
                                          type="checkbox"
                                          checked={draft.selected}
                                          onChange={(e) => {
                                            const checked = e.target.checked;
                                            draftDirtySeqRef.current += 1;
                                            setInheritanceDraft((prev) => ({
                                              ...prev,
                                              [key]: {
                                                ...draft,
                                                selected: checked,
                                              },
                                            }));
                                          }}
                                          className="w-4 h-4 accent-gcal-blue rounded shrink-0"
                                        />
                                        <span
                                          className="w-3 h-3 rounded-full shrink-0"
                                          style={{ backgroundColor: subj.color }}
                                        />
                                        <span className="text-[13px] font-medium text-gcal-text truncate">
                                          {subj.name}
                                        </span>
                                        {subj.disabled_mode !== 'none' && (
                                          <span className="text-[10px] text-gcal-textSubtle">
                                            (disabled locally)
                                          </span>
                                        )}
                                      </label>

                                      {draft.selected && (
                                        <div className="flex items-center gap-1.5 shrink-0 pl-6 sm:pl-0">
                                          <span className="text-[11px] text-gcal-textMuted">
                                            Map to:
                                          </span>
                                          <select
                                            aria-label={`Local subject for ${subj.name} from ${member.user.displayName}`}
                                            value={draft.localSubjectId}
                                            onChange={(e) => {
                                              const val = e.target.value;
                                              draftDirtySeqRef.current += 1;
                                              setInheritanceDraft((prev) => ({
                                                ...prev,
                                                [key]: { ...draft, localSubjectId: val },
                                              }));
                                            }}
                                            className="h-8 max-w-[190px] px-2 rounded-lg border border-gcal-border bg-gcal-surface text-[12px] text-gcal-text focus:outline-none focus:border-gcal-blue"
                                          >
                                            <option value="__NEW__">
                                              + Create &quot;{subj.name}&quot;
                                            </option>
                                            {localSubjects.map((ls) => (
                                              <option key={ls.id} value={ls.id}>
                                                {ls.name}
                                              </option>
                                            ))}
                                          </select>
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            {shareableMemberStatuses.length > 0 && (
                              <div className="pt-2 border-t border-gcal-borderLight space-y-1.5">
                                <div className="flex items-center justify-between gap-2 px-1">
                                  <span className="text-[11px] font-medium text-gcal-textMuted">
                                    Inherit statuses (optional)
                                  </span>
                                  <span className="text-[10px] text-gcal-textSubtle">
                                    Unchecked defaults to Pending / Off
                                  </span>
                                </div>
                                <div className="space-y-1.5">
                                  {shareableMemberStatuses.map((st) => {
                                    const stKey = `${member.user.id}:${st.id}`;
                                    const stDraft = statusInheritanceDraft[stKey] ?? {
                                      selected: false,
                                      localStatusId: '__NEW__',
                                    };
                                    const catHint = formatStatusCategoryHint(st.category);
                                    const suggestedCreateLabel = pickUniqueStatusLabel(
                                      st.label,
                                      localStatuses,
                                      st.category
                                    );
                                    return (
                                      <div
                                        key={st.id}
                                        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2 rounded-xl border transition-colors ${
                                          stDraft.selected
                                            ? 'border-gcal-blue/50 bg-gcal-blueTint/20'
                                            : 'border-gcal-borderLight bg-gcal-shell/50'
                                        }`}
                                      >
                                        <label className="flex items-center gap-2.5 min-w-0 cursor-pointer flex-1">
                                          <input
                                            type="checkbox"
                                            checked={stDraft.selected}
                                            onChange={(e) => {
                                              const checked = e.target.checked;
                                              draftDirtySeqRef.current += 1;
                                              setStatusInheritanceDraft((prev) => ({
                                                ...prev,
                                                [stKey]: {
                                                  ...stDraft,
                                                  selected: checked,
                                                },
                                              }));
                                            }}
                                            className="w-4 h-4 accent-gcal-blue rounded shrink-0"
                                          />
                                          <span
                                            className="w-3 h-3 rounded-full shrink-0"
                                            style={{ backgroundColor: st.color }}
                                          />
                                          <span className="text-[13px] font-medium text-gcal-text truncate">
                                            {st.label}
                                          </span>
                                          <span className="text-[10px] text-gcal-textSubtle shrink-0">
                                            ({catHint})
                                          </span>
                                        </label>

                                        {stDraft.selected && (
                                          <div className="flex items-center gap-1.5 shrink-0 pl-6 sm:pl-0">
                                            <span className="text-[11px] text-gcal-textMuted">
                                              Map to:
                                            </span>
                                            <select
                                              aria-label={`Local status for ${st.label} from ${member.user.displayName}`}
                                              value={stDraft.localStatusId}
                                              onChange={(e) => {
                                                const val = e.target.value;
                                                draftDirtySeqRef.current += 1;
                                                setStatusInheritanceDraft((prev) => ({
                                                  ...prev,
                                                  [stKey]: { ...stDraft, localStatusId: val },
                                                }));
                                              }}
                                              className="h-8 max-w-[190px] px-2 rounded-lg border border-gcal-border bg-gcal-surface text-[12px] text-gcal-text focus:outline-none focus:border-gcal-blue"
                                            >
                                              <option value="__NEW__">
                                                + Create &quot;{suggestedCreateLabel}&quot;
                                              </option>
                                              {localStatuses.map((ls) => (
                                                <option key={ls.id} value={ls.id}>
                                                  {ls.label} ({formatStatusCategoryHint(ls.category)})
                                                </option>
                                              ))}
                                            </select>
                                          </div>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {otherMembers.length > 0 &&
                    (!detail.room.onboardingCompleted || hasInheritanceChanges) && (
                    <div className="flex items-center justify-end gap-2 pt-2">
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => void handleSaveInheritancesSubmit()}
                        className="h-10 px-5 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center gap-2 transition-colors disabled:opacity-60"
                      >
                        {actionBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Check className="w-4 h-4" />
                        )}
                        <span>
                          {detail.room.onboardingCompleted
                            ? 'Save Inheritance'
                            : 'Accept Room & Save'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 2: MEMBERS, JOIN APPROVALS, MUTE, TRUST & SLOT PATTERNS */}
              {detailTab === 'members' && (
                <div className="space-y-4">
                  {/* Creator-only Join Requests */}
                  {detail.room.role === 'creator' && detail.joinRequests.length > 0 && (
                    <div className="p-3.5 rounded-2xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800/50 space-y-2.5">
                      <div className="flex items-center gap-2 text-[13px] font-medium text-amber-950 dark:text-amber-100">
                        <UserPlus className="w-4 h-4" />
                        <span>
                          Pending Join Requests ({detail.joinRequests.length})
                        </span>
                      </div>
                      <div className="space-y-2">
                        {detail.joinRequests.map((req) => {
                          const rowBusy = busyJoinRequestAction?.userId === req.user.id;
                          const accepting =
                            rowBusy && busyJoinRequestAction?.action === 'accept';
                          const rejecting =
                            rowBusy && busyJoinRequestAction?.action === 'reject';
                          return (
                            <div
                              key={req.user.id}
                              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gcal-surface border border-gcal-borderLight"
                            >
                              <div className="flex items-center gap-2.5 min-w-0">
                                <UserAvatar user={req.user} size="sm" />
                                <div className="min-w-0">
                                  <div className="text-[13px] font-medium text-gcal-text truncate">
                                    {req.user.displayName}
                                  </div>
                                  <div className="text-[11px] text-gcal-textSubtle truncate">
                                    @{req.user.username}
                                  </div>
                                </div>
                              </div>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={async () => {
                                    const roomId = detail.room.id;
                                    setLocalError(null);
                                    setBusyJoinRequestAction({
                                      userId: req.user.id,
                                      action: 'accept',
                                    });
                                    detailMutationSeqRef.current += 1;
                                    try {
                                      await onReviewJoinRequest(
                                        roomId,
                                        req.user.id,
                                        'accept'
                                      );
                                      await loadRoomDetail(roomId, true, { force: true });
                                    } catch (err) {
                                      setLocalError(
                                        err instanceof Error ? err.message : 'Failed to accept.'
                                      );
                                    } finally {
                                      setBusyJoinRequestAction((cur) =>
                                        cur?.userId === req.user.id ? null : cur
                                      );
                                    }
                                  }}
                                  className="h-8 px-3 rounded-full bg-gcal-green text-white text-[12px] font-medium hover:brightness-110 inline-flex items-center gap-1 disabled:opacity-60"
                                >
                                  {accepting ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : (
                                    <Check className="w-3.5 h-3.5" />
                                  )}
                                  <span>{accepting ? 'Accepting...' : 'Accept'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={rowBusy}
                                  onClick={async () => {
                                    const roomId = detail.room.id;
                                    const prevDetail = detailRef.current;
                                    setLocalError(null);
                                    setBusyJoinRequestAction({
                                      userId: req.user.id,
                                      action: 'reject',
                                    });
                                    detailMutationSeqRef.current += 1;
                                    setDetail((prev) => {
                                      if (!prev || prev.room.id !== roomId) return prev;
                                      const existingRejected = prev.rejectedRequests ?? [];
                                      const nextRejected = existingRejected.some(
                                        (jr) => jr.user.id === req.user.id
                                      )
                                        ? existingRejected
                                        : [
                                            {
                                              ...req,
                                              user: { ...req.user, avatarUrl: null },
                                            },
                                            ...existingRejected,
                                          ];
                                      return {
                                        ...prev,
                                        room: {
                                          ...prev.room,
                                          pendingRequestCount: Math.max(
                                            0,
                                            prev.room.pendingRequestCount - 1
                                          ),
                                        },
                                        joinRequests: prev.joinRequests.filter(
                                          (jr) => jr.user.id !== req.user.id
                                        ),
                                        rejectedRequests: nextRejected,
                                      };
                                    });
                                    try {
                                      await onReviewJoinRequest(
                                        roomId,
                                        req.user.id,
                                        'reject'
                                      );
                                    } catch (err) {
                                      if (selectedRoomIdRef.current === roomId && prevDetail) {
                                        setDetail(prevDetail);
                                      }
                                      setLocalError(
                                        err instanceof Error ? err.message : 'Failed to reject.'
                                      );
                                    } finally {
                                      setBusyJoinRequestAction((cur) =>
                                        cur?.userId === req.user.id ? null : cur
                                      );
                                    }
                                  }}
                                  className="h-8 px-3 rounded-full border border-gcal-border text-[12px] text-gcal-textMuted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400 inline-flex items-center gap-1 disabled:opacity-60"
                                >
                                  {rejecting && (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  )}
                                  <span>{rejecting ? 'Rejecting...' : 'Reject'}</span>
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Accepted Members List */}
                  <div className="space-y-2.5">
                    {detail.members.map((member) => {
                      const isSelf = member.user.id === currentUserId;
                      const pref = member.preference;
                      const isMuted = Boolean(pref?.isMuted);
                      const isTrusted = !isMuted && Boolean(pref?.isTrusted);
                      const pattern = pref?.trustPattern ?? createEmptyTrustPattern();
                      const patternCount = countActiveTrustPatternSlots(pattern);
                      const patternOpen = expandedPatternUserId === member.user.id;
                      const isSavingPref = (savingPrefCountByUserId[member.user.id] ?? 0) > 0;

                      return (
                        <div
                          key={member.user.id}
                          className="rounded-2xl border border-gcal-borderLight bg-gcal-surface p-3.5 space-y-3"
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <UserAvatar user={member.user} size="sm" />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[14px] font-medium text-gcal-text truncate">
                                    {member.user.displayName}
                                  </span>
                                  {isSelf && (
                                    <span className="px-1.5 py-0.5 rounded bg-gcal-surfaceAlt text-gcal-textMuted text-[10px] font-medium">
                                      You
                                    </span>
                                  )}
                                  {member.role === 'creator' && (
                                    <span className="px-1.5 py-0.5 rounded bg-gcal-blueTint text-gcal-blue text-[10px] font-semibold">
                                      Creator
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-gcal-textSubtle">
                                  @{member.user.username} · {member.subjects.length} subject
                                  {member.subjects.length === 1 ? '' : 's'}
                                </div>
                              </div>
                            </div>

                            {!isSelf && (
                              <div className="flex items-center gap-1.5 flex-wrap">
                                {isSavingPref && (
                                  <span
                                    aria-live="polite"
                                    className="inline-flex items-center gap-1 text-[11px] text-gcal-textSubtle px-1.5"
                                  >
                                    <Loader2 className="w-3 h-3 animate-spin text-gcal-blue" />
                                    <span>Saving…</span>
                                  </span>
                                )}
                                {/* Mute toggle (mutually exclusive with Trust) */}
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleTogglePreference(
                                      member,
                                      isMuted
                                        ? { isMuted: false }
                                        : { isMuted: true, isTrusted: false }
                                    )
                                  }
                                  title={
                                    isMuted
                                      ? 'Unmute member so their suggestions show in your timeline'
                                      : 'Mute member (turns off Trust and hides their suggestions from your timeline)'
                                  }
                                  className={`h-8 px-3 rounded-full text-[12px] font-medium border inline-flex items-center gap-1.5 transition-colors ${
                                    isMuted
                                      ? 'bg-amber-100 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700/60 text-amber-900 dark:text-amber-200'
                                      : 'bg-gcal-shell border-gcal-border text-gcal-textMuted hover:bg-gcal-hover'
                                  }`}
                                >
                                  {isMuted ? (
                                    <>
                                      <VolumeX className="w-3.5 h-3.5" />
                                      <span>Muted</span>
                                    </>
                                  ) : (
                                    <>
                                      <Volume2 className="w-3.5 h-3.5" />
                                      <span>Mute</span>
                                    </>
                                  )}
                                </button>

                                {/* Trust toggle (mutually exclusive with Mute) */}
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleTogglePreference(
                                      member,
                                      isTrusted
                                        ? { isTrusted: false }
                                        : { isTrusted: true, isMuted: false }
                                    )
                                  }
                                  title={
                                    isTrusted
                                      ? 'Disable auto-accept for this member'
                                      : 'Trust member (turns off Mute and auto-accepts inherited sessions matching your Slot Presets)'
                                  }
                                  className={`h-8 px-3 rounded-full text-[12px] font-medium border inline-flex items-center gap-1.5 transition-colors ${
                                    isTrusted
                                      ? 'bg-gcal-greenBg border-gcal-green/40 text-gcal-green'
                                      : 'bg-gcal-shell border-gcal-border text-gcal-textMuted hover:bg-gcal-hover'
                                  }`}
                                >
                                  {isTrusted ? (
                                    <>
                                      <ShieldCheck className="w-3.5 h-3.5" />
                                      <span>Trusted</span>
                                    </>
                                  ) : (
                                    <>
                                      <Shield className="w-3.5 h-3.5" />
                                      <span>Trust</span>
                                    </>
                                  )}
                                </button>

                                {/* Slot Pattern toggle — available ONLY after member is Trusted and not Muted */}
                                {!isMuted && isTrusted && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedPatternUserId((cur) =>
                                        cur === member.user.id ? null : member.user.id
                                      )
                                    }
                                    className={`h-8 px-3 rounded-full text-[12px] font-medium border inline-flex items-center gap-1.5 transition-colors ${
                                      patternOpen || pattern.enabled
                                        ? 'bg-gcal-blueTint border-gcal-blue/40 text-gcal-blue'
                                        : 'bg-gcal-shell border-gcal-border text-gcal-textMuted hover:bg-gcal-hover'
                                    }`}
                                  >
                                    <CalendarClock className="w-3.5 h-3.5" />
                                    <span>
                                      Pattern
                                      {pattern.enabled && slotTypes.length > 0
                                        ? ` (${patternCount})`
                                        : ''}
                                    </span>
                                  </button>
                                )}

                                {detail.room.role === 'creator' && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const roomId = detail.room.id;
                                      const prevDetail = detailRef.current;
                                      const prevExpanded = expandedPatternUserId;
                                      setLocalError(null);
                                      detailMutationSeqRef.current += 1;
                                      if (expandedPatternUserId === member.user.id) {
                                        setExpandedPatternUserId(null);
                                      }
                                      setDetail((prev) => {
                                        if (!prev || prev.room.id !== roomId) return prev;
                                        const nextInheritances = prev.inheritances.filter(
                                          (i) => i.sourceUserId !== member.user.id
                                        );
                                        const nextStatusInheritances = (
                                          prev.statusInheritances ?? []
                                        ).filter((i) => i.sourceUserId !== member.user.id);
                                        return {
                                          ...prev,
                                          room: {
                                            ...prev.room,
                                            memberCount: Math.max(
                                              1,
                                              prev.room.memberCount - 1
                                            ),
                                            inheritedCount: nextInheritances.length,
                                          },
                                          members: prev.members.filter(
                                            (m) => m.user.id !== member.user.id
                                          ),
                                          inheritances: nextInheritances,
                                          statusInheritances: nextStatusInheritances,
                                        };
                                      });
                                      try {
                                        await onRemoveOrLeave(roomId, member.user.id);
                                      } catch (err) {
                                        if (
                                          selectedRoomIdRef.current === roomId &&
                                          prevDetail
                                        ) {
                                          setDetail(prevDetail);
                                          setExpandedPatternUserId(prevExpanded);
                                        }
                                        setLocalError(
                                          err instanceof Error
                                            ? err.message
                                            : 'Failed to remove member.'
                                        );
                                      }
                                    }}
                                    title={`Remove ${member.user.displayName}`}
                                    aria-label={`Remove ${member.user.displayName}`}
                                    className="w-8 h-8 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60 dark:hover:text-red-400"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}
                          </div>

                          {!isSelf && isMuted && (
                            <div className="px-3 py-2 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/40 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                              <BellOff className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                Muted — changes from {member.user.displayName} will not show on
                                your timeline, even for inherited subjects.
                              </span>
                            </div>
                          )}

                          {!isSelf && !isMuted && isTrusted && pref?.sessionsSinceMs && (
                            <div className="px-3 py-1.5 rounded-xl bg-gcal-greenBg/50 border border-gcal-green/25 text-[11px] text-gcal-green flex items-center gap-1.5">
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                Trusted since{' '}
                                {new Date(pref.sessionsSinceMs).toLocaleString(undefined, {
                                  month: 'short',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}{' '}
                                — older sessions are ignored; new matching sessions auto-accept.
                              </span>
                            </div>
                          )}

                          {!isSelf && !isMuted && isTrusted && slotTypes.length === 0 && (
                            <div className="px-3 py-2 rounded-xl bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200/70 dark:border-amber-800/40 text-[11px] text-amber-900 dark:text-amber-200 flex flex-wrap items-center justify-between gap-2">
                              <span>
                                No Slot Presets created yet — auto-accept only runs when a session
                                matches one of your Slot Presets.
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  onClose();
                                  onOpenSlotTypesSettings();
                                }}
                                className="h-7 px-2.5 rounded-full bg-gcal-blue text-gcal-onBlue text-[11px] font-medium shrink-0"
                              >
                                Create Slot Presets
                              </button>
                            </div>
                          )}

                          {/* Pattern Editor (only after Trusted and not Muted!) */}
                          {!isSelf && !isMuted && isTrusted && patternOpen && (
                            <div className="p-3 rounded-xl bg-gcal-shell border border-gcal-borderLight space-y-3">
                              {slotTypes.length === 0 ? (
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-[12px]">
                                  <p className="text-gcal-textMuted">
                                    Auto-accept and slot patterns require{' '}
                                    <strong className="text-gcal-text">Slot Presets</strong>.
                                    Create at least one Slot Preset in Settings → Slot Types to
                                    match incoming sessions.
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onOpenSlotTypesSettings();
                                    }}
                                    className="h-8 px-3 rounded-full bg-gcal-blueTint text-gcal-blue text-[12px] font-medium shrink-0 self-start sm:self-auto"
                                  >
                                    Create Slot Presets
                                  </button>
                                </div>
                              ) : (
                                <>
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                      <div className="text-[12px] font-medium text-gcal-text">
                                        Trusted Slot Pattern for {member.user.displayName}
                                      </div>
                                      <div className="text-[11px] text-gcal-textSubtle">
                                        {pattern.enabled
                                          ? 'Checked day & slot cells auto-accept; sessions outside them show as suggestions to Accept or Reject.'
                                          : 'Auto-accepting inherited sessions that match any of your Slot Presets (non-matching times remain suggestions).'}
                                      </div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                      {isSavingPref && (
                                        <span className="inline-flex items-center gap-1 text-[11px] text-gcal-textSubtle">
                                          <Loader2 className="w-3 h-3 animate-spin text-gcal-blue" />
                                          <span>Saving…</span>
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void handleTogglePreference(member, {
                                            trustPattern: {
                                              ...pattern,
                                              enabled: !pattern.enabled,
                                            },
                                          })
                                        }
                                        className={`h-8 px-3 rounded-full text-[11px] font-medium border transition-colors ${
                                          pattern.enabled
                                            ? 'bg-gcal-blue text-gcal-onBlue border-gcal-blue'
                                            : 'bg-gcal-surface border-gcal-border text-gcal-text hover:bg-gcal-hover'
                                        }`}
                                      >
                                        {pattern.enabled
                                          ? 'Slot Pattern: ON'
                                          : 'Enable Slot Pattern'}
                                      </button>
                                    </div>
                                  </div>

                                  {pattern.enabled && (
                                    <div className="overflow-x-auto gcal-scroll">
                                      <table className="w-full text-left border-collapse text-[11px]">
                                        <thead>
                                          <tr className="border-b border-gcal-border text-gcal-textSubtle">
                                            <th className="py-1.5 pr-2 font-medium">
                                              Slot Preset
                                            </th>
                                            <th className="py-1.5 px-1.5 text-center font-medium text-gcal-blue">
                                              Any day
                                            </th>
                                            {orderedWeekdays.map((wd) => (
                                              <th
                                                key={wd}
                                                className="py-1.5 px-1 text-center font-medium"
                                              >
                                                {WEEKDAY_LABELS[wd]}
                                              </th>
                                            ))}
                                          </tr>
                                        </thead>
                                        <tbody className="divide-y divide-gcal-borderLight">
                                          {slotTypes.map((slot) => {
                                            const anyDayChecked =
                                              pattern.anyDaySlotIds.includes(slot.id);
                                            return (
                                              <tr key={slot.id}>
                                                <td className="py-2 pr-2">
                                                  <div className="font-medium text-gcal-text truncate max-w-[140px]">
                                                    {slot.name}
                                                  </div>
                                                  <div className="text-[10px] text-gcal-textSubtle tabular-nums">
                                                    {slot.start_time}–{slot.end_time}
                                                  </div>
                                                </td>
                                                <td className="py-2 px-1.5 text-center">
                                                  <input
                                                    type="checkbox"
                                                    aria-label={`Auto-accept ${slot.name} on any day`}
                                                    checked={anyDayChecked}
                                                    onChange={() =>
                                                      toggleSlotInPattern(
                                                        member,
                                                        slot.id,
                                                        'anyDay'
                                                      )
                                                    }
                                                    className="w-4 h-4 accent-gcal-blue rounded cursor-pointer"
                                                  />
                                                </td>
                                                {orderedWeekdays.map((wd) => {
                                                  const dayChecked =
                                                    anyDayChecked ||
                                                    Boolean(
                                                      pattern.weekdaySlots[wd]?.includes(
                                                        slot.id
                                                      )
                                                    );
                                                  return (
                                                    <td
                                                      key={wd}
                                                      className="py-2 px-1 text-center"
                                                    >
                                                      <input
                                                        type="checkbox"
                                                        aria-label={`Auto-accept ${slot.name} on ${WEEKDAY_LABELS[wd]}`}
                                                        checked={dayChecked}
                                                        disabled={anyDayChecked}
                                                        onChange={() =>
                                                          toggleSlotInPattern(
                                                            member,
                                                            slot.id,
                                                            wd
                                                          )
                                                        }
                                                        className={`w-4 h-4 accent-gcal-blue rounded ${
                                                          anyDayChecked
                                                            ? 'opacity-60 cursor-not-allowed'
                                                            : 'cursor-pointer'
                                                        }`}
                                                      />
                                                    </td>
                                                  );
                                                })}
                                              </tr>
                                            );
                                          })}
                                        </tbody>
                                      </table>
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Creator-only Declined Requests */}
                  {detail.room.role === 'creator' &&
                    (detail.rejectedRequests?.length ?? 0) > 0 && (
                      <DeclinedRequestsCard
                        requests={detail.rejectedRequests ?? []}
                        hasMore={detail.rejectedRequestsHasMore}
                        collapsed={declinedRequestsCollapsed}
                        busyAction={busyJoinRequestAction}
                        onToggle={() =>
                          setDeclinedRequestsCollapsed((prev) => !prev)
                        }
                        onAllowReRequest={async (req) => {
                          const roomId = detail.room.id;
                          const prevDetail = detailRef.current;
                          setLocalError(null);
                          setStatusMessage(null);
                          setBusyJoinRequestAction({
                            userId: req.user.id,
                            action: 'allow',
                          });
                          detailMutationSeqRef.current += 1;
                          setDetail((prev) =>
                            prev && prev.room.id === roomId
                              ? {
                                  ...prev,
                                  rejectedRequests: (prev.rejectedRequests ?? []).filter(
                                    (jr) => jr.user.id !== req.user.id
                                  ),
                                }
                              : prev
                          );
                          try {
                            await onRemoveOrLeave(roomId, req.user.id);
                            setStatusMessage(
                              `${req.user.displayName} can request to join again.`
                            );
                          } catch (err) {
                            if (selectedRoomIdRef.current === roomId && prevDetail) {
                              setDetail(prevDetail);
                            }
                            setLocalError(
                              err instanceof Error
                                ? err.message
                                : 'Failed to allow re-request.'
                            );
                          } finally {
                            setBusyJoinRequestAction((cur) =>
                              cur?.userId === req.user.id ? null : cur
                            );
                          }
                        }}
                        onDismiss={async (req) => {
                          const roomId = detail.room.id;
                          const prevDetail = detailRef.current;
                          setLocalError(null);
                          setStatusMessage(null);
                          setBusyJoinRequestAction({
                            userId: req.user.id,
                            action: 'dismiss',
                          });
                          detailMutationSeqRef.current += 1;
                          setDetail((prev) =>
                            prev && prev.room.id === roomId
                              ? {
                                  ...prev,
                                  rejectedRequests: (prev.rejectedRequests ?? []).filter(
                                    (jr) => jr.user.id !== req.user.id
                                  ),
                                }
                              : prev
                          );
                          try {
                            await onReviewJoinRequest(roomId, req.user.id, 'dismiss');
                            setStatusMessage(
                              `${req.user.displayName} was dismissed and remains blocked.`
                            );
                          } catch (err) {
                            if (selectedRoomIdRef.current === roomId && prevDetail) {
                              setDetail(prevDetail);
                            }
                            setLocalError(
                              err instanceof Error
                                ? err.message
                                : 'Failed to dismiss.'
                            );
                          } finally {
                            setBusyJoinRequestAction((cur) =>
                              cur?.userId === req.user.id ? null : cur
                            );
                          }
                        }}
                      />
                    )}
                </div>
              )}

              {/* TAB 3: ROOM PENDING SUGGESTIONS */}
              {detailTab === 'suggestions' && (
                <div className="space-y-3">
                  <div className="text-[12px] text-gcal-textMuted px-1">
                    Sessions and updates shared from members&apos; timelines in{' '}
                    <strong className="font-medium text-gcal-text">
                      {detail.room.name}
                    </strong>{' '}
                    waiting for your review.
                  </div>
                  {detailRoomSuggestions.length === 0 ? (
                    <p className="text-[13px] text-gcal-textSubtle text-center py-6 border border-dashed border-gcal-borderLight rounded-2xl">
                      No pending suggestions from this room right now.
                    </p>
                  ) : (
                    renderSuggestionsList(detailRoomSuggestions, {
                      showRoomName: false,
                    })
                  )}
                </div>
              )}

              {/* TAB 4: ROOM INFO & ADMIN */}
              {detailTab === 'settings' && (
                <div className="space-y-3">
                  {detail.room.role === 'creator' ? (
                    <>
                      {onUpdateRoomAppearance && (
                        <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-surface flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <RoomIconBadge
                              icon={detail.room.icon}
                              iconColor={detail.room.iconColor}
                              size="md"
                            />
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium text-gcal-text">
                                Room symbol &amp; emoji
                              </div>
                              <div className="text-[11px] text-gcal-textSubtle">
                                Choose a Material symbol, built-in emoji, and badge tint
                                visible to all room members.
                              </div>
                            </div>
                          </div>
                          <RoomIconPicker
                            variant="button"
                            buttonLabel={updatingAppearance ? 'Saving...' : 'Change icon'}
                            disabled={updatingAppearance}
                            value={{
                              icon: detail.room.icon ?? null,
                              iconColor: detail.room.iconColor ?? null,
                            }}
                            onChange={async (next) => {
                              const roomId = detail.room.id;
                              setUpdatingAppearance(true);
                              setLocalError(null);
                              detailMutationSeqRef.current += 1;
                              try {
                                const saved = await onUpdateRoomAppearance(roomId, next);
                                setDetail((prev) =>
                                  prev && prev.room.id === roomId
                                    ? {
                                        ...prev,
                                        room: {
                                          ...prev.room,
                                          icon: saved.icon,
                                          iconColor: saved.iconColor,
                                        },
                                      }
                                    : prev
                                );
                              } catch (err) {
                                setLocalError(
                                  err instanceof Error
                                    ? err.message
                                    : 'Failed to update room icon.'
                                );
                              } finally {
                                setUpdatingAppearance(false);
                              }
                            }}
                          />
                        </div>
                      )}

                      <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-surface flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="text-[13px] font-medium text-gcal-text">
                            Regenerate invite code
                          </div>
                          <div className="text-[11px] text-gcal-textSubtle">
                            Invalidates the old invite code so new users must use the new code.
                            Existing members stay in the room.
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={regeneratingCode}
                          onClick={async () => {
                            const roomId = detail.room.id;
                            setRegeneratingCode(true);
                            setLocalError(null);
                            detailMutationSeqRef.current += 1;
                            try {
                              const nextCode = await onRegenerateCode(roomId);
                              setStatusMessage(`New room code generated: ${nextCode}`);
                              setDetail((prev) =>
                                prev && prev.room.id === roomId
                                  ? { ...prev, room: { ...prev.room, code: nextCode } }
                                  : prev
                              );
                            } catch (err) {
                              setLocalError(
                                err instanceof Error
                                  ? err.message
                                  : 'Failed to regenerate room code.'
                              );
                            } finally {
                              setRegeneratingCode(false);
                            }
                          }}
                          className="h-9 px-4 rounded-full border border-gcal-border bg-gcal-shell hover:bg-gcal-hover text-[12px] font-medium text-gcal-text inline-flex items-center gap-1.5 shrink-0 disabled:opacity-60"
                        >
                          {regeneratingCode ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <KeyRound className="w-3.5 h-3.5" />
                          )}
                          <span>{regeneratingCode ? 'Generating...' : 'Regenerate code'}</span>
                        </button>
                      </div>

                      <div className="p-4 rounded-2xl border border-red-200 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/25 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div>
                          <div className="text-[13px] font-medium text-red-700 dark:text-red-300">
                            Delete room
                          </div>
                          <div className="text-[11px] text-gcal-textSubtle">
                            Permanently deletes this room for all members. Logged sessions already
                            on timelines remain untouched.
                          </div>
                        </div>
                        {confirmDanger === 'delete' ? (
                          <div className="flex items-center gap-2 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmDanger(null)}
                              className="h-8 px-3 rounded-full border border-gcal-border text-[12px] text-gcal-textMuted"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={async () => {
                                setActionBusy(true);
                                try {
                                  await onDeleteRoom(detail.room.id);
                                  setSelectedRoomId(null);
                                  setDetail(null);
                                  setConfirmDanger(null);
                                  setStatusMessage(`Deleted room "${detail.room.name}".`);
                                } catch (err) {
                                  setLocalError(
                                    err instanceof Error
                                      ? err.message
                                      : 'Failed to delete room.'
                                  );
                                } finally {
                                  setActionBusy(false);
                                }
                              }}
                              className="h-8 px-3.5 rounded-full bg-red-600 text-white text-[12px] font-medium hover:bg-red-700 inline-flex items-center gap-1.5 disabled:opacity-60"
                            >
                              {actionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              <span>{actionBusy ? 'Deleting...' : 'Confirm delete'}</span>
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDanger('delete')}
                            className="h-9 px-4 rounded-full border border-red-300 dark:border-red-800 text-red-600 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/60 text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete room</span>
                          </button>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="p-4 rounded-2xl border border-gcal-borderLight bg-gcal-surface flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <div className="text-[13px] font-medium text-gcal-text">
                          Leave room
                        </div>
                        <div className="text-[11px] text-gcal-textSubtle">
                          Stops sharing &amp; removes room inheritance rules. Previously accepted
                          sessions stay in your attendance log.
                        </div>
                      </div>
                      {confirmDanger === 'leave' ? (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => setConfirmDanger(null)}
                            className="h-8 px-3 rounded-full border border-gcal-border text-[12px] text-gcal-textMuted"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={actionBusy || !currentUserId}
                            onClick={async () => {
                              if (!currentUserId) return;
                              setActionBusy(true);
                              try {
                                await onRemoveOrLeave(detail.room.id, currentUserId);
                                setSelectedRoomId(null);
                                setDetail(null);
                                setConfirmDanger(null);
                                setStatusMessage(`Left room "${detail.room.name}".`);
                              } catch (err) {
                                setLocalError(
                                  err instanceof Error ? err.message : 'Failed to leave room.'
                                );
                              } finally {
                                setActionBusy(false);
                              }
                            }}
                            className="h-8 px-3.5 rounded-full bg-red-600 text-white text-[12px] font-medium hover:bg-red-700 inline-flex items-center gap-1.5 disabled:opacity-60"
                          >
                            {actionBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            <span>{actionBusy ? 'Leaving...' : 'Confirm leave'}</span>
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDanger('leave')}
                          className="h-9 px-4 rounded-full border border-gcal-border text-gcal-text hover:bg-gcal-hover text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>Leave room</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            /* LOBBY VIEW */
            <div
              id="rooms-lobby-tabpanel-rooms"
              role="tabpanel"
              aria-labelledby="rooms-lobby-tab-rooms"
              className="space-y-4"
            >
              {displayedError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800/60 text-[12px] text-red-700 dark:text-red-200 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{displayedError}</span>
                </div>
              )}

              {statusMessage && (
                <div className="p-3 rounded-xl bg-gcal-greenBg/70 border border-gcal-green/30 text-[12px] text-gcal-text flex items-center gap-2">
                  <Check className="w-4 h-4 text-gcal-green shrink-0" />
                  <span>{statusMessage}</span>
                </div>
              )}

              {isCloudReady && (
                <PushNotificationsControl
                  isCloudAuthenticated={isCloudReady}
                  variant="compact"
                />
              )}

              {/* Pending Suggestions from Members' Timelines */}
              {sortedSuggestions.length > 0 && (
                <div className="rounded-2xl bg-gcal-blueTint/25 border border-gcal-blue/25 overflow-hidden">
                  <CollapsibleCardHeader
                    collapsed={suggestionsCollapsed}
                    labelTarget="pending suggestions"
                    buttonClassName="p-3.5 sm:p-4 hover:bg-gcal-blueTint/35"
                    onToggle={() => setSuggestionsCollapsed((prev) => !prev)}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <CalendarClock className="w-4 h-4 text-gcal-blue shrink-0" />
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-gcal-text">
                          Pending Suggestions ({sortedSuggestions.length})
                        </div>
                        <div className="text-[11px] text-gcal-textMuted truncate">
                          Sessions from members&apos; timelines waiting for your review
                        </div>
                      </div>
                    </div>
                  </CollapsibleCardHeader>
                  {!suggestionsCollapsed && (
                    <div className="px-3.5 pb-3.5 sm:px-4 sm:pb-4">
                      {renderSuggestionsList(sortedSuggestions, {
                        showRoomName: true,
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Join or Create Room Card */}
              <div className="p-3.5 sm:p-4 rounded-2xl bg-gcal-surfaceAlt/70 border border-gcal-borderLight space-y-3">
                <div
                  role="tablist"
                  className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-gcal-shell border border-gcal-borderLight"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={lobbyAction === 'join'}
                    onClick={() => {
                      setLobbyAction('join');
                      setLocalError(null);
                    }}
                    className={`h-9 sm:h-8 rounded-lg text-[13px] font-medium transition-colors ${
                      lobbyAction === 'join'
                        ? 'bg-gcal-surface text-gcal-text shadow-xs'
                        : 'text-gcal-textMuted hover:text-gcal-text'
                    }`}
                  >
                    Join via Code
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={lobbyAction === 'create'}
                    onClick={() => {
                      setLobbyAction('create');
                      setLocalError(null);
                    }}
                    className={`h-9 sm:h-8 rounded-lg text-[13px] font-medium transition-colors ${
                      lobbyAction === 'create'
                        ? 'bg-gcal-surface text-gcal-text shadow-xs'
                        : 'text-gcal-textMuted hover:text-gcal-text'
                    }`}
                  >
                    Create Room
                  </button>
                </div>

                {lobbyAction === 'join' ? (
                  <form onSubmit={(e) => void handleJoinSubmit(e)} className="space-y-2.5">
                    <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-2">
                      <input
                        type="text"
                        value={joinCode}
                        onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                        placeholder="Enter room code or invite link (e.g. ABCD-EFGH)"
                        disabled={actionBusy}
                        className="w-full sm:w-auto sm:flex-1 h-11 sm:h-10 px-3.5 sm:px-3 rounded-xl border border-gcal-border bg-gcal-surface font-mono text-[14px] sm:text-[13px] uppercase tracking-wider placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-gcal-textSubtle text-gcal-text focus:outline-none focus:border-gcal-blue"
                      />
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="w-full sm:w-auto h-11 sm:h-10 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60"
                      >
                        {actionBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <UserCheck className="w-4 h-4" />
                        )}
                        <span>{actionBusy ? 'Requesting...' : 'Request to join'}</span>
                      </button>
                    </div>
                    <p className="text-[11px] leading-relaxed text-gcal-textSubtle">
                      Only the room creator can approve join requests. Once accepted, your
                      synced subjects and sessions are shared with room members.
                    </p>
                  </form>
                ) : (
                  <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-2">
                      <div className="flex items-center gap-2">
                        <RoomIconPicker
                          value={createAppearance}
                          onChange={setCreateAppearance}
                          disabled={actionBusy}
                        />
                        <input
                          type="text"
                          value={createName}
                          onChange={(e) => setCreateName(e.target.value)}
                          placeholder="Room / club name (e.g. Sem 6 CSE-A)"
                          disabled={actionBusy}
                          className="min-w-0 flex-1 h-11 sm:h-10 px-3.5 sm:px-3 rounded-xl border border-gcal-border bg-gcal-surface text-[14px] sm:text-[13px] placeholder:text-gcal-textSubtle text-gcal-text focus:outline-none focus:border-gcal-blue"
                        />
                      </div>
                      <input
                        type="text"
                        value={createDesc}
                        onChange={(e) => setCreateDesc(e.target.value)}
                        placeholder="Short description (optional)"
                        disabled={actionBusy}
                        className="w-full h-11 sm:h-10 px-3.5 sm:px-3 rounded-xl border border-gcal-border bg-gcal-surface text-[14px] sm:text-[13px] placeholder:text-gcal-textSubtle text-gcal-text focus:outline-none focus:border-gcal-blue"
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                      <button
                        type="submit"
                        disabled={actionBusy}
                        className="w-full sm:w-auto sm:order-2 h-11 sm:h-9 px-4 rounded-full bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[13px] font-medium inline-flex items-center justify-center gap-1.5 shrink-0 disabled:opacity-60"
                      >
                        {actionBusy ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <Plus className="w-4 h-4" />
                        )}
                        <span>{actionBusy ? 'Creating...' : 'Create room'}</span>
                      </button>
                      <p className="sm:order-1 text-[11px] leading-relaxed text-gcal-textSubtle">
                        Generates an invite code. Accepted members can see each other&apos;s
                        subjects &amp; timetable sessions.
                      </p>
                    </div>
                  </form>
                )}
              </div>

              {/* Accepted Rooms */}
              <div className="space-y-2">
                <div className="text-[12px] font-medium text-gcal-textMuted px-1">
                  Your Rooms ({rooms.length})
                </div>
                {rooms.length === 0 ? (
                  <p className="text-[13px] text-gcal-textSubtle text-center py-6 border border-dashed border-gcal-borderLight rounded-2xl">
                    You aren&apos;t in any rooms yet. Create one or join with an invite code
                    above.
                  </p>
                ) : (
                  rooms.map((room) => (
                    <div
                      key={room.id}
                      onClick={() => handleSelectRoom(room.id)}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          handleSelectRoom(room.id);
                        }
                      }}
                      className="p-3.5 rounded-2xl border border-gcal-borderLight bg-gcal-surface hover:bg-gcal-hover/50 transition-colors cursor-pointer flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1 flex items-center gap-3">
                        <RoomIconBadge
                          icon={room.icon}
                          iconColor={room.iconColor}
                          size="md"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[14px] font-medium text-gcal-text truncate">
                              {room.name}
                            </span>
                          {room.role === 'creator' && (
                            <span className="px-1.5 py-0.5 rounded bg-gcal-blueTint text-gcal-blue text-[10px] font-semibold">
                              Creator
                            </span>
                          )}
                          {!room.onboardingCompleted && (
                            <span className="px-2 py-0.5 rounded-full bg-gcal-blue text-gcal-onBlue text-[10px] font-medium">
                              Setup subjects
                            </span>
                          )}
                          {room.pendingRequestCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white text-[10px] font-semibold">
                              {room.pendingRequestCount} join request
                              {room.pendingRequestCount === 1 ? '' : 's'}
                            </span>
                          )}
                          {(suggestionCountByRoomId.get(room.id) ?? 0) > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-gcal-blueTint text-gcal-blue text-[10px] font-semibold">
                              {suggestionCountByRoomId.get(room.id)} suggestion
                              {suggestionCountByRoomId.get(room.id) === 1 ? '' : 's'}
                            </span>
                          )}
                        </div>
                        <div className="text-[12px] text-gcal-textMuted flex items-center gap-2 flex-wrap">
                          <span>
                            {room.memberCount} member{room.memberCount === 1 ? '' : 's'}
                          </span>
                          <span>·</span>
                          <span>{room.inheritedCount} inherited subjects</span>
                          {room.code && (
                            <>
                              <span>·</span>
                              <span className="font-mono text-[11px]">{room.code}</span>
                            </>
                          )}
                        </div>
                        </div>
                      </div>
                      <span className="text-[12px] font-medium text-gcal-blue shrink-0">
                        Open →
                      </span>
                    </div>
                  ))
                )}
              </div>

              {/* Pending Join Requests Sent */}
              {pendingRooms.length > 0 && (
                <div className="space-y-2 pt-1">
                  <div className="text-[12px] font-medium text-gcal-textMuted px-1">
                    Waiting for Creator Approval ({pendingRooms.length})
                  </div>
                  {pendingRooms.map((room) => (
                    <div
                      key={room.id}
                      className="px-3.5 py-2.5 rounded-xl border border-gcal-borderLight bg-gcal-shell/60 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex items-center gap-2.5">
                        <RoomIconBadge
                          icon={room.icon}
                          iconColor={room.iconColor}
                          size="sm"
                        />
                        <div className="min-w-0">
                          <div className="text-[13px] font-medium text-gcal-text truncate">
                            {room.name}
                          </div>
                          <div className="text-[11px] text-gcal-textSubtle">
                            Pending approval from room creator
                          </div>
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-200 text-[11px] font-medium shrink-0">
                        Pending
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}

          {/* SHARE WITH CLASSMATES TAB */}
          <div
            id="rooms-lobby-tabpanel-share"
            role="tabpanel"
            aria-labelledby="rooms-lobby-tab-share"
            hidden={Boolean(selectedRoomId) || lobbyTab !== 'share'}
            className={Boolean(selectedRoomId) || lobbyTab !== 'share' ? 'hidden' : 'space-y-3'}
          >
            <ShareSetupSection
              open={open}
              active={open && !selectedRoomId && lobbyTab === 'share'}
              embedded
              fileSync={effectiveFileSync}
              subjects={localSubjects}
              statuses={localStatuses}
              slotTypes={slotTypes}
              semesters={semesters}
              activeSemesterId={activeSemesterId}
              sessions={sessions}
              settings={settings}
              onCloseModal={onClose}
              onOpenSyncModal={onOpenCloudSignIn}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

