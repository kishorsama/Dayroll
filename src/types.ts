export type StatusCategory = 'ATTENDED' | 'HELD_NOT_ATTENDED' | 'EXCLUDED';

export type DisabledMode = 'none' | 'all' | 'from_date';

export type WeightingMode = 'FIXED' | 'PER_HOUR';

export type RecurrenceFrequency = 'DAILY' | 'WEEKLY' | 'MONTHLY';

export type RecurrenceMonthlyMode = 'DAY_OF_MONTH' | 'ORDINAL_WEEKDAY';

export type RecurrenceEndType = 'NEVER' | 'DATE' | 'COUNT';

export interface RecurrenceRule {
  frequency: RecurrenceFrequency;
  interval: number;
  weekdays?: number[];
  monthlyMode?: RecurrenceMonthlyMode;
  endType: RecurrenceEndType;
  endDate?: string;
  count?: number;
}

export interface Subject {
  id: string;
  name: string;
  color: string;
  semester_id?: string | null; // null/undefined = shared across all semesters
  disabled_mode: DisabledMode;
  disabled_from: string | null; // YYYY-MM-DD when disabled_mode === 'from_date'
  created_at: number;
}

export interface Status {
  id: string;
  label: string;
  category: StatusCategory;
  color: string;
  sort_order?: number;
  created_at: number;
}

export interface SlotType {
  id: string;
  name: string;
  start_time: string; // HH:mm
  end_time: string; // HH:mm
  weighting_mode: WeightingMode;
  default_duration_hours: number;
  created_at: number;
}

export interface SessionRoomSource {
  userId: string;
  username: string;
  displayName: string;
  roomName: string;
}

export interface Session {
  id: string;
  date: string; // YYYY-MM-DD
  start_time: string; // HH:mm
  end_time: string; // HH:mm
  slot_type_id?: string | null;
  subject_id: string;
  status_id: string;
  points: number;
  note?: string;
  room_source?: SessionRoomSource | null;
  recurrence_id?: string | null;
  recurrence_rule?: RecurrenceRule | null;
  created_at: number;
  updated_at: number;
}

export interface Semester {
  id: string;
  name: string;
  start_date: string; // YYYY-MM-DD (inclusive)
  end_date: string; // YYYY-MM-DD (inclusive)
  created_at: number;
}

export interface AppSettings {
  id: 'default';
  timeline_start_hour: number;
  timeline_end_hour: number;
  target_percentage: number;
  week_starts_on: 0 | 1;
  active_semester_id?: string | null;
}

export type ViewMode = 'grid' | 'month' | 'dashboard';

export interface BackupPayloadV1 {
  version: 1;
  exported_at: string;
  subjects: Subject[];
  statuses: Status[];
  slotTypes: SlotType[];
  sessions: Session[];
  semesters?: Semester[];
  settings?: AppSettings;
}

export type WeekdayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface TrustPattern {
  enabled: boolean;
  anyDaySlotIds: string[];
  weekdaySlots: Partial<Record<WeekdayIndex, string[]>>;
}

export type RoomRole = 'creator' | 'member';

export type RoomMemberStatus = 'pending' | 'accepted' | 'rejected' | 'blocked';

export interface RoomUserProfile {
  id: string;
  username: string;
  displayName: string;
  avatarUrl?: string | null;
}

export interface RoomSummary {
  id: string;
  name: string;
  description: string | null;
  icon?: string | null;
  iconColor?: string | null;
  code: string | null;
  creatorId: string;
  role: RoomRole;
  membershipStatus: RoomMemberStatus;
  onboardingCompleted: boolean;
  memberCount: number;
  pendingRequestCount: number;
  inheritedCount: number;
  joinedAt: string;
  createdAt: string;
}

export interface RoomInvitePreview {
  room: {
    id: string | null;
    name: string;
    description: string | null;
    icon?: string | null;
    iconColor?: string | null;
    code: string;
    memberCount: number;
  };
  inviter: {
    displayName: string;
    username: string;
    avatarUrl?: string | null;
  };
  viewer: {
    authenticated: boolean;
    membershipStatus: 'none' | RoomMemberStatus;
    googleEnabled: boolean;
  };
}

export interface RoomSharedSubject {
  id: string;
  name: string;
  color: string;
  disabled_mode: DisabledMode;
}

export interface RoomSharedStatus {
  id: string;
  label: string;
  category: StatusCategory;
  color: string;
}

