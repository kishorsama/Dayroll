import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { FileSyncState } from '../db/fileSync';
import { DEFAULT_SETTINGS } from '../db/database';
import type { RoomMemberDetail } from '../types';
import {
  CollapsibleCardHeader,
  DeclinedRequestsCard,
  RoomsModal,
  hasUnsavedInheritanceChanges,
} from './RoomsModal';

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

  it('wraps collapsible member and suggestion headers in a full-width clickable button', () => {
    const collapsedHtml = renderToStaticMarkup(
      <CollapsibleCardHeader
        collapsed={true}
        labelTarget="James Bond"
        onToggle={vi.fn()}
      >
        <span>James Bond</span>
      </CollapsibleCardHeader>
    );
    expect(collapsedHtml).toMatch(
      /^<button type="button" aria-expanded="false" aria-label="Expand James Bond"[^>]*w-full[^>]*>.*<span>James Bond<\/span>.*lucide-chevron-down.*<\/button>$/
    );

    const expandedHtml = renderToStaticMarkup(
      <CollapsibleCardHeader
        collapsed={false}
        labelTarget="James Bond"
        onToggle={vi.fn()}
      >
        <span>James Bond</span>
      </CollapsibleCardHeader>
    );
    expect(expandedHtml).toMatch(
      /^<button type="button" aria-expanded="true" aria-label="Minimize James Bond"[^>]*w-full[^>]*>.*<span>James Bond<\/span>.*lucide-chevron-up.*<\/button>$/
    );

    const lobbyWithSuggestionsHtml = renderRoomsModal({
      isCloudReady: true,
      currentUserId: 'u1',
      suggestions: [
        {
          key: 'r1:u2:sess1',
          kind: 'new',
          roomId: 'r1',
          roomName: 'Test Room',
          sourceUser: {
            id: 'u2',
            username: '007',
            displayName: 'James Bond',
          },
          sourceSessionId: 'sess1',
          date: '2026-12-18',
          start_time: '09:00',
          end_time: '10:00',
          points: 1,
          sourceSubjectId: 's1',
          sourceSubjectName: 'Math',
          localSubjectId: 'ls1',
          sourceStatusLabel: 'Present',
          sourceStatusCategory: 'ATTENDED',
          isExcluded: false,
          fingerprint: 'fp1',
          isTrusted: false,
          trustPattern: null,
          sourceUpdatedAt: 1_797_612_800_000,
        },
      ],
    });
    expect(lobbyWithSuggestionsHtml).toMatch(
      /<button type="button" aria-expanded="false" aria-label="Expand pending suggestions"[^>]*>.*Pending Suggestions \(1\).*<\/button>/
    );
  });
});

