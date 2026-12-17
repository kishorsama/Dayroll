import sem8TemplateJson from '../data/sem8Template.json';
import { sanitizeBackupPayload } from '../../shared/backupPayload.mjs';
import type { BackupPayloadV1 } from '../types';
import { isDateInSemester } from './attendance';
import { parseLocalDate } from './time';

export interface AttendancePresetTemplate {
  id: string;
  name: string;
  shortName: string;
  description: string;
  filename: string;
  payload: BackupPayloadV1;
}

export const SEM8_TEMPLATE_ID = 'sem8-engineering';

export const ATTENDANCE_PRESET_TEMPLATES: readonly AttendancePresetTemplate[] = [
  {
    id: SEM8_TEMPLATE_ID,
    name: 'Sem 8 Engineering Template',
    shortName: 'Sem 8 template',
    description:
      'Complete college setup with Sem 7 & Sem 8, 6 subjects (DL, AAI, SSMA & Labs), 4 daily slot presets, and sample sessions.',
    filename: 'sem8-attendance-template.json',
    payload: sem8TemplateJson as BackupPayloadV1,
  },
];

export function getPresetTemplateById(
  id: string
): AttendancePresetTemplate | undefined {
  return ATTENDANCE_PRESET_TEMPLATES.find((t) => t.id === id);
}

export function downloadJsonFile(content: string, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadPresetTemplate(
  template: AttendancePresetTemplate,
  options: { includeSessions?: boolean } = {}
): void {
  const payload = buildPresetTemplatePayload(template, options);
  downloadJsonFile(JSON.stringify(payload, null, 2), template.filename);
}

/**
 * Builds a validated deep clone of a preset template, optionally omitting sample sessions
 * so users can start with the template's subjects, statuses, slot presets, and semesters cleanly.
 */
export function buildPresetTemplatePayload(
  template: AttendancePresetTemplate,
  options: { includeSessions?: boolean } = {}
): BackupPayloadV1 {
  const includeSessions = options.includeSessions ?? true;
  const sanitized = sanitizeBackupPayload(template.payload);
  if (!sanitized) {
    throw new Error(`Template "${template.id}" is invalid.`);
  }
  const cloned = sanitized as unknown as BackupPayloadV1;
  if (!includeSessions) {
    return {
      ...cloned,
      sessions: [],
    };
  }
  return cloned;
}

/**
 * Chooses a sensible timeline anchor date after loading a template:
 * keeps today's date when it already falls inside the template's active semester,
 * otherwise jumps to the latest sample session date (or active semester start).
 */
export function resolveTemplateAnchorDate(
  payload: BackupPayloadV1,
  todayStr: string
): Date | null {
  const semesters = payload.semesters ?? [];
  const activeSemesterId = payload.settings?.active_semester_id ?? null;
  const activeSemester = activeSemesterId
    ? semesters.find((s) => s.id === activeSemesterId) ?? null
    : null;

  if (activeSemester && isDateInSemester(todayStr, activeSemester)) {
    return null;
  }

  if (payload.sessions.length > 0) {
    let latestDate = payload.sessions[0].date;
    for (const s of payload.sessions) {
      if (s.date > latestDate) latestDate = s.date;
    }
    return parseLocalDate(latestDate);
  }

  if (activeSemester) {
    return parseLocalDate(activeSemester.start_date);
  }

  return null;
}
