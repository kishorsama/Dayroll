import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FileSyncState } from '../db/fileSync';
import { APP_VERSION_LABEL } from '../utils/appVersion';
import { TopBar, TopBarHelpMenu } from './TopBar';

const signedInCloudSync: FileSyncState = {
  storage: 'cloud',
  status: 'synced',
  user: {
    id: 'u1',
    username: 'alice',
    email: null,
    displayName: 'Alice',
  },
  lastSavedAt: 1_797_612_800_000,
  remoteUpdatedAt: null,
  stayOfflineOptOut: false,
  googleEnabled: false,
  error: null,
};

describe('TopBar Option A header layout', () => {
  it('renders clickable Go to Date title, consistent view icons, Help menu, single Theme toggle, and far-right Avatar', () => {
    const html = renderToStaticMarkup(
      <TopBar
        todayDate={new Date(2026, 11, 18)}
        anchorDate={new Date(2026, 11, 18)}
        weekDates={[
          new Date(2026, 11, 13),
          new Date(2026, 11, 14),
          new Date(2026, 11, 15),
          new Date(2026, 11, 16),
          new Date(2026, 11, 17),
          new Date(2026, 11, 18),
          new Date(2026, 11, 19),
        ]}
        viewMode="grid"
        sidebarOpen={false}
        fileSync={signedInCloudSync}
        onToggleSidebar={vi.fn()}
        onToday={vi.fn()}
        onPrevPeriod={vi.fn()}
        onNextPeriod={vi.fn()}
        onChangeView={vi.fn()}
        onOpenGoToDate={vi.fn()}
        onOpenSettings={vi.fn()}
        onOpenBackup={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onOpenTour={vi.fn()}
        onRetryFileSync={vi.fn()}
        onOpenSyncModal={vi.fn()}
        onOpenRooms={vi.fn()}
      />
    );

    expect(html).toContain('Go to date');
    expect(html).toContain('lucide-calendar-range');
    expect(html).not.toContain('lucide-check');
    expect(html).toContain('aria-label="Help menu"');
    expect(html).toContain('lucide-laptop');
    expect(html).toContain('aria-label="Cloud Account (Alice)"');

    const roomsPos = html.indexOf('aria-label="Rooms and Clubs"');
    const viewsPos = html.indexOf('aria-label="View mode"');
    const backupPos = html.indexOf('aria-label="Backup and Templates"');
    const helpPos = html.indexOf('aria-label="Help menu"');
    const settingsPos = html.indexOf('aria-label="Settings"');
    const avatarPos = html.indexOf('aria-label="Cloud Account (Alice)"');

    expect(roomsPos).toBeLessThan(viewsPos);
    expect(viewsPos).toBeLessThan(backupPos);
    expect(backupPos).toBeLessThan(helpPos);
    expect(helpPos).toBeLessThan(settingsPos);
    expect(settingsPos).toBeLessThan(avatarPos);
  });

  it('includes App info & version badge inside TopBarHelpMenu', () => {
    const html = renderToStaticMarkup(
      <TopBarHelpMenu
        onOpenTour={vi.fn()}
        onOpenShortcuts={vi.fn()}
        onOpenAbout={vi.fn()}
        onShareApp={vi.fn()}
      />
    );

    expect(html).toContain('Share Dayroll');
    expect(html).toContain('Quick app tour');
    expect(html).toContain('Gestures &amp; shortcuts');
    expect(html).toContain('App info &amp; version');
    expect(html).toContain(APP_VERSION_LABEL);
  });
});

