export const MAX_BACKUP_BYTES = 10 * 1024 * 1024; // 10 MB

/**
 * Validates the BackupPayloadV1 JSON structure used across local file storage and Cloudflare D1 sync.
 */
export function isValidBackupPayload(data) {
  return (
    Boolean(data) &&
    typeof data === 'object' &&
    data.version === 1 &&
    Array.isArray(data.subjects) &&
    Array.isArray(data.statuses) &&
    Array.isArray(data.slotTypes) &&
    Array.isArray(data.sessions) &&
    (data.semesters === undefined || Array.isArray(data.semesters))
  );
}

