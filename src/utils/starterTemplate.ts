import type { FileSyncStatus } from '../db/fileSync';
import type { Status, StatusCategory, Subject } from '../types';
import { filterSubjectsBySemester, getNextStatusSortOrder } from './attendance';
import { pickNextSubjectColor } from './colors';

export interface StarterSubjectPreset {
  key: string;
  name: string;
}

export interface StarterStatusPreset {
  key: string;
  label: string;
  category: StatusCategory;
  color: string;
  description: string;
}

export const STARTER_SUBJECT_PRESETS: readonly StarterSubjectPreset[] = [
  { key: 'dbms', name: 'DBMS' },
  { key: 'ml', name: 'ML' },
  { key: 'iot', name: 'IOT' },
];

export const STARTER_STATUS_PRESETS: readonly StarterStatusPreset[] = [
  {
    key: 'present',
    label: 'Present',
    category: 'ATTENDED',
    color: '#1e8e3e',
    description: 'Counts as attended',
  },
  {
    key: 'absent',
    label: 'Absent',
    category: 'HELD_NOT_ATTENDED',
    color: '#d93025',
    description: 'Counts as missed',
  },
  {
    key: 'off',
    label: 'Off',
    category: 'EXCLUDED',
    color: '#5f6368',
    description: 'Excluded (class off / no % impact)',
  },
];

export const ONBOARDING_DISMISSED_KEY = 'attendance_onboarding_dismissed_v1';

export function readOnboardingDismissed(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(ONBOARDING_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeOnboardingDismissed(dismissed: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (dismissed) {
      localStorage.setItem(ONBOARDING_DISMISSED_KEY, '1');
    } else {
      localStorage.removeItem(ONBOARDING_DISMISSED_KEY);
    }
  } catch {
    // Ignore storage errors (e.g. private mode)
  }
}

export interface OnboardingEligibilityContext {
  isDataLoaded: boolean;
  fileSyncStatus: FileSyncStatus;
  stayOfflineOptOut: boolean;
  subjectCount: number;
  statusCount: number;
  slotTypeCount: number;
  sessionCount: number;
  semesterCount: number;
  dismissed: boolean;
}

/**
 * Determines whether the first-time welcome card should be shown.
 * Waits for IndexedDB and remote sync hydration so returning users never see a false prompt.
 */
export function shouldShowWelcomeOnboarding(ctx: OnboardingEligibilityContext): boolean {
  if (ctx.dismissed || !ctx.isDataLoaded) {
    return false;
  }

  const isBlankWorkspace =
    ctx.subjectCount === 0 &&
    ctx.statusCount === 0 &&
    ctx.slotTypeCount === 0 &&
    ctx.sessionCount === 0 &&
    ctx.semesterCount === 0;

  if (!isBlankWorkspace) {
    return false;
  }

  switch (ctx.fileSyncStatus) {
    case 'checking':
    case 'conflict':
      return false;
    case 'locked':
      return ctx.stayOfflineOptOut;
    case 'synced':
    case 'saving':
    case 'offline':
    case 'error':
      return true;
    default:
      return false;
  }
}

export interface PlanStarterSeedInput {
  existingSubjects: readonly Subject[];
  existingStatuses: readonly Status[];
  subjectKeys?: readonly string[];
  statusKeys?: readonly string[];
  semesterId?: string | null;
  nowMs?: number;
  createId: () => string;
}

export interface PlanStarterSeedResult {
  subjectsToCreate: Subject[];
  statusesToCreate: Status[];
}

/**
 * Builds an idempotent, color-collision-safe batch of starter subjects and statuses
 * without creating duplicates if any items already exist.
 */
export function planStarterTemplateSeed({
  existingSubjects,
  existingStatuses,
  subjectKeys,
  statusKeys,
  semesterId = null,
  nowMs = Date.now(),
  createId,
}: PlanStarterSeedInput): PlanStarterSeedResult {
  const chosenSubjectPresets =
    subjectKeys !== undefined
      ? STARTER_SUBJECT_PRESETS.filter((p) => subjectKeys.includes(p.key))
      : STARTER_SUBJECT_PRESETS;
  const chosenStatusPresets =
    statusKeys !== undefined
      ? STARTER_STATUS_PRESETS.filter((p) => statusKeys.includes(p.key))
      : STARTER_STATUS_PRESETS;

  const existingStatusLabels = new Set(
    existingStatuses.map((st) => st.label.trim().toLowerCase())
  );

  const nextStatusOrder = getNextStatusSortOrder(existingStatuses);
  const statusesToCreate: Status[] = [];
  for (const preset of chosenStatusPresets) {
    const normalized = preset.label.trim().toLowerCase();
    if (existingStatusLabels.has(normalized)) continue;
    existingStatusLabels.add(normalized);
    statusesToCreate.push({
      id: createId(),
      label: preset.label,
      category: preset.category,
      color: preset.color,
      sort_order: nextStatusOrder + statusesToCreate.length,
      created_at: nowMs + statusesToCreate.length,
    });
  }

  const combinedStatuses = [...existingStatuses, ...statusesToCreate];
  const scopedExistingSubjects = filterSubjectsBySemester(
    [...existingSubjects],
    semesterId ?? null
  );
  const existingSubjectNames = new Set(
    scopedExistingSubjects.map((s) => s.name.trim().toLowerCase())
  );

  const colorPool: Pick<Subject, 'name' | 'color'>[] = [...scopedExistingSubjects];
  const subjectsToCreate: Subject[] = [];

  for (const preset of chosenSubjectPresets) {
    const normalized = preset.name.trim().toLowerCase();
    if (existingSubjectNames.has(normalized)) continue;
    existingSubjectNames.add(normalized);

    const color = pickNextSubjectColor(colorPool, preset.name, combinedStatuses);
    const created: Subject = {
      id: createId(),
      name: preset.name,
      color,
      semester_id: semesterId ?? null,
      disabled_mode: 'none',
      disabled_from: null,
      created_at: nowMs + subjectsToCreate.length,
    };
    subjectsToCreate.push(created);
    colorPool.push(created);
  }

  return { subjectsToCreate, statusesToCreate };
}

