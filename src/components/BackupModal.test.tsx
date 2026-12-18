import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FileSyncState } from '../db/fileSync';
import { BackupModal } from './BackupModal';

const browserOnlySync: FileSyncState = {
  storage: null,
  status: 'offline',
  user: null,
  lastSavedAt: null,
  remoteUpdatedAt: null,
  stayOfflineOptOut: false,
  googleEnabled: false,
  error: null,
};

describe('BackupModal tabbed layout', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      <BackupModal
        open={false}
        fileSync={browserOnlySync}
        sessions={[]}
        subjects={[]}
        statuses={[]}
        slotTypes={[]}
        onClose={vi.fn()}
        onOpenSyncModal={vi.fn()}
      />
    );

    expect(html).toBe('');
  });

  it('defaults to Backup & Restore tab with both tabs rendered', () => {
    const html = renderToStaticMarkup(
      <BackupModal
        open={true}
        fileSync={browserOnlySync}
        sessions={[]}
        subjects={[]}
        statuses={[]}
        slotTypes={[]}
        onClose={vi.fn()}
        onOpenSyncModal={vi.fn()}
        onApplyPresetTemplate={vi.fn()}
      />
    );

    expect(html).toContain('Backup &amp; Templates');
    expect(html).toContain('role="tablist"');
    expect(html).toMatch(/id="backup-tab-backup"[^>]*aria-selected="true"/);
    expect(html).toMatch(/id="backup-tab-templates"[^>]*aria-selected="false"/);
    expect(html).not.toContain('id="backup-tab-share"');
    expect(html).toContain('Export full JSON backup (0 sessions)');
    expect(html).toContain('Export sessions CSV (Excel)');
    expect(html).toContain('Restore from JSON backup');
    expect(html).not.toContain('Ready-to-use Templates');
  });

  it('renders the Templates tab when initialTab is templates', () => {
    const html = renderToStaticMarkup(
      <BackupModal
        open={true}
        initialTab="templates"
        fileSync={browserOnlySync}
        sessions={[]}
        subjects={[]}
        statuses={[]}
        slotTypes={[]}
        onClose={vi.fn()}
        onOpenSyncModal={vi.fn()}
        onApplyPresetTemplate={vi.fn()}
      />
    );

    expect(html).toMatch(/id="backup-tab-backup"[^>]*aria-selected="false"/);
    expect(html).toMatch(/id="backup-tab-templates"[^>]*aria-selected="true"/);
    expect(html).toContain('Ready-to-use Templates');
    expect(html).toContain('Sem 8 Engineering Template');
    expect(html).toContain('Load template');
    expect(html).toContain('Download JSON');
    expect(html).not.toContain('Export full JSON backup');
  });
});
