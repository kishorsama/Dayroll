import type { CSSProperties } from 'react';
import type { StatusCategory, Subject } from '../types';

export interface GCalSwatch {
  name: string;
  hex: string;
}

export const STATUS_SWATCHES: GCalSwatch[] = [
  { name: 'Emerald', hex: '#1e8e3e' },
  { name: 'Forest', hex: '#0b8043' },
  { name: 'Mint', hex: '#00897b' },
  { name: 'Tomato', hex: '#d93025' },
  { name: 'Crimson', hex: '#d50000' },
  { name: 'Amber', hex: '#f29900' },
  { name: 'Sky', hex: '#039be5' },
  { name: 'Slate Grey', hex: '#5f6368' },
];

export const SUBJECT_SWATCHES: GCalSwatch[] = [
  { name: 'Cobalt', hex: '#1a73e8' },
  { name: 'Indigo', hex: '#3949ab' },
  { name: 'Periwinkle', hex: '#5c6bc0' },
  { name: 'Steel', hex: '#546e7a' },
  { name: 'Apricot', hex: '#fb8c00' },
  { name: 'Cocoa', hex: '#8d6e63' },
  { name: 'Aqua', hex: '#0097a7' },
  { name: 'Deep Violet', hex: '#5e35b1' },
  { name: 'Gold', hex: '#f9a825' },
  { name: 'Blue Grey', hex: '#78909c' },
];

export const SUBJECT_COLOR_PAIRS: readonly [string, string][] = [
  ['#1a73e8', '#3949ab'], // Cobalt & Indigo
  ['#5c6bc0', '#546e7a'], // Periwinkle & Steel
  ['#fb8c00', '#8d6e63'], // Apricot & Cocoa
  ['#0097a7', '#5e35b1'], // Aqua & Deep Violet
  ['#f9a825', '#78909c'], // Gold & Blue Grey
];

export const DEFAULT_SUBJECT_COLOR = '#1a73e8';

export const CATEGORY_DEFAULT_COLOR: Record<StatusCategory, string> = {
  ATTENDED: '#1e8e3e',
  HELD_NOT_ATTENDED: '#d93025',
  EXCLUDED: '#80868b',
};

export const STATUS_CATEGORIES: readonly StatusCategory[] = [
  'ATTENDED',
  'HELD_NOT_ATTENDED',
  'EXCLUDED',
];

export const CATEGORY_META: Record<
  StatusCategory,
  { label: string; shortDesc: string }
> = {
  ATTENDED: {
    label: 'Attended',
    shortDesc: 'Counts as attended in percentage (e.g. Present)',
  },
  HELD_NOT_ATTENDED: {
    label: 'Held · Not Attended',
    shortDesc: 'Counts as missed in percentage (e.g. Absent)',
  },
  EXCLUDED: {
    label: 'Excluded',
    shortDesc: 'Does not affect percentage (e.g. Holiday, Cancelled)',
  },
};

function parseHexRgb(hexColor: string): [number, number, number] | null {
  const clean = hexColor.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

export function isValidHexColor(value: unknown): value is string {
  return typeof value === 'string' && parseHexRgb(value) !== null;
}

function mixHexWithRgb(
  hexColor: string,
  targetRgb: readonly [number, number, number],
  targetRatio: number,
  fallbackHex: string
): string {
  const rgb = parseHexRgb(hexColor);
  if (!rgb) return fallbackHex;
  const clamped = Math.max(0, Math.min(1, targetRatio));
  const mix = (c: number, t: number) => Math.round(c + (t - c) * clamped);
  const toHex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toHex(mix(rgb[0], targetRgb[0]))}${toHex(mix(rgb[1], targetRgb[1]))}${toHex(mix(rgb[2], targetRgb[2]))}`;
}

/** Mixes a hex color toward white (ratio 0 = original, 1 = pure white) for pastel card fills. */
export function mixHexWithWhite(hexColor: string, whiteRatio = 0.85): string {
  return mixHexWithRgb(hexColor, [255, 255, 255], whiteRatio, '#e8f0fe');
}

function mixHexWithDarkSurface(hexColor: string, darkRatio = 0.72): string {
  return mixHexWithRgb(hexColor, [30, 32, 36], darkRatio, '#20242c');
}

export function hexToRgba(hexColor: string, alpha: number): string {
  const rgb = parseHexRgb(hexColor);
  if (!rgb) return `rgba(0, 0, 0, ${alpha})`;
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamped})`;
}

