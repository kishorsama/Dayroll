export const MAX_BACKUP_BYTES: number;

export function isValidHexColor(value: unknown): value is string;
export function isValidDateStr(value: unknown): value is string;
export function isValidTimeStr(value: unknown): value is string;
export function sanitizeBackupPayload(data: unknown): Record<string, unknown> | null;
export function isValidBackupPayload(data: unknown): boolean;
