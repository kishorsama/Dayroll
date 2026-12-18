import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Semester, Session, SlotType, Status, Subject } from '../types';
import { calculateAttendanceSummary } from '../utils/attendance';
import { DashboardView } from './DashboardView';
import { SubjectDetailModal } from './SubjectDetailModal';

const subjects: Subject[] = [
  {
    id: 'sub-1',
    name: 'SSMA',
    color: '#5e35b1',
    disabled_mode: 'none',
    disabled_from: null,
    created_at: 1,
  },
];

const statuses: Status[] = [
  {
    id: 'st-p',
    label: 'Present',
    category: 'ATTENDED',
    color: '#1e8e3e',
    sort_order: 0,
    created_at: 1,
  },
  {
    id: 'st-ab',
    label: 'Absent',
    category: 'HELD_NOT_ATTENDED',
    color: '#d93025',
    sort_order: 1,
    created_at: 2,
  },
  {
    id: 'st-off',
    label: 'Pending',
    category: 'EXCLUDED',
    color: '#5f6368',
    sort_order: 2,
    created_at: 3,
  },
];

const slotTypes: SlotType[] = [
  {
    id: 'slot-lec',
    name: 'Lecture 1',
    start_time: '09:00',
    end_time: '10:00',
    weighting_mode: 'PER_HOUR',
    default_duration_hours: 1,
    created_at: 1,
  },
];

const semester: Semester = {
  id: 'sem-8',
  name: 'Sem 8',
  start_date: '2026-12-01',
  end_date: '2027-04-30',
  created_at: 1,
};

const sessions: Session[] = [
  {
    id: 'sess-1',
    date: '2026-12-16',
    start_time: '09:00',
    end_time: '10:00',
    slot_type_id: 'slot-lec',
    subject_id: 'sub-1',
    status_id: 'st-p',
    points: 2,
    note: 'Unit 2 lecture',
    room_source: {
      userId: 'u2',
      username: 'bob',
      displayName: 'Bob',
      roomName: 'CSE-A',
    },
    created_at: 1,
    updated_at: 1,
  },
  {
    id: 'sess-2',
    date: '2026-12-18',
    start_time: '09:00',
    end_time: '10:00',
    slot_type_id: 'slot-lec',
    subject_id: 'sub-1',
    status_id: 'st-ab',
    points: 1,
    created_at: 2,
    updated_at: 2,
  },
  {
    id: 'sess-3',
    date: '2026-12-22',
    start_time: '09:00',
    end_time: '10:00',
    slot_type_id: 'slot-lec',
    subject_id: 'sub-1',
    status_id: 'st-off',
    points: 1,
    created_at: 3,
    updated_at: 3,
  },
];

describe('Summary subject detail drill-down', () => {
  it('makes subject cards interactive buttons in DashboardView', () => {
    const summary = calculateAttendanceSummary(sessions, subjects, statuses);
    const html = renderToStaticMarkup(
      <DashboardView
        summary={summary}
        todayStr="2026-12-18"
        targetPercentage={75}
        semesters={[semester]}
        activeSemester={semester}
        semesterSummaries={[]}
        onSelectSemester={vi.fn()}
        onOpenManageSemesters={vi.fn()}
        onSelectSubject={vi.fn()}
        onRequestDisableSubject={vi.fn()}
        onEnableSubject={vi.fn(async () => {})}
        onOpenManageSubjects={vi.fn()}
        onQuickLog={vi.fn()}
      />
    );

    expect(html).toContain('aria-label="View SSMA attendance details"');
    expect(html).toContain('Disable');
  });

  it('renders comprehensive status breakdown, simulator, trend, and chronological log in SubjectDetailModal', () => {
    const summary = calculateAttendanceSummary(sessions, subjects, statuses);
    const stats = summary.subjectMap.get('sub-1') ?? null;

    const html = renderToStaticMarkup(
      <SubjectDetailModal
        subject={subjects[0]}
        summaryStats={stats}
        sessions={sessions}
        statuses={statuses}
        slotTypes={slotTypes}
        todayStr="2026-12-18"
        targetPercentage={75}
        activeSemester={semester}
        onClose={vi.fn()}
        onLogSession={vi.fn()}
        onEditSession={vi.fn()}
        onJumpToDate={vi.fn()}
        onRequestDisableSubject={vi.fn()}
        onEnableSubject={vi.fn(async () => {})}
      />
    );

    expect(html).toContain('SSMA');
    expect(html).toContain('Sem 8');
    expect(html).toContain('66.7%');
    expect(html).toContain('2 / 3 pts active');
    expect(html).toContain('Present:');
    expect(html).toContain('Absent:');
    expect(html).toContain('What-if simulator');
    expect(html).toContain('Recent counted trend');
    expect(html).toContain('Missed last 1 in a row');
    expect(html).toContain('Lecture &amp; session history (3)');
    expect(html).toContain('Logged (2)');
    expect(html).toContain('Upcoming (1)');
    expect(html).toContain('Unit 2 lecture');
    expect(html).toContain('From Bob · CSE-A');
    expect(html).toContain('Lecture 1');
  });

  it('keeps What-if simulator and filters interactive while disabling mutating actions in readOnly tour preview', () => {
    const summary = calculateAttendanceSummary(sessions, subjects, statuses);
    const stats = summary.subjectMap.get('sub-1') ?? null;

    const html = renderToStaticMarkup(
      <SubjectDetailModal
        subject={subjects[0]}
        summaryStats={stats}
        sessions={sessions}
        statuses={statuses}
        slotTypes={slotTypes}
        todayStr="2026-12-18"
        targetPercentage={75}
        activeSemester={semester}
        readOnly
        onClose={vi.fn()}
        onLogSession={vi.fn()}
        onEditSession={vi.fn()}
        onJumpToDate={vi.fn()}
        onRequestDisableSubject={vi.fn()}
        onEnableSubject={vi.fn(async () => {})}
      />
    );

    expect(html).toContain('data-tour-subdialog="true"');
    expect(html).toContain('Tour preview · read-only');
    expect(html).toContain('What-if simulator');
    expect(html).toContain('Search date, status, note...');
    expect(html).not.toContain('Log session');
    expect(html).not.toContain('Disable subject');
    expect(html).not.toContain('in Timeline');
    expect(html).not.toContain('click to edit');
  });
});

