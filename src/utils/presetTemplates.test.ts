import { describe, expect, it } from 'vitest';
import { isValidBackupPayload } from '../../shared/backupPayload.mjs';
import {
  ATTENDANCE_PRESET_TEMPLATES,
  buildPresetTemplatePayload,
  getPresetTemplateById,
  resolveTemplateAnchorDate,
  SEM8_TEMPLATE_ID,
} from './presetTemplates';
import { formatLocalDate } from './time';

describe('presetTemplates', () => {
  it('validates all built-in JSON templates against BackupPayloadV1 schema', () => {
    expect(ATTENDANCE_PRESET_TEMPLATES.length).toBeGreaterThanOrEqual(1);
    for (const template of ATTENDANCE_PRESET_TEMPLATES) {
      expect(isValidBackupPayload(template.payload)).toBe(true);
    }

    const sem8 = getPresetTemplateById(SEM8_TEMPLATE_ID);
    expect(sem8).toBeDefined();
    expect(sem8!.payload.subjects).toHaveLength(6);
    expect(sem8!.payload.statuses).toHaveLength(3);
    const offStatus = sem8!.payload.statuses.find((s) => s.label === 'Off');
    expect(offStatus?.category).toBe('EXCLUDED');
    expect(sem8!.payload.slotTypes).toHaveLength(4);
    expect(sem8!.payload.sessions).toHaveLength(11);
    expect(sem8!.payload.semesters).toHaveLength(2);
  });

  it('builds isolated payload clones with or without sample sessions', () => {
    const sem8 = getPresetTemplateById(SEM8_TEMPLATE_ID)!;

    const full = buildPresetTemplatePayload(sem8, { includeSessions: true });
    expect(full.sessions).toHaveLength(11);
    expect(full.subjects).toHaveLength(6);
    expect(full.slotTypes).toHaveLength(4);
    expect(isValidBackupPayload(full)).toBe(true);

    const structureOnly = buildPresetTemplatePayload(sem8, {
      includeSessions: false,
    });
    expect(structureOnly.sessions).toHaveLength(0);
    expect(structureOnly.subjects).toHaveLength(6);
    expect(structureOnly.statuses).toHaveLength(3);
    expect(structureOnly.slotTypes).toHaveLength(4);
    expect(structureOnly.semesters).toHaveLength(2);
    expect(isValidBackupPayload(structureOnly)).toBe(true);

    // Mutating returned clone never mutates the bundled source template
    full.subjects[0].name = 'Mutated';
    expect(sem8.payload.subjects[0].name).toBe('DL Lab');
  });

  it('keeps today inside active semester or navigates to latest sample session outside it', () => {
    const sem8 = getPresetTemplateById(SEM8_TEMPLATE_ID)!;
    const full = buildPresetTemplatePayload(sem8, { includeSessions: true });

    // Inside Sem 8 (2026-12-07..2027-04-30) -> stay on current date
    expect(resolveTemplateAnchorDate(full, '2026-12-17')).toBeNull();

    // Outside Sem 8 with sessions -> jump to latest sample session (2026-12-16)
    const outsideWithSessions = resolveTemplateAnchorDate(full, '2028-01-10');
    expect(outsideWithSessions).not.toBeNull();
    expect(formatLocalDate(outsideWithSessions!)).toBe('2026-12-16');

    // Outside Sem 8 without sessions -> jump to active semester start (2026-12-07)
    const structureOnly = buildPresetTemplatePayload(sem8, {
      includeSessions: false,
    });
    const outsideNoSessions = resolveTemplateAnchorDate(
      structureOnly,
      '2028-01-10'
    );
    expect(outsideNoSessions).not.toBeNull();
    expect(formatLocalDate(outsideNoSessions!)).toBe('2026-12-07');
  });
});

