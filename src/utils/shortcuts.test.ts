import { describe, expect, it } from 'vitest';
import {
  isEditableEventTarget,
  resolveGlobalShortcut,
  TOUCH_GESTURE_ITEMS,
  type ShortcutMatchContext,
} from './shortcuts';

const baseCtx: ShortcutMatchContext = {
  isEditableTarget: false,
  hasOpenModalOrPopover: false,
  hasActiveUndo: false,
  hasFocusedSession: false,
};

describe('Google Calendar keyboard shortcut resolver', () => {
  it('resolves navigation, view, and action shortcuts', () => {
    expect(resolveGlobalShortcut({ key: 't' }, baseCtx)).toBe('TODAY');
    expect(resolveGlobalShortcut({ key: 'T' }, baseCtx)).toBe('TODAY');
    expect(resolveGlobalShortcut({ key: 'j' }, baseCtx)).toBe('NEXT_PERIOD');
    expect(resolveGlobalShortcut({ key: 'n' }, baseCtx)).toBe('NEXT_PERIOD');
    expect(resolveGlobalShortcut({ key: 'k' }, baseCtx)).toBe('PREV_PERIOD');
    expect(resolveGlobalShortcut({ key: 'p' }, baseCtx)).toBe('PREV_PERIOD');
    expect(resolveGlobalShortcut({ key: 'g' }, baseCtx)).toBe('GO_TO_DATE');
    expect(resolveGlobalShortcut({ key: 'w' }, baseCtx)).toBe('VIEW_TIMELINE');
    expect(resolveGlobalShortcut({ key: '1' }, baseCtx)).toBe('VIEW_TIMELINE');
    expect(resolveGlobalShortcut({ key: 'm' }, baseCtx)).toBe('VIEW_MONTH');
    expect(resolveGlobalShortcut({ key: '2' }, baseCtx)).toBe('VIEW_MONTH');
    expect(resolveGlobalShortcut({ key: 'a' }, baseCtx)).toBe('VIEW_SUMMARY');
    expect(resolveGlobalShortcut({ key: '3' }, baseCtx)).toBe('VIEW_SUMMARY');
    expect(resolveGlobalShortcut({ key: 'c' }, baseCtx)).toBe('CREATE_SESSION');
    expect(resolveGlobalShortcut({ key: 's' }, baseCtx)).toBe('OPEN_SETTINGS');
    expect(resolveGlobalShortcut({ key: '?', shiftKey: true }, baseCtx)).toBe('SHOW_SHORTCUTS');
    expect(resolveGlobalShortcut({ key: '/', ctrlKey: true }, baseCtx)).toBe('SHOW_SHORTCUTS');
  });

  it('guards against browser modifier chords and editable inputs', () => {
    expect(resolveGlobalShortcut({ key: 't', ctrlKey: true }, baseCtx)).toBeNull();
    expect(resolveGlobalShortcut({ key: 'w', ctrlKey: true }, baseCtx)).toBeNull();
    expect(resolveGlobalShortcut({ key: 'n', metaKey: true }, baseCtx)).toBeNull();
    expect(resolveGlobalShortcut({ key: 'c', altKey: true }, baseCtx)).toBeNull();

    const typingCtx: ShortcutMatchContext = { ...baseCtx, isEditableTarget: true };
    expect(resolveGlobalShortcut({ key: 'c' }, typingCtx)).toBeNull();
    expect(resolveGlobalShortcut({ key: '?', shiftKey: true }, typingCtx)).toBeNull();
    expect(resolveGlobalShortcut({ key: 'z', ctrlKey: true }, { ...typingCtx, hasActiveUndo: true })).toBeNull();
    expect(resolveGlobalShortcut({ key: 'Escape' }, typingCtx)).toBe('DISMISS');

    expect(isEditableEventTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'SELECT' } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isEditableEventTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
  });

  it('handles undo, focused session editing/deletion, and open modal blocking', () => {
    expect(resolveGlobalShortcut({ key: 'z' }, baseCtx)).toBeNull();
    expect(resolveGlobalShortcut({ key: 'z' }, { ...baseCtx, hasActiveUndo: true })).toBe('UNDO');
    expect(resolveGlobalShortcut({ key: 'z', ctrlKey: true }, { ...baseCtx, hasActiveUndo: true })).toBe('UNDO');

    expect(resolveGlobalShortcut({ key: 'e' }, baseCtx)).toBeNull();
    expect(resolveGlobalShortcut({ key: 'Delete' }, baseCtx)).toBeNull();
    expect(resolveGlobalShortcut({ key: 'e' }, { ...baseCtx, hasFocusedSession: true })).toBe('EDIT_FOCUSED_SESSION');
    expect(resolveGlobalShortcut({ key: 'Delete' }, { ...baseCtx, hasFocusedSession: true })).toBe('DELETE_FOCUSED_SESSION');
    expect(resolveGlobalShortcut({ key: 'Backspace' }, { ...baseCtx, hasFocusedSession: true })).toBe('DELETE_FOCUSED_SESSION');

    const modalCtx: ShortcutMatchContext = { ...baseCtx, hasOpenModalOrPopover: true };
    expect(resolveGlobalShortcut({ key: 'j' }, modalCtx)).toBeNull();
    expect(resolveGlobalShortcut({ key: 'c' }, modalCtx)).toBeNull();
    expect(resolveGlobalShortcut({ key: 'Escape' }, modalCtx)).toBe('DISMISS');
    expect(resolveGlobalShortcut({ key: '?', shiftKey: true }, modalCtx)).toBe('SHOW_SHORTCUTS');
  });

  it('documents mobile touch and swipe gestures accurately', () => {
    expect(TOUCH_GESTURE_ITEMS.length).toBeGreaterThanOrEqual(5);
    const gestures = TOUCH_GESTURE_ITEMS.map((g) => g.gesture.toLowerCase()).join(' ');
    expect(gestures).toContain('swipe');
    expect(gestures).toContain('hold & drag');
  });
});

