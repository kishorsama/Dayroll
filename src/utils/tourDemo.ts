import type {
  AppSettings,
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
  type AttendanceSummary,
  type DailyAttendanceStats,
  type SemesterSummaryItem,
} from './attendance';
import { addDays, formatLocalDate, parseLocalDate } from './time';

export interface TourDemoRawState {
  subjects: Subject[];
  statuses: Status[];
  slotTypes: SlotType[];
  sessions: Session[];
  semesters: Semester[];
  activeSemesterId: string | null;
  settings: AppSettings;
}

export interface TourDemoData extends TourDemoRawState {
  visibleSubjects: Subject[];
  activeSemester: Semester | null;
  summary: AttendanceSummary;
  semesterSummaries: SemesterSummaryItem[];
  dailyStatsMap: Map<string, DailyAttendanceStats>;
  sessionsByDate: Map<string, Session[]>;
  subjectMap: Map<string, Subject>;
  statusMap: Map<string, Status>;
  slotTypeMap: Map<string, SlotType>;
}

/**
 * Creates an isolated, in-memory demo seed anchored to the currently visible week
 * so interactive tour actions never touch IndexedDB or trigger file/cloud sync.
 */
export function createInitialTourDemoSeed({
  weekDates,
  todayStr,
  targetPercentage,
  weekStartsOn,
  timelineStartHour,
  timelineEndHour,
}: {
  weekDates: Date[];
  todayStr: string;
  targetPercentage: number;
  weekStartsOn: 0 | 1;
  timelineStartHour: number;
  timelineEndHour: number;
}): TourDemoRawState {
  const baseTime = 1700000000000;
  const todayDate = parseLocalDate(todayStr);

  const semester: Semester = {
    id: 'tour-demo-sem',
    name: 'Sem 4 (Demo)',
    start_date: formatLocalDate(addDays(todayDate, -30)),
    end_date: formatLocalDate(addDays(todayDate, 90)),
    created_at: baseTime,
  };

  const subjects: Subject[] = [
    {
      id: 'tour-subj-dbms',
      name: 'DBMS',
      color: '#1a73e8',
      semester_id: semester.id,
      disabled_mode: 'none',
      disabled_from: null,
      created_at: baseTime + 1,
    },
    {
      id: 'tour-subj-dbms-lab',
      name: 'DBMS Lab',
      color: '#3949ab',
      semester_id: semester.id,
      disabled_mode: 'none',
      disabled_from: null,
      created_at: baseTime + 2,
    },
    {
      id: 'tour-subj-ml',
      name: 'ML',
      color: '#fb8c00',
      semester_id: semester.id,
      disabled_mode: 'none',
      disabled_from: null,
      created_at: baseTime + 3,
    },
    {
      id: 'tour-subj-iot',
      name: 'IOT',
      color: '#0097a7',
      semester_id: semester.id,
      disabled_mode: 'none',
      disabled_from: null,
      created_at: baseTime + 4,
    },
  ];

  const statuses: Status[] = [
    {
      id: 'tour-status-present',
      label: 'Present',
      category: 'ATTENDED',
      color: '#1e8e3e',
      created_at: baseTime + 1,
    },
    {
      id: 'tour-status-absent',
      label: 'Absent',
      category: 'HELD_NOT_ATTENDED',
      color: '#d93025',
      created_at: baseTime + 2,
    },
    {
      id: 'tour-status-off',
      label: 'Off',
      category: 'EXCLUDED',
      color: '#5f6368',
      created_at: baseTime + 3,
    },
  ];

  const slotTypes: SlotType[] = [
    {
      id: 'tour-slot-lab',
      name: 'Lab',
      start_time: '08:15',
      end_time: '10:15',
      weighting_mode: 'FIXED',
      default_duration_hours: 2,
      created_at: baseTime + 1,
    },
    {
      id: 'tour-slot-lec1',
      name: 'Lecture 1',
      start_time: '10:30',
      end_time: '11:30',
      weighting_mode: 'PER_HOUR',
      default_duration_hours: 1,
      created_at: baseTime + 2,
    },
    {
      id: 'tour-slot-lec2',
      name: 'Lecture 2',
      start_time: '11:30',
      end_time: '12:30',
      weighting_mode: 'PER_HOUR',
      default_duration_hours: 1,
      created_at: baseTime + 3,
    },
  ];

  const weekStrs =
    weekDates.length >= 5
      ? weekDates.map((d) => formatLocalDate(d))
      : Array.from({ length: 7 }, (_, i) => formatLocalDate(addDays(todayDate, i - 3)));

  const focusDate = weekStrs.includes(todayStr) ? todayStr : weekStrs[2] ?? weekStrs[0];
  const weekdayCandidates = weekStrs.slice(1, 6).filter((d) => d !== focusDate);
  const allOtherDays = weekStrs.filter((d) => d !== focusDate);
  const otherDays = [
    ...weekdayCandidates,
    ...allOtherDays.filter((d) => !weekdayCandidates.includes(d)),
  ];

  const d1 = otherDays[0] ?? focusDate;
  const d2 = otherDays[1] ?? focusDate;
  const d3 = otherDays[2] ?? focusDate;
  const d4 = otherDays[3] ?? focusDate;

  const rawSessions: Array<{
    date: string;
    start_time: string;
    end_time: string;
    slot_type_id: string | null;
    subject_id: string;
    status_id: string;
    points: number;
  }> = [
    {
      date: focusDate,
      start_time: '08:15',
      end_time: '10:15',
      slot_type_id: 'tour-slot-lab',
      subject_id: 'tour-subj-dbms-lab',
      status_id: 'tour-status-present',
      points: 1,
    },
    {
      date: focusDate,
      start_time: '10:30',
      end_time: '11:30',
      slot_type_id: 'tour-slot-lec1',
      subject_id: 'tour-subj-ml',
      status_id: 'tour-status-present',
      points: 1,
    },
    {
      date: focusDate,
      start_time: '11:30',
      end_time: '12:30',
      slot_type_id: 'tour-slot-lec2',
      subject_id: 'tour-subj-iot',
      status_id: 'tour-status-absent',
      points: 1,
    },
    {
      date: d1,
      start_time: '08:15',
      end_time: '10:15',
      slot_type_id: 'tour-slot-lab',
      subject_id: 'tour-subj-dbms-lab',
      status_id: 'tour-status-present',
      points: 1,
    },
    {
      date: d1,
      start_time: '10:30',
      end_time: '11:30',
      slot_type_id: 'tour-slot-lec1',
      subject_id: 'tour-subj-dbms',
      status_id: 'tour-status-present',
      points: 1,
    },
    {
      date: d1,
      start_time: '11:30',
      end_time: '12:30',
      slot_type_id: 'tour-slot-lec2',
      subject_id: 'tour-subj-ml',
      status_id: 'tour-status-off',
      points: 1,
    },
    {
      date: d2,
      start_time: '10:30',
      end_time: '12:30',
      slot_type_id: null,
      subject_id: 'tour-subj-dbms',
      status_id: 'tour-status-present',
      points: 2,
    },
    {
      date: d2,
      start_time: '14:00',
      end_time: '15:00',
      slot_type_id: null,
      subject_id: 'tour-subj-iot',
      status_id: 'tour-status-present',
      points: 1,
    },
    {
      date: d3,
      start_time: '10:30',
      end_time: '11:30',
      slot_type_id: 'tour-slot-lec1',
      subject_id: 'tour-subj-ml',
      status_id: 'tour-status-absent',
      points: 1,
    },
    {
      date: d3,
      start_time: '11:30',
      end_time: '12:30',
      slot_type_id: 'tour-slot-lec2',
      subject_id: 'tour-subj-dbms',
      status_id: 'tour-status-present',
      points: 1,
    },
    {
      date: d4,
      start_time: '10:30',
      end_time: '11:30',
      slot_type_id: 'tour-slot-lec1',
      subject_id: 'tour-subj-iot',
      status_id: 'tour-status-present',
      points: 1,
    },
    {
      date: d4,
      start_time: '11:30',
      end_time: '12:30',
      slot_type_id: 'tour-slot-lec2',
      subject_id: 'tour-subj-ml',
      status_id: 'tour-status-present',
      points: 1,
    },
  ];

  const sessions: Session[] = rawSessions.map((item, idx) => ({
    id: `tour-session-${idx + 1}`,
    date: item.date,
    start_time: item.start_time,
    end_time: item.end_time,
    slot_type_id: item.slot_type_id,
    subject_id: item.subject_id,
    status_id: item.status_id,
    points: item.points,
    created_at: baseTime + idx,
    updated_at: baseTime + idx,
  }));

  return {
    subjects,
    statuses,
    slotTypes,
    sessions,
    semesters: [semester],
    activeSemesterId: semester.id,
    settings: {
      id: 'default',
      timeline_start_hour: Math.min(timelineStartHour, 7),
      timeline_end_hour: Math.max(timelineEndHour, 18),
      target_percentage: targetPercentage,
      week_starts_on: weekStartsOn,
      active_semester_id: semester.id,
    },
  };
}

