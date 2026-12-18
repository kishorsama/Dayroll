import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session, Status } from '../types';

const mockState = vi.hoisted(() => {
  let seq = 0;
  const statuses = new Map<string, Status>();
  const sessions = new Map<string, Session>();
  const scheduleFileSync = vi.fn();

  const db = {
    statuses: {
      async toArray() {
        return Array.from(statuses.values());
      },
      async get(id: string) {
        return statuses.get(id);
      },
      async add(item: Status) {
        statuses.set(item.id, item);
        return item.id;
      },
      async update(id: string, patch: Partial<Status>) {
        const cur = statuses.get(id);
        if (!cur) return 0;
        statuses.set(id, { ...cur, ...patch });
        return 1;
      },
      async delete(id: string) {
        statuses.delete(id);
      },
    },
    sessions: {
      where(field: keyof Session) {
        return {
          equals(val: unknown) {
            const matches = () =>
              Array.from(sessions.values()).filter((s) => s[field] === val);
            return {
              async count() {
                return matches().length;
              },
              async delete() {
                const items = matches();
                for (const item of items) {
                  sessions.delete(item.id);
                }
                return items.length;
              },
              async modify(patch: Partial<Session>) {
                const items = matches();
                for (const item of items) {
                  sessions.set(item.id, { ...item, ...patch });
                }
                return items.length;
              },
            };
          },
        };
      },
    },
    async transaction<T>(_mode: string, _tables: unknown, fn: () => Promise<T>): Promise<T> {
      return fn();
    },
  };

  return {
    statuses,
    sessions,
    scheduleFileSync,
    db,
    createId: () => `id-${++seq}`,
    resetSeq: () => {
      seq = 0;
    },
  };
});

vi.mock('../db/database', () => ({
  db: mockState.db,
  createId: mockState.createId,
  DEFAULT_SETTINGS: {
    id: 'default',
    timeline_start_hour: 7,
    timeline_end_hour: 20,
    target_percentage: 75,
    week_starts_on: 0,
    active_semester_id: null,
  },
}));

vi.mock('../db/fileSync', () => ({
  scheduleFileSync: mockState.scheduleFileSync,
}));

import {
  deleteStatus,
  ensurePendingStatus,
  saveStatus,
} from './useAttendanceData';

describe('status deletion and default Pending protection', () => {
  beforeEach(() => {
    mockState.statuses.clear();
    mockState.sessions.clear();
    mockState.scheduleFileSync.mockClear();
    mockState.resetSeq();
  });

  it('creates Pending automatically once when missing and prevents deleting or renaming it away', async () => {
    mockState.statuses.set('st-p', {
      id: 'st-p',
      label: 'Present',
      category: 'ATTENDED',
      color: '#1e8e3e',
      sort_order: 0,
      created_at: 1,
    });

    const pending = await ensurePendingStatus();
    expect(pending.label).toBe('Pending');
    expect(pending.category).toBe('EXCLUDED');
    expect(mockState.scheduleFileSync).toHaveBeenCalledTimes(1);

    // Second call is idempotent
    const again = await ensurePendingStatus();
    expect(again.id).toBe(pending.id);
    expect(mockState.scheduleFileSync).toHaveBeenCalledTimes(1);

    // Attempting to delete Pending throws
    await expect(deleteStatus(pending.id)).rejects.toThrow(
      'The default Pending status cannot be deleted.'
    );
    expect(mockState.statuses.has(pending.id)).toBe(true);

    // Editing Pending allows color customization while keeping label & category locked
    const updated = await saveStatus({
      id: pending.id,
      label: 'Renamed',
      category: 'ATTENDED',
      color: '#1a73e8',
    });
    expect(updated.label).toBe('Pending');
    expect(updated.category).toBe('EXCLUDED');
    expect(updated.color).toBe('#1a73e8');
  });

  it('defaults to reassigning affected sessions to Pending when deleting a status', async () => {
    mockState.statuses.set('st-late', {
      id: 'st-late',
      label: 'Late',
      category: 'ATTENDED',
      color: '#fb8c00',
      sort_order: 0,
      created_at: 1,
    });
    mockState.statuses.set('st-pend', {
      id: 'st-pend',
      label: 'Pending',
      category: 'EXCLUDED',
      color: '#5f6368',
      sort_order: 1,
      created_at: 2,
    });
    mockState.sessions.set('sess-1', {
      id: 'sess-1',
      date: '2026-12-18',
      start_time: '09:00',
      end_time: '10:00',
      subject_id: 'subj-1',
      status_id: 'st-late',
      points: 1,
      created_at: 10,
      updated_at: 10,
    });

    const result = await deleteStatus('st-late', { mode: 'reassign' });
    expect(result).toEqual({
      deletedCount: 0,
      reassignedCount: 1,
      targetStatusLabel: 'Pending',
    });
    expect(mockState.statuses.has('st-late')).toBe(false);
    expect(mockState.sessions.get('sess-1')?.status_id).toBe('st-pend');
  });

  it('supports reassigning to another chosen status or explicitly deleting sessions', async () => {
    mockState.statuses.set('st-present', {
      id: 'st-present',
      label: 'Present',
      category: 'ATTENDED',
      color: '#1e8e3e',
      sort_order: 0,
      created_at: 1,
    });
    mockState.statuses.set('st-late', {
      id: 'st-late',
      label: 'Late',
      category: 'ATTENDED',
      color: '#fb8c00',
      sort_order: 1,
      created_at: 2,
    });
    mockState.statuses.set('st-absent', {
      id: 'st-absent',
      label: 'Absent',
      category: 'HELD_NOT_ATTENDED',
      color: '#d93025',
      sort_order: 2,
      created_at: 3,
    });

    mockState.sessions.set('sess-1', {
      id: 'sess-1',
      date: '2026-12-18',
      start_time: '09:00',
      end_time: '10:00',
      subject_id: 'subj-1',
      status_id: 'st-late',
      points: 1,
      created_at: 10,
      updated_at: 10,
    });
    mockState.sessions.set('sess-2', {
      id: 'sess-2',
      date: '2026-12-18',
      start_time: '11:00',
      end_time: '12:00',
      subject_id: 'subj-1',
      status_id: 'st-absent',
      points: 1,
      created_at: 11,
      updated_at: 11,
    });

    // Reassign Late -> Present
    const reassigned = await deleteStatus('st-late', {
      mode: 'reassign',
      targetStatusId: 'st-present',
    });
    expect(reassigned).toEqual({
      deletedCount: 0,
      reassignedCount: 1,
      targetStatusLabel: 'Present',
    });
    expect(mockState.sessions.get('sess-1')?.status_id).toBe('st-present');

    // Delete Absent + its session
    const deleted = await deleteStatus('st-absent', { mode: 'delete_sessions' });
    expect(deleted).toEqual({
      deletedCount: 1,
      reassignedCount: 0,
      targetStatusLabel: null,
    });
    expect(mockState.statuses.has('st-absent')).toBe(false);
    expect(mockState.sessions.has('sess-2')).toBe(false);
    expect(mockState.sessions.has('sess-1')).toBe(true);
  });
});