describe('hasUnsavedInheritanceChanges', () => {
  const members: RoomMemberDetail[] = [
    {
      user: { id: 'u2', username: 'alice', displayName: 'Alice' },
      role: 'member',
      joinedAt: '2026-01-01T00:00:00.000Z',
      acceptedAt: '2026-01-01T00:00:00.000Z',
      subjects: [
        { id: 's1', name: 'Math', color: '#1a73e8', disabled_mode: 'none' },
      ],
      statuses: [
        { id: 'st1', label: 'Present', category: 'ATTENDED', color: '#188038' },
        { id: 'st-pending', label: 'Pending', category: 'EXCLUDED', color: '#80868b' },
      ],
      preference: null,
    },
  ];

  it('returns false when nothing is inherited or draft matches saved baseline', () => {
    expect(
      hasUnsavedInheritanceChanges(
        members,
        { 'u2:s1': { selected: false, localSubjectId: '__NEW__' } },
        { 'u2:s1': { selected: false, localSubjectId: '__NEW__' } },
        { 'u2:st1': { selected: false, localStatusId: '__NEW__' } },
        { 'u2:st1': { selected: false, localStatusId: '__NEW__' } }
      )
    ).toBe(false);

    expect(
      hasUnsavedInheritanceChanges(
        members,
        { 'u2:s1': { selected: true, localSubjectId: 'ls1' } },
        { 'u2:s1': { selected: true, localSubjectId: 'ls1' } },
        { 'u2:st1': { selected: true, localStatusId: 'lst1' } },
        { 'u2:st1': { selected: true, localStatusId: 'lst1' } }
      )
    ).toBe(false);
  });

  it('detects subject selection, deselection, and target mapping changes', () => {
    expect(
      hasUnsavedInheritanceChanges(
        members,
        { 'u2:s1': { selected: true, localSubjectId: '__NEW__' } },
        { 'u2:s1': { selected: false, localSubjectId: '__NEW__' } },
        {},
        {}
      )
    ).toBe(true);

    expect(
      hasUnsavedInheritanceChanges(
        members,
        { 'u2:s1': { selected: false, localSubjectId: 'ls1' } },
        { 'u2:s1': { selected: true, localSubjectId: 'ls1' } },
        {},
        {}
      )
    ).toBe(true);

    expect(
      hasUnsavedInheritanceChanges(
        members,
        { 'u2:s1': { selected: true, localSubjectId: 'ls2' } },
        { 'u2:s1': { selected: true, localSubjectId: 'ls1' } },
        {},
        {}
      )
    ).toBe(true);

    // Changing target of an unselected item does not count as an unsaved change
    expect(
      hasUnsavedInheritanceChanges(
        members,
        { 'u2:s1': { selected: false, localSubjectId: 'ls2' } },
        { 'u2:s1': { selected: false, localSubjectId: '__NEW__' } },
        {},
        {}
      )
    ).toBe(false);
  });

  it('detects shareable status changes while ignoring pending statuses and removed members', () => {
    expect(
      hasUnsavedInheritanceChanges(
        members,
        {},
        {},
        { 'u2:st1': { selected: true, localStatusId: '__NEW__' } },
        { 'u2:st1': { selected: false, localStatusId: '__NEW__' } }
      )
    ).toBe(true);

    expect(
      hasUnsavedInheritanceChanges(
        members,
        {},
        {},
        { 'u2:st1': { selected: true, localStatusId: 'lst2' } },
        { 'u2:st1': { selected: true, localStatusId: 'lst1' } }
      )
    ).toBe(true);

    expect(
      hasUnsavedInheritanceChanges(
        members,
        { 'removed:s9': { selected: true, localSubjectId: 'ls1' } },
        {},
        { 'u2:st-pending': { selected: true, localStatusId: '__NEW__' } },
        {}
      )
    ).toBe(false);
  });

  it('renders DeclinedRequestsCard collapsed and expanded with Allow re-request and Dismiss actions', () => {
    const requests = [
      {
        user: {
          id: 'u-declined',
          username: 'dave',
          displayName: 'Dave',
          avatarUrl: '/api/auth/avatar?userId=u-declined',
        },
        requestedAt: '2026-12-19T00:00:00.000Z',
      },
    ];

    const collapsedHtml = renderToStaticMarkup(
      <DeclinedRequestsCard
        requests={requests}
        hasMore={true}
        collapsed={true}
        busyAction={null}
        onToggle={vi.fn()}
        onAllowReRequest={vi.fn()}
        onDismiss={vi.fn()}
      />
    );
    expect(collapsedHtml).toContain('Declined Requests (1+)');
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).not.toContain('Allow re-request');

    const expandedHtml = renderToStaticMarkup(
      <DeclinedRequestsCard
        requests={requests}
        hasMore={true}
        collapsed={false}
        busyAction={null}
        onToggle={vi.fn()}
        onAllowReRequest={vi.fn()}
        onDismiss={vi.fn()}
      />
    );
    expect(expandedHtml).toContain('aria-expanded="true"');
    expect(expandedHtml).toContain('Dave');
    expect(expandedHtml).toContain('@dave');
    expect(expandedHtml).toContain('Allow re-request');
    expect(expandedHtml).toContain('Dismiss');
    expect(expandedHtml).toContain('Showing the 100 most recent declined requests.');
    expect(expandedHtml).not.toContain('>Accept<');
    expect(expandedHtml).not.toContain('<img');
  });
});
