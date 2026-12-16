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

