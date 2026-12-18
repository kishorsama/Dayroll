import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FileSyncState } from '../db/fileSync';
import { DEFAULT_SETTINGS } from '../db/database';
import { RoomsModal } from './RoomsModal';

const signedOutSync: FileSyncState = {
  storage: 'cloud',
  status: 'locked',
  user: null,
  lastSavedAt: null,
  remoteUpdatedAt: null,
  stayOfflineOptOut: false,
  googleEnabled: false,
  error: null,
};

function renderRoomsModal(
  overrides: Partial<React.ComponentProps<typeof RoomsModal>> = {}
) {
  return renderToStaticMarkup(
    <RoomsModal
      open={true}
      isCloudReady={false}
      currentUserId={null}
      fileSync={signedOutSync}
      semesters={[]}
      activeSemesterId={null}
      sessions={[]}
      settings={DEFAULT_SETTINGS}
      rooms={[]}
      pendingRooms={[]}
      suggestions={[]}
      localSubjects={[]}
      localStatuses={[]}
      slotTypes={[]}
      weekStartsOn={0}
      loading={false}
      error={null}
      onClose={vi.fn()}
      onOpenCloudSignIn={vi.fn()}
      onOpenSlotTypesSettings={vi.fn()}
      onRefresh={vi.fn(async () => {})}
      onAcceptSuggestion={vi.fn(async () => {})}
      onRejectSuggestion={vi.fn(async () => {})}
      onApplySuggestionUpdate={vi.fn(async () => {})}
      onDismissSuggestionUpdate={vi.fn(async () => {})}
      onJumpToSuggestionDate={vi.fn()}
      onCreateRoom={vi.fn(async () => ({
        id: 'r1',
        name: 'Room',
        description: null,
        icon: null,
        iconColor: null,
        code: 'ABCD1234',
        creatorId: 'u1',
        role: 'creator' as const,
        membershipStatus: 'accepted' as const,
        onboardingCompleted: true,
        memberCount: 1,
        pendingRequestCount: 0,
        inheritedCount: 0,
        joinedAt: '2026-01-01T00:00:00.000Z',
        createdAt: '2026-01-01T00:00:00.000Z',
      }))}
      onJoinRoom={vi.fn(async () => ({ roomId: 'r1', roomName: 'Room' }))}
      onFetchRoomDetail={vi.fn(async () => {
        throw new Error('not needed');
      })}
      onReviewJoinRequest={vi.fn(async () => {})}
      onRegenerateCode={vi.fn(async () => 'ABCD1234')}
      onRemoveOrLeave={vi.fn(async () => {})}
      onDeleteRoom={vi.fn(async () => {})}
      onCreateLocalSubject={vi.fn(async () => {
        throw new Error('not needed');
      })}
      onCreateLocalStatus={vi.fn(async () => {
        throw new Error('not needed');
      })}
      onSaveInheritances={vi.fn(async () => {})}
      onUpdateMemberPreference={vi.fn(async () => {})}
      {...overrides}
    />
  );
}

describe('RoomsModal lobby tabs', () => {
  it('shows Rooms and Share with Classmates tabs in lobby view', () => {
    const html = renderRoomsModal();

    expect(html).toContain('Rooms &amp; Clubs');
    expect(html).toMatch(/id="rooms-lobby-tab-rooms"[^>]*aria-selected="true"/);
    expect(html).toMatch(/id="rooms-lobby-tab-share"[^>]*aria-selected="false"/);
    expect(html).toContain('Share with Classmates');
    expect(html).toContain('Sign in to Cloud Sync to use Rooms');
    expect(html).toMatch(/id="rooms-lobby-tabpanel-share"[^>]*hidden=""/);
  });

  it('activates the Share with Classmates tab when initialLobbyTab is share', () => {
    const html = renderRoomsModal({ initialLobbyTab: 'share' });

    expect(html).toMatch(/id="rooms-lobby-tab-rooms"[^>]*aria-selected="false"/);
    expect(html).toMatch(/id="rooms-lobby-tab-share"[^>]*aria-selected="true"/);
    expect(html).toContain('Share Setup Link');
    expect(html).toContain('Sign in to share setup');
    expect(html).not.toMatch(/id="rooms-lobby-tabpanel-share"[^>]*hidden/);
  });
});
