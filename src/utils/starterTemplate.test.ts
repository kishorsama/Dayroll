import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Status, Subject } from '../types';
import {
  ONBOARDING_DISMISSED_KEY,
  planStarterTemplateSeed,
  readOnboardingDismissed,
  shouldShowWelcomeOnboarding,
  STARTER_STATUS_PRESETS,
  STARTER_SUBJECT_PRESETS,
  writeOnboardingDismissed,
} from './starterTemplate';

function installLocalStorageMock() {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    value: {
      getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
      setItem: (key: string, value: string) => {
        store.set(key, String(value));
      },
      removeItem: (key: string) => {
        store.delete(key);
      },
    },
    configurable: true,
    writable: true,
  });
  return store;
}

describe('starterTemplate planning & onboarding eligibility', () => {
  beforeEach(() => {
    installLocalStorageMock();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('plans DBMS, ML, IOT and Present, Absent, Off (Excluded) on an empty workspace', () => {
    let seq = 0;
    const result = planStarterTemplateSeed({
      existingSubjects: [],
      existingStatuses: [],
      nowMs: 1000,
      createId: () => `id-${++seq}`,
    });

    expect(result.subjectsToCreate.map((s) => s.name)).toEqual(['DBMS', 'ML', 'IOT']);
    expect(result.subjectsToCreate.every((s) => s.disabled_mode === 'none')).toBe(true);
    expect(result.subjectsToCreate.every((s) => s.semester_id === null)).toBe(true);

    // Ensure distinct colors across starter subjects and no collision with starter statuses
    const subjectColors = result.subjectsToCreate.map((s) => s.color.toLowerCase());
    const statusColors = new Set(
      result.statusesToCreate.map((st) => st.color.toLowerCase())
    );
    expect(new Set(subjectColors).size).toBe(3);
    for (const c of subjectColors) {
      expect(statusColors.has(c)).toBe(false);
    }

    expect(
      result.statusesToCreate.map((st) => ({
        label: st.label,
        category: st.category,
      }))
    ).toEqual([
      { label: 'Present', category: 'ATTENDED' },
      { label: 'Absent', category: 'HELD_NOT_ATTENDED' },
      { label: 'Off', category: 'EXCLUDED' },
    ]);
  });

  it('is idempotent and skips duplicates case-insensitively', () => {
    const existingSubjects: Subject[] = [
      {
        id: 'subj-1',
        name: ' dbms ',
        color: '#1a73e8',
        semester_id: null,
        disabled_mode: 'none',
        disabled_from: null,
        created_at: 1,
      },
    ];
    const existingStatuses: Status[] = [
      {
        id: 'stat-1',
        label: 'present',
        category: 'ATTENDED',
        color: '#1e8e3e',
        created_at: 1,
      },
    ];

    let seq = 0;
    const result = planStarterTemplateSeed({
      existingSubjects,
      existingStatuses,
      nowMs: 2000,
      createId: () => `id-${++seq}`,
    });

    expect(result.subjectsToCreate.map((s) => s.name)).toEqual(['ML', 'IOT']);
    expect(result.statusesToCreate.map((st) => st.label)).toEqual(['Absent', 'Off']);

    // Re-running with combined records yields empty seed lists
    const secondRun = planStarterTemplateSeed({
      existingSubjects: [...existingSubjects, ...result.subjectsToCreate],
      existingStatuses: [...existingStatuses, ...result.statusesToCreate],
      createId: () => `id-${++seq}`,
    });
    expect(secondRun.subjectsToCreate).toEqual([]);
    expect(secondRun.statusesToCreate).toEqual([]);
  });

  it('supports selective subjectKeys / statusKeys and semester scoping', () => {
    const sem1Subject: Subject = {
      id: 'subj-sem1',
      name: 'DBMS',
      color: '#1a73e8',
      semester_id: 'sem-1',
      disabled_mode: 'none',
      disabled_from: null,
      created_at: 1,
    };

    let seq = 0;
    const sem2Plan = planStarterTemplateSeed({
      existingSubjects: [sem1Subject],
      existingStatuses: [],
      subjectKeys: ['dbms', 'iot'],
      statusKeys: ['off'],
      semesterId: 'sem-2',
      createId: () => `id-${++seq}`,
    });

    // DBMS in sem-1 does not block creating DBMS in sem-2
    expect(sem2Plan.subjectsToCreate.map((s) => s.name)).toEqual(['DBMS', 'IOT']);
    expect(sem2Plan.subjectsToCreate.every((s) => s.semester_id === 'sem-2')).toBe(true);
    expect(sem2Plan.statusesToCreate.map((st) => st.label)).toEqual(['Off']);

    // Subjects-only seed (used when clicking "Add DBMS, ML, IOT")
    const subjectsOnly = planStarterTemplateSeed({
      existingSubjects: [],
      existingStatuses: [],
      subjectKeys: STARTER_SUBJECT_PRESETS.map((p) => p.key),
      statusKeys: [],
      createId: () => `id-${++seq}`,
    });
    expect(subjectsOnly.subjectsToCreate).toHaveLength(3);
    expect(subjectsOnly.statusesToCreate).toHaveLength(0);

    // Statuses-only seed (used when clicking "Add Present, Absent, Off")
    const statusesOnly = planStarterTemplateSeed({
      existingSubjects: [],
      existingStatuses: [],
      subjectKeys: [],
      statusKeys: STARTER_STATUS_PRESETS.map((p) => p.key),
      createId: () => `id-${++seq}`,
    });
    expect(statusesOnly.subjectsToCreate).toHaveLength(0);
    expect(statusesOnly.statusesToCreate).toHaveLength(3);
  });

  it('shows welcome onboarding only when loaded, blank, settled, and not dismissed', () => {
    const base = {
      isDataLoaded: true,
      fileSyncStatus: 'synced' as const,
      stayOfflineOptOut: false,
      subjectCount: 0,
      statusCount: 0,
      slotTypeCount: 0,
      sessionCount: 0,
      semesterCount: 0,
      dismissed: false,
    };

    expect(shouldShowWelcomeOnboarding(base)).toBe(true);
    expect(shouldShowWelcomeOnboarding({ ...base, fileSyncStatus: 'offline' })).toBe(true);
    expect(shouldShowWelcomeOnboarding({ ...base, fileSyncStatus: 'checking' })).toBe(false);
    expect(shouldShowWelcomeOnboarding({ ...base, fileSyncStatus: 'conflict' })).toBe(false);
    expect(shouldShowWelcomeOnboarding({ ...base, fileSyncStatus: 'locked' })).toBe(false);
    expect(
      shouldShowWelcomeOnboarding({
        ...base,
        fileSyncStatus: 'locked',
        stayOfflineOptOut: true,
      })
    ).toBe(true);
    expect(shouldShowWelcomeOnboarding({ ...base, isDataLoaded: false })).toBe(false);
    expect(shouldShowWelcomeOnboarding({ ...base, dismissed: true })).toBe(false);
    expect(shouldShowWelcomeOnboarding({ ...base, subjectCount: 1 })).toBe(false);
    expect(shouldShowWelcomeOnboarding({ ...base, statusCount: 1 })).toBe(false);
    expect(shouldShowWelcomeOnboarding({ ...base, sessionCount: 1 })).toBe(false);
  });

  it('persists and clears onboarding dismissal flag cleanly', () => {
    expect(readOnboardingDismissed()).toBe(false);
    writeOnboardingDismissed(true);
    expect(globalThis.localStorage.getItem(ONBOARDING_DISMISSED_KEY)).toBe('1');
    expect(readOnboardingDismissed()).toBe(true);
    writeOnboardingDismissed(false);
    expect(readOnboardingDismissed()).toBe(false);
  });
});

