import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FileSyncState } from '../db/fileSync';
import { CloudSyncModal } from './CloudSyncModal';

const signedInState: FileSyncState = {
  storage: 'cloud',
  status: 'synced',
  user: {
    id: 'u1',
    username: 'alice',
    email: null,
    displayName: 'Alice',
    hasPassword: true,
  },
  lastSavedAt: 1_797_612_800_000,
  remoteUpdatedAt: null,
  stayOfflineOptOut: false,
  googleEnabled: false,
  error: null,
};

const lockedState: FileSyncState = {
  storage: 'cloud',
  status: 'locked',
  user: null,
  lastSavedAt: null,
  remoteUpdatedAt: null,
  stayOfflineOptOut: false,
  googleEnabled: true,
  error: null,
};

describe('CloudSyncModal UI', () => {
  it('renders signed-in account view with inline Sync now and grouped security card', () => {
    const html = renderToStaticMarkup(
      <CloudSyncModal open={true} fileSync={signedInState} onClose={vi.fn()} />
    );

    expect(html).toContain('Cloud Account &amp; Sync');
    expect(html).toContain('Alice');
    expect(html).toContain('@alice');
    expect(html).toContain('Synced to cloud');
    expect(html).toContain('Sync now');
    expect(html).toContain('Password recovery codes');
    expect(html).toContain('Regenerate');
    expect(html).toContain('Sign out &amp; clear browser data');
    expect(html).toContain('Delete Cloud Account &amp; Data');
  });

  it('renders signed-out view with Sign in and Create account tabs', () => {
    const html = renderToStaticMarkup(
      <CloudSyncModal open={true} fileSync={lockedState} onClose={vi.fn()} />
    );

    expect(html).toContain('Sign in to Sync');
    expect(html).toContain('role="tablist"');
    expect(html).toContain('Continue with Google');
    expect(html).toContain('Sign in &amp; sync');
    expect(html).toContain('Use offline on this device');
  });
});

