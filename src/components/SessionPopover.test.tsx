import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Status, Subject } from '../types';
import { SessionPopover } from './SessionPopover';

const subjects: Subject[] = [
  {
    id: 'sub-1',
    name: 'AAI',
    color: '#0b57d0',
    disabled_mode: 'none',
    disabled_from: null,
    created_at: 1,
  },
];

const statuses: Status[] = [
  {
    id: 'st-1',
    label: 'Pending',
    category: 'EXCLUDED',
    color: '#5f6368',
    sort_order: 0,
    created_at: 1,
  },
];

describe('SessionPopover', () => {
  it('labels the date field as "Day & date" and shows the weekday inside it', () => {
    const html = renderToStaticMarkup(
      <SessionPopover
        state={{
          mode: 'create',
          date: '2026-12-19',
          start_time: '09:00',
          end_time: '10:00',
          anchorRect: { left: 100, top: 100, width: 120, height: 40 },
        }}
        todayStr="2026-12-19"
        weekStartsOn={1}
        subjects={subjects}
        statuses={statuses}
        slotTypes={[]}
        semesters={[]}
        activeSemester={null}
        existingSessions={[]}
        onClose={vi.fn()}
        onSave={vi.fn()}
        onSaveRecurring={vi.fn()}
        onUpdateRecurring={vi.fn()}
        onReconcileRecurring={vi.fn()}
        onDelete={vi.fn()}
        onDeleteRecurring={vi.fn()}
        onQuickCreateSubject={vi.fn()}
        onQuickCreateStatus={vi.fn()}
      />
    );

    expect(html).toContain('Day &amp; date');
    expect(html).toContain('Sat');
    expect(html).toContain('type="date"');
    expect(html).toContain('value="2026-12-19"');
    expect(html).toContain('Saturday');
  });
});

