import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { APP_VERSION_LABEL } from '../utils/appVersion';
import { ManageModal } from './ManageModal';

const defaultSettings = {
  id: 'default' as const,
  timeline_start_hour: 7,
  timeline_end_hour: 20,
  target_percentage: 75,
  week_starts_on: 0 as const,
  active_semester_id: null,
};

describe('ManageModal App & Support tab', () => {
  it('displays app version card with copy action and pending update button when available', () => {
    const html = renderToStaticMarkup(
      <ManageModal
        open={true}
        initialTab="about"
        todayStr="2026-12-19"
        subjects={[]}
        statuses={[]}
        slotTypes={[]}
        semesters={[]}
        activeSemesterId={null}
        settings={defaultSettings}
        onClose={vi.fn()}
        onSaveSlotType={vi.fn(async () => {})}
        onDeleteSlotType={vi.fn(async () => {})}
        onSaveStatus={vi.fn(async () => {})}
        onDeleteStatus={vi.fn(async () => {})}
        onReorderStatuses={vi.fn(async () => {})}
        onAddSubject={vi.fn(async () => {})}
        onRenameSubject={vi.fn(async () => {})}
        onUpdateSubjectColor={vi.fn(async () => {})}
        onUpdateSubjectSemester={vi.fn(async () => {})}
        onDeleteSubject={vi.fn(async () => {})}
        onRequestDisableSubject={vi.fn()}
        onEnableSubject={vi.fn(async () => {})}
        onSaveSemester={vi.fn(async () => ({
          id: 'sem1',
          name: 'Sem 1',
          start_date: '2026-08-01',
          end_date: '2026-12-20',
          created_at: 1,
        }))}
        onDeleteSemester={vi.fn(async () => {})}
        onSelectSemester={vi.fn()}
        onUpdateSettings={vi.fn(async () => {})}
        hasPendingUpdate={true}
      />
    );

    expect(html).toContain('App &amp; Support');
    expect(html).toContain('Dayroll');
    expect(html).toContain(APP_VERSION_LABEL);
    expect(html).toContain('aria-label="Copy app version details"');
    expect(html).toContain('Update now');
    expect(html).toContain('App installation');
    expect(html).toContain('Privacy &amp; Terms');
  });
});
