import type { StatusCategory } from '../types';

export interface GCalSwatch {
  name: string;
  hex: string;
}

export const GCAL_SWATCHES: GCalSwatch[] = [
  { name: 'Peacock', hex: '#039be5' },
  { name: 'Blueberry', hex: '#3f51b5' },
  { name: 'Basil', hex: '#0b8043' },
  { name: 'Sage', hex: '#33b679' },
  { name: 'Tomato', hex: '#d50000' },
  { name: 'Flamingo', hex: '#e67c73' },
  { name: 'Tangerine', hex: '#f4511e' },
  { name: 'Banana', hex: '#f6bf26' },
  { name: 'Grape', hex: '#8e24aa' },
  { name: 'Lavender', hex: '#7986cb' },
  { name: 'Graphite', hex: '#616161' },
];

export const CATEGORY_DEFAULT_COLOR: Record<StatusCategory, string> = {
  ATTENDED: '#0b8043',
  HELD_NOT_ATTENDED: '#d50000',
  EXCLUDED: '#616161',
};

export const CATEGORY_META: Record<
  StatusCategory,
  { label: string; shortDesc: string }
> = {
  ATTENDED: {
    label: 'Attended',
    shortDesc: 'Counts toward numerator & denominator',
  },
  HELD_NOT_ATTENDED: {
    label: 'Held · Not Attended',
    shortDesc: 'Counts toward denominator only (e.g. Absent)',
  },
  EXCLUDED: {
    label: 'Excluded',
    shortDesc: 'Does not affect percentage (e.g. Holiday, Cancelled)',
  },
};

export function getReadableTextColor(hexColor: string): '#ffffff' | '#1f1f1f' {
  const clean = hexColor.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (full.length !== 6) return '#ffffff';

  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;

  const toLinear = (c: number) =>
    c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

  const lum = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return lum > 0.44 ? '#1f1f1f' : '#ffffff';
}

