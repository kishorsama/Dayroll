import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FileSyncState } from '../db/fileSync';
import { APP_VERSION_LABEL } from '../utils/appVersion';
import { Sidebar } from './Sidebar';

const signedInCloudSync: FileSyncState = {
  storage: 'cloud',
  status: 'synced',
  user: {
    id: 'u1',
    username: 'alice',
    email: 'alice@example.com',
    displayName: 'Alice',
  },
  lastSavedAt: 1_700_000_000_000,
  remoteUpdatedAt: null,
  stayOfflineOptOut: false,
  googleEnabled: false,
  error: null,
};

describe('Sidebar mobile navigation layout', () => {
  it('renders grouped account, collaborate/data, and preferences/help sections', () => {
    const html = renderToStaticMarkup(
      <Sidebar
        open={true}
        anchorDate={new Date(2026, 11, 18)}
        todayStr="2026-12-18"
        weekStartsOn={0}
        targetPercentage={75}
        subjects={[]}
        statuses={[]}
        semesters={[]}
        activeSemester={null}
        summary={{
          overall: {
            attendedPoints: 0,
            heldPoints: 0,
            excludedPoints: 0,
            percentage: null,
            activeSessionCount: 0,
            totalSessionCount: 0,
          },
          bySubject: [],
          subjectMap: new Map(),
        }}
        fileSync={signedInCloudSync}
        onCloseMobile={vi.fn()}
        onSelectDate={vi.fn()}
        onQuickCreate={vi.fn()}
        onAddSubject={vi.fn(async () => {})}
        onUpdateSubjectColor={vi.fn(async () => {})}
        onRequestDisableSubject={vi.fn()}
        onEnableSubject={vi.fn(async () => {})}
        onSelectSemester={vi.fn()}
        onOpenManageTab={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenBackup={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onOpenTour={vi.fn()}
        onOpenSyncModal={vi.fn()}
        onOpenRooms={vi.fn()}
        onApplyStarterSubjects={vi.fn(async () => {})}
        onApplyStarterStatuses={vi.fn(async () => {})}
        onShareApp={vi.fn()}
      />
    );

    expect(html).toContain('Alice');
    expect(html).toContain('Cloud synced');
    expect(html).toContain('Share Dayroll');
    expect(html).toContain('Collaborate &amp; Data');
    expect(html).toContain('Rooms &amp; Clubs');
    expect(html).toContain('Sync &amp; share with classmates');
    expect(html).toContain('Settings');
    expect(html).toContain('Backup &amp; Templates');
    expect(html).toContain('Preferences &amp; Help');
    expect(html).toContain('aria-label="Theme preference"');
    expect(html).toContain('lucide-laptop');
    expect(html).toContain('System');
    expect(html).toContain('Light');
    expect(html).toContain('Dark');
    expect(html).toContain('Quick app tour');
    expect(html).toContain('Gestures &amp; shortcuts');
    expect(html).toContain('App info &amp; version');
    expect(html).toContain('href="/credits"');
    expect(html).toContain('>Credits</a>');
    expect(html).toContain(`aria-label="App version ${APP_VERSION_LABEL}"`);
    expect(html).toContain(APP_VERSION_LABEL);
  });
});