/**
 * Derives summaries, maps, and filtered lists from mutable in-memory tour state.
 */
export function deriveTourDemoData(raw: TourDemoRawState): TourDemoData {
  const subjects = sortSubjectsAlphabetically(raw.subjects);
  const statuses = [...raw.statuses].sort((a, b) => a.created_at - b.created_at);
  const slotTypes = [...raw.slotTypes].sort((a, b) =>
    a.start_time.localeCompare(b.start_time)
  );
  const semesters = [...raw.semesters].sort((a, b) =>
    a.start_date.localeCompare(b.start_date)
  );
  const activeSemester = raw.activeSemesterId
    ? semesters.find((sem) => sem.id === raw.activeSemesterId) ?? null
    : null;

  const visibleSubjects = filterSubjectsBySemester(subjects, activeSemester?.id ?? null);
  const scopedSessions = filterSessionsBySemester(raw.sessions, activeSemester);
  const summary = calculateAttendanceSummary(scopedSessions, visibleSubjects, statuses);
  const semesterSummaries = calculateSemesterSummaries(
    raw.sessions,
    subjects,
    statuses,
    semesters
  );
  const dailyStatsMap = calculateDailyAttendanceMap(raw.sessions, subjects, statuses);

  const sessionsByDate = new Map<string, Session[]>();
  for (const s of raw.sessions) {
    const list = sessionsByDate.get(s.date);
    if (list) {
      list.push(s);
    } else {
      sessionsByDate.set(s.date, [s]);
    }
  }

  return {
    ...raw,
    subjects,
    statuses,
    slotTypes,
    semesters,
    visibleSubjects,
    activeSemester,
    summary,
    semesterSummaries,
    dailyStatsMap,
    sessionsByDate,
    subjectMap: new Map(subjects.map((s) => [s.id, s])),
    statusMap: new Map(statuses.map((st) => [st.id, st])),
    slotTypeMap: new Map(slotTypes.map((sl) => [sl.id, sl])),
  };
}

export function buildTourDemoData(params: {
  weekDates: Date[];
  todayStr: string;
  targetPercentage: number;
  weekStartsOn: 0 | 1;
  timelineStartHour: number;
  timelineEndHour: number;
}): TourDemoData {
  return deriveTourDemoData(createInitialTourDemoSeed(params));
}