/** Adjusts a hex color so badges stay readable against light pastel or dark card backgrounds. */
export function getBadgeInkColor(hexColor: string, isDark = false): string {
  const rgb = parseHexRgb(hexColor);
  if (!rgb) return isDark ? '#e3e3e3' : '#1f1f1f';
  const [r, g, b] = rgb.map((v) => v / 255);
  const toLin = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
  if (isDark) {
    return mixHexWithWhite(hexColor, lum < 0.45 ? 0.54 : 0.3);
  }
  // If bright (e.g. yellow/cyan), darken toward ink so badge text stays legible on pastel bg
  if (lum > 0.32) {
    const scale = 0.48;
    const toHex = (n: number) =>
      Math.max(0, Math.round(n * scale))
        .toString(16)
        .padStart(2, '0');
    return `#${toHex(rgb[0])}${toHex(rgb[1])}${toHex(rgb[2])}`;
  }
  return hexColor;
}

export function getReadableTextColor(hexColor: string): '#ffffff' | '#1f1f1f' {
  const rgb = parseHexRgb(hexColor);
  if (!rgb) return '#ffffff';
  const [r, g, b] = rgb.map((v) => v / 255);

  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.44 ? '#1f1f1f' : '#ffffff';
}

/** Shared Google Calendar-style pill background & border styling by subject + status category. */
export function getPillContainerStyle(
  subjectColor: string,
  statusColor: string,
  statusCategory?: StatusCategory,
  isDark = false
): CSSProperties {
  if (isDark) {
    const darkFill = mixHexWithDarkSurface(subjectColor, 0.72);
    if (statusCategory === 'HELD_NOT_ATTENDED') {
      const stripeTint = hexToRgba(statusColor, 0.18);
      return {
        backgroundColor: mixHexWithDarkSurface(subjectColor, 0.75),
        backgroundImage: `repeating-linear-gradient(-45deg, transparent, transparent 6px, ${stripeTint} 6px, ${stripeTint} 12px)`,
        border: `1.5px solid ${hexToRgba(statusColor, 0.68)}`,
      };
    }
    if (statusCategory === 'EXCLUDED') {
      return {
        backgroundColor: mixHexWithRgb(subjectColor, [27, 28, 31], 0.82, '#1b1c1f'),
        border: `1.5px dashed ${hexToRgba(statusColor, 0.6)}`,
      };
    }
    return {
      backgroundColor: darkFill,
      border: `1px solid ${hexToRgba(subjectColor, 0.35)}`,
    };
  }

  const basePastel = mixHexWithWhite(subjectColor, 0.86);
  if (statusCategory === 'HELD_NOT_ATTENDED') {
    const stripeTint = hexToRgba(statusColor, 0.09);
    return {
      backgroundColor: basePastel,
      backgroundImage: `repeating-linear-gradient(-45deg, transparent, transparent 6px, ${stripeTint} 6px, ${stripeTint} 12px)`,
      border: `1.5px solid ${hexToRgba(statusColor, 0.52)}`,
    };
  }
  if (statusCategory === 'EXCLUDED') {
    return {
      backgroundColor: mixHexWithWhite(subjectColor, 0.92),
      border: `1.5px dashed ${hexToRgba(statusColor, 0.55)}`,
    };
  }
  return {
    backgroundColor: basePastel,
    border: '1px solid rgba(0, 0, 0, 0.07)',
  };
}

/** Shared status chip styling inside session pills. */
export function getStatusBadgeStyle(
  statusColor: string,
  statusCategory?: StatusCategory,
  isDark = false
): CSSProperties {
  if (statusCategory === 'HELD_NOT_ATTENDED') {
    return {
      backgroundColor: statusColor,
      color: getReadableTextColor(statusColor),
    };
  }
  if (statusCategory === 'EXCLUDED') {
    return {
      backgroundColor: isDark ? '#282a2e' : '#f1f3f4',
      color: getBadgeInkColor(statusColor, isDark),
      border: `1px dashed ${hexToRgba(statusColor, isDark ? 0.6 : 0.5)}`,
    };
  }
  if (isDark) {
    return {
      backgroundColor: mixHexWithDarkSurface(statusColor, 0.72),
      color: getBadgeInkColor(statusColor, true),
      border: `1px solid ${hexToRgba(statusColor, 0.45)}`,
    };
  }
  return {
    backgroundColor: mixHexWithWhite(statusColor, 0.85),
    color: getBadgeInkColor(statusColor),
    border: `1px solid ${mixHexWithWhite(statusColor, 0.65)}`,
  };
}

