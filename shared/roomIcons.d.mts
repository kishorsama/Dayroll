export type ParsedRoomIcon =
  | { kind: 'mdi'; slug: string }
  | { kind: 'emoji'; emoji: string };

export const CURATED_MDI_SLUGS: readonly string[];
export const CURATED_EMOJIS: readonly string[];
export const ROOM_ICON_COLOR_SWATCHES: readonly { name: string; hex: string }[];

export function formatMdiRoomIcon(slug: string): string;
export function formatEmojiRoomIcon(emoji: string): string;
export function parseRoomIcon(value: unknown): ParsedRoomIcon | null;
export function isValidRoomIcon(value: unknown): value is string;
export function normalizeRoomIconInput(
  value: unknown
): { ok: true; value: string | null } | { ok: false; error: string };
export function normalizeRoomIconColorInput(
  value: unknown
): { ok: true; value: string | null } | { ok: false; error: string };

