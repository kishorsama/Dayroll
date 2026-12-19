import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FileSyncState } from '../db/fileSync';
import {
  CloudSyncModal,
  SignupConfirmationCard,
  evaluateSignupSubmitStep,
  getSignupConfirmationPreview,
  normalizeSignupIdentifier,
} from './CloudSyncModal';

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
    expect(html).toContain('Sign out of all devices');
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
    expect(html).not.toContain('Account name and username cannot be changed once created.');
  });

  it('shows permanent account name and username warning on Create account tab', () => {
    const html = renderToStaticMarkup(
      <CloudSyncModal
        open={true}
        fileSync={lockedState}
        initialAuthMode="signup"
        onClose={vi.fn()}
      />
    );

    const warningText = 'Account name and username cannot be changed once created.';
    expect(html).toContain('Create Cloud Account');
    expect(html).toContain('Name');
    expect(html).toContain('Username');
    expect(html).toContain(warningText);
    expect(html.indexOf(warningText)).toBeLessThan(html.indexOf('cloud-sync-display-name'));
    expect(html).toContain('Create account &amp; sync');
  });

  it('renders SignupConfirmationCard with permanent details preview', () => {
    const withNameHtml = renderToStaticMarkup(
      <SignupConfirmationCard
        preview={{
          displayName: 'James Bond',
          usernameLabel: '@007',
          usesUsernameFallback: false,
        }}
      />
    );

    expect(withNameHtml).toContain('Confirm account name &amp; username');
    expect(withNameHtml).toContain(
      'Account name and username cannot be changed once created.'
    );
    expect(withNameHtml).toContain('James Bond');
    expect(withNameHtml).toContain('@007');
    expect(withNameHtml).not.toContain('(from username)');

    const fallbackHtml = renderToStaticMarkup(
      <SignupConfirmationCard
        preview={{
          displayName: '007',
          usernameLabel: '@007',
          usesUsernameFallback: true,
        }}
      />
    );

    expect(fallbackHtml).toContain('(from username)');
  });
});

describe('Signup confirmation helpers', () => {
  it('normalizes valid usernames and emails and rejects invalid identifiers', () => {
    expect(normalizeSignupIdentifier('  Kishor_07  ')).toEqual({
      identifier: 'kishor_07',
      isEmail: false,
    });
    expect(normalizeSignupIdentifier('User@Example.com')).toEqual({
      identifier: 'user@example.com',
      isEmail: true,
    });
    expect(normalizeSignupIdentifier('ab')).toBeNull();
    expect(normalizeSignupIdentifier('bad user')).toBeNull();
    expect(normalizeSignupIdentifier('not-an-email@')).toBeNull();
  });

  it('builds permanent account name and username preview matching backend rules', () => {
    expect(getSignupConfirmationPreview('  Kishor_07 ', '  Kishor Jawale  ')).toEqual({
      displayName: 'Kishor Jawale',
      usernameLabel: '@kishor_07',
      usesUsernameFallback: false,
    });
    expect(getSignupConfirmationPreview('007', '   ')).toEqual({
      displayName: '007',
      usernameLabel: '@007',
      usesUsernameFallback: true,
    });
    expect(getSignupConfirmationPreview('Alice@Example.com', '')).toEqual({
      displayName: 'alice',
      usernameLabel: 'alice@example.com',
      usesUsernameFallback: true,
    });
    expect(getSignupConfirmationPreview('ab', 'Too Short')).toBeNull();
  });

  it('requires validation first, then two taps to submit signup', () => {
    expect(
      evaluateSignupSubmitStep({
        username: '   ',
        displayName: 'Alice',
        password: 'password123',
        confirmPending: false,
      })
    ).toEqual({ action: 'error', error: 'Please enter a username.' });

    expect(
      evaluateSignupSubmitStep({
        username: 'ab',
        displayName: 'Alice',
        password: 'password123',
        confirmPending: false,
      }).action
    ).toBe('error');

    expect(
      evaluateSignupSubmitStep({
        username: 'alice',
        displayName: 'Alice',
        password: 'short',
        confirmPending: false,
      })
    ).toEqual({
      action: 'error',
      error: 'Password must be at least 8 characters and not blank.',
    });

    expect(
      evaluateSignupSubmitStep({
        username: 'alice',
        displayName: 'Alice',
        password: '        ',
        confirmPending: false,
      })
    ).toEqual({
      action: 'error',
      error: 'Password must be at least 8 characters and not blank.',
    });

    // First tap enters confirmation step instead of submitting
    expect(
      evaluateSignupSubmitStep({
        username: '  Alice ',
        displayName: 'Alice S',
        password: 'password123',
        confirmPending: false,
      })
    ).toEqual({
      action: 'confirm',
      preview: {
        displayName: 'Alice S',
        usernameLabel: '@alice',
        usesUsernameFallback: false,
      },
    });

    // Second tap proceeds to submit
    expect(
      evaluateSignupSubmitStep({
        username: '  Alice ',
        displayName: 'Alice S',
        password: 'password123',
        confirmPending: true,
      })
    ).toEqual({ action: 'submit' });
  });
});