export interface RoomMemberPreference {
  targetUserId: string;
  isMuted: boolean;
  isTrusted: boolean;
  trustPattern: TrustPattern;
  sessionsSinceMs?: number | null;
}

export interface RoomSubjectInheritance {
  id: string;
  sourceUserId: string;
  sourceSubjectId: string;
  sourceSubjectName: string;
  localSubjectId: string;
}

export interface RoomStatusInheritance {
  id: string;
  sourceUserId: string;
  sourceStatusId: string;
  sourceStatusLabel: string;
  localStatusId: string;
}

export interface RoomMemberDetail {
  user: RoomUserProfile;
  role: RoomRole;
  joinedAt: string;
  acceptedAt: string | null;
  subjects: RoomSharedSubject[];
  statuses?: RoomSharedStatus[];
  preference: RoomMemberPreference | null;
}

export interface RoomJoinRequest {
  user: RoomUserProfile;
  requestedAt: string;
}

export interface RoomDetail {
  room: RoomSummary;
  members: RoomMemberDetail[];
  joinRequests: RoomJoinRequest[];
  rejectedRequests?: RoomJoinRequest[];
  rejectedRequestsHasMore?: boolean;
  inheritances: RoomSubjectInheritance[];
  statusInheritances?: RoomStatusInheritance[];
}

export type RoomSuggestionKind = 'new' | 'update' | 'delete';

export interface RoomSuggestion {
  key: string;
  kind: RoomSuggestionKind;
  roomId: string;
  roomName: string;
  sourceUser: RoomUserProfile;
  sourceSessionId: string;
  viewerSessionId?: string | null;
  date: string;
  start_time: string;
  end_time: string;
  points: number;
  note?: string;
  sourceSubjectId: string;
  sourceSubjectName: string;
  localSubjectId: string;
  sourceStatusId?: string;
  sourceStatusLabel: string;
  sourceStatusCategory: StatusCategory;
  sourceStatusColor?: string;
  localStatusId?: string | null;
  isExcluded: boolean;
  fingerprint: string;
  previousFingerprint?: string;
  autoAccepted?: boolean;
  isTrusted: boolean;
  trustPattern: TrustPattern | null;
  sourceUpdatedAt: number;
}

export interface SuggestionStack {
  id: string;
  date: string;
  startMinutes: number;
  endMinutes: number;
  items: RoomSuggestion[];
}

export type ShareTtlHours = 24 | 168 | 720;

export interface ShareSubject {
  id: string;
  name: string;
  color: string;
  semester_id?: string | null;
}

export interface ShareStatus {
  id: string;
  label: string;
  category: StatusCategory;
  color: string;
  sort_order?: number;
}

export interface ShareSlotType {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  weighting_mode: WeightingMode;
  default_duration_hours: number;
}

export interface ShareSemester {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
}

export type ShareSettingsPatch = Partial<
  Pick<
    AppSettings,
    | 'timeline_start_hour'
    | 'timeline_end_hour'
    | 'target_percentage'
    | 'week_starts_on'
    | 'active_semester_id'
  >
>;

export interface ShareTimetableSession {
  date: string;
  start_time: string;
  end_time: string;
  subject_id: string;
  slot_type_id?: string | null;
  points: number;
  recurrence_id?: string | null;
}

export interface ShareTimetable {
  seriesMeta: Record<string, RecurrenceRule>;
  sessions: ShareTimetableSession[];
}

export interface SharePayloadV1 {
  version: 1;
  title?: string;
  description?: string;
  subjects?: ShareSubject[];
  statuses?: ShareStatus[];
  slotTypes?: ShareSlotType[];
  semesters?: ShareSemester[];
  settings?: ShareSettingsPatch;
  timetable?: ShareTimetable;
}

export interface SharePayloadCounts {
  subjects: number;
  statuses: number;
  slotTypes: number;
  semesters: number;
  settings: number;
  timetableSessions: number;
  timetableSeries: number;
}

export interface ActiveShareSummary {
  code: string;
  title: string | null;
  description: string | null;
  createdAt: string;
  expiresAt: string;
  counts: SharePayloadCounts;
  payload: SharePayloadV1;
}

export interface PublicSharePreview {
  share: {
    code: string;
    title: string | null;
    description: string | null;
    createdAt: string;
    expiresAt: string;
    counts: SharePayloadCounts;
    payload: SharePayloadV1;
  };
  sender: {
    displayName: string;
    username: string;
    avatarUrl?: string | null;
  };
  viewer: {
    authenticated: boolean;
    googleEnabled: boolean;
    isSelf: boolean;
  };
}