function getBaseSubjectKey(name: string): { base: string; isLab: boolean } {
  const labPattern = /\s+(lab|practical|pr|tut|tutorial)$/i;
  const isLab = labPattern.test(name.trim());
  const base = name.trim().replace(labPattern, '').trim().toLowerCase();
  return { base: base || name.trim().toLowerCase(), isLab };
}

/**
 * Picks a distinct color for a new subject, pairing Lecture + Lab names when possible
 * while avoiding colors already used by subjects or statuses.
 */
export function pickNextSubjectColor(
  existingSubjects: Pick<Subject, 'name' | 'color'>[],
  newName: string,
  existingStatuses: { color: string }[] = []
): string {
  const { base, isLab } = getBaseSubjectKey(newName);
  const used = new Set([
    ...existingSubjects
      .map((s) => s.color?.toLowerCase())
      .filter((c): c is string => Boolean(c)),
    ...existingStatuses
      .map((st) => st.color?.toLowerCase())
      .filter((c): c is string => Boolean(c)),
  ]);

  // Check if sibling Lecture/Lab exists and pair with it
  const sibling = existingSubjects.find(
    (s) => getBaseSubjectKey(s.name).base === base && isValidHexColor(s.color)
  );
  if (sibling) {
    const siblingLower = sibling.color.toLowerCase();
    const pair = SUBJECT_COLOR_PAIRS.find(
      ([a, b]) => a.toLowerCase() === siblingLower || b.toLowerCase() === siblingLower
    );
    if (pair) {
      const candidate = pair[0].toLowerCase() === siblingLower ? pair[1] : pair[0];
      if (!used.has(candidate.toLowerCase())) return candidate;
    }
  }

  // Otherwise choose an unused color from the next available pair
  for (const pair of SUBJECT_COLOR_PAIRS) {
    const primary = isLab ? pair[1] : pair[0];
    const secondary = isLab ? pair[0] : pair[1];
    if (!used.has(primary.toLowerCase())) return primary;
    if (!used.has(secondary.toLowerCase())) return secondary;
  }

  const allHexes = SUBJECT_SWATCHES.map((s) => s.hex).filter(
    (hex) => !existingStatuses.some((st) => st.color.toLowerCase() === hex.toLowerCase())
  );
  const pool = allHexes.length > 0 ? allHexes : SUBJECT_SWATCHES.map((s) => s.hex);
  return pool[existingSubjects.length % pool.length];
}

export type MaybeColoredSubject = Omit<Subject, 'color'> & { color?: string };

/**
 * Ensures every subject has a valid hex color, auto-assigning paired Google Calendar colors
 * for legacy records that lack `color` (and avoiding collisions with status colors).
 */
export function normalizeSubjectColors(
  subjects: MaybeColoredSubject[],
  existingStatuses: { color: string }[] = []
): {
  subjects: Subject[];
  changed: boolean;
} {
  let changed = false;
  const resolved: Subject[] = [];
  const basePairMap = new Map<string, readonly [string, string]>();

  const statusColors = new Set(
    existingStatuses
      .map((st) => (isValidHexColor(st.color) ? st.color.toLowerCase() : null))
      .filter((c): c is string => Boolean(c))
  );

  // Pre-seed used colors for subjects that already have non-colliding colors
  const usedColors = new Set([
    ...subjects
      .map((s) => (isValidHexColor(s.color) ? s.color.toLowerCase() : null))
      .filter((c): c is string => Boolean(c)),
    ...statusColors,
  ]);

  for (const subj of subjects) {
    if (isValidHexColor(subj.color)) {
      resolved.push({ ...subj, color: subj.color });
      continue;
    }

    changed = true;
    const { base, isLab } = getBaseSubjectKey(subj.name);
    let pair = basePairMap.get(base);
    if (!pair) {
      pair =
        SUBJECT_COLOR_PAIRS.find(
          ([a, b]) =>
            !usedColors.has(a.toLowerCase()) && !usedColors.has(b.toLowerCase())
        ) ??
        SUBJECT_COLOR_PAIRS[basePairMap.size % SUBJECT_COLOR_PAIRS.length];
      basePairMap.set(base, pair);
    }

    const preferred = isLab ? pair[1] : pair[0];
    const fallback = isLab ? pair[0] : pair[1];
    const chosen = !usedColors.has(preferred.toLowerCase())
      ? preferred
      : !usedColors.has(fallback.toLowerCase())
        ? fallback
        : pickNextSubjectColor(resolved, subj.name, existingStatuses);

    usedColors.add(chosen.toLowerCase());
    resolved.push({ ...subj, color: chosen });
  }

  return { subjects: resolved, changed };
}
