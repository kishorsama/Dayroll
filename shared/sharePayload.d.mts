import type { SharePayloadCounts, SharePayloadV1 } from '../src/types';

export const MAX_SHARE_BODY_BYTES: number;
export const VALID_SHARE_TTL_HOURS: readonly number[];
export const DEFAULT_SHARE_TTL_HOURS: number;

export function isValidShareTtlHours(value: unknown): boolean;
export function sanitizeSharePayload(data: unknown): SharePayloadV1 | null;
export function countSharePayloadItems(
  payload: SharePayloadV1 | Record<string, unknown> | null | undefined
): SharePayloadCounts;

