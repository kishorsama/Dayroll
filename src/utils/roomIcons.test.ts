import { describe, expect, it } from 'vitest';
import {
  CURATED_EMOJIS,
  CURATED_MDI_SLUGS,
  isValidRoomIcon,
  normalizeRoomIconColorInput,
  normalizeRoomIconInput,
  parseRoomIcon,
} from '../../shared/roomIcons.mjs';
import {
  MDI_PATH_BY_SLUG,
  ROOM_EMOJI_ITEMS,
  ROOM_MDI_ITEMS,
  searchRoomEmojis,
  searchRoomMdiIcons,
} from './roomIcons';

describe('curated room icons & emojis catalog', () => {
  it('contains exact curated counts with zero duplicates and valid SVG paths', () => {
    expect(CURATED_MDI_SLUGS).toHaveLength(158);
    expect(new Set(CURATED_MDI_SLUGS).size).toBe(158);
    expect(ROOM_MDI_ITEMS).toHaveLength(158);

    expect(CURATED_EMOJIS).toHaveLength(144);
    expect(new Set(CURATED_EMOJIS).size).toBe(144);
    expect(ROOM_EMOJI_ITEMS).toHaveLength(144);

    for (const slug of CURATED_MDI_SLUGS) {
      const path = MDI_PATH_BY_SLUG[slug];
      expect(typeof path).toBe('string');
      expect(path.length).toBeGreaterThan(10);
      expect(ROOM_MDI_ITEMS.some((item) => item.slug === slug)).toBe(true);
    }

    for (const emoji of CURATED_EMOJIS) {
      expect(ROOM_EMOJI_ITEMS.some((item) => item.emoji === emoji)).toBe(true);
    }
  });

  it('validates and parses only allowlisted icons and valid hex colors', () => {
    expect(isValidRoomIcon('mdi:school')).toBe(true);
    expect(isValidRoomIcon('mdi:console-line')).toBe(true);
    expect(isValidRoomIcon('emoji:🎓')).toBe(true);
    expect(isValidRoomIcon('mdi:unknown-icon')).toBe(false);
    expect(isValidRoomIcon('emoji:🫠')).toBe(false);
    expect(isValidRoomIcon('🎓')).toBe(false);

    expect(parseRoomIcon('mdi:flask')).toEqual({ kind: 'mdi', slug: 'flask' });
    expect(parseRoomIcon('emoji:🚀')).toEqual({ kind: 'emoji', emoji: '🚀' });
    expect(parseRoomIcon('invalid')).toBeNull();

    expect(normalizeRoomIconInput(undefined)).toEqual({ ok: true, value: null });
    expect(normalizeRoomIconInput('')).toEqual({ ok: true, value: null });
    expect(normalizeRoomIconInput(' mdi:school ')).toEqual({
      ok: true,
      value: 'mdi:school',
    });
    expect(normalizeRoomIconInput('emoji:😀').ok).toBe(false);

    expect(normalizeRoomIconColorInput(null)).toEqual({ ok: true, value: null });
    expect(normalizeRoomIconColorInput('#ABC')).toEqual({
      ok: true,
      value: '#aabbcc',
    });
    expect(normalizeRoomIconColorInput('#1A73E8')).toEqual({
      ok: true,
      value: '#1a73e8',
    });
    expect(normalizeRoomIconColorInput('blue').ok).toBe(false);
  });

  it('supports keyword search across MDI symbols and emojis', () => {
    const terminalMatches = searchRoomMdiIcons('terminal');
    expect(terminalMatches.some((i) => i.slug === 'console-line')).toBe(true);

    const codingMatches = searchRoomMdiIcons('coding');
    expect(codingMatches.some((i) => i.slug === 'laptop')).toBe(true);
    expect(codingMatches.some((i) => i.slug === 'code-tags')).toBe(true);

    const emojiMatches = searchRoomEmojis('cricket');
    expect(emojiMatches.some((e) => e.emoji === '🏏')).toBe(true);
  });
});

