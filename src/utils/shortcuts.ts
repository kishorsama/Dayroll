export type ShortcutAction =
  | 'TODAY'
  | 'NEXT_PERIOD'
  | 'PREV_PERIOD'
  | 'GO_TO_DATE'
  | 'VIEW_TIMELINE'
  | 'VIEW_MONTH'
  | 'VIEW_SUMMARY'
  | 'CREATE_SESSION'
  | 'OPEN_SETTINGS'
  | 'UNDO'
  | 'SHOW_SHORTCUTS'
  | 'EDIT_FOCUSED_SESSION'
  | 'DELETE_FOCUSED_SESSION'
  | 'DISMISS';

export interface ShortcutItem {
  keys: string[];
  description: string;
}

export interface ShortcutGroup {
  title: string;
  items: ShortcutItem[];
}

export interface GestureGuideItem {
  gesture: string;
  description: string;
  context?: string;
}

export const TOUCH_GESTURE_ITEMS: GestureGuideItem[] = [
  {
    gesture: 'Swipe ← / →',
    description: 'Previous or next week / month',
    context: 'Header title, timeline date rail, or month summary bar',
  },
  {
    gesture: 'Tap',
    description: 'Log session at slot or day cell',
    context: 'Empty timeline row or month calendar cell',
  },
  {
    gesture: 'Hold & drag',
    description: 'Select custom time window to log',
    context: 'Press & hold ~0.2s on empty timeline space, then drag',
  },
  {
    gesture: 'Hold & drag pill',
    description: 'Move session across days or times',
    context: 'Timeline session pills and month calendar pills',
  },
  {
    gesture: 'Hold & drag edge',
    description: 'Resize session start or end time',
    context: 'Left or right edges on timeline pills (45m+)',
  },
  {
    gesture: 'Tap date',
    description: 'Jump from Month cell to Week timeline',
    context: 'Day number badge inside any month cell',
  },
];

export const CALENDAR_SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Navigation',
    items: [
      { keys: ['t'], description: 'Jump to Today' },
      { keys: ['j', 'n'], description: 'Next week or month' },
      { keys: ['k', 'p'], description: 'Previous week or month' },
      { keys: ['g'], description: 'Go to date…' },
    ],
  },
  {
    title: 'Views',
    items: [
      { keys: ['w', '1'], description: 'Timeline (Week) view' },
      { keys: ['m', '2'], description: 'Month view (daily %)' },
      { keys: ['a', '3'], description: 'Summary view' },
    ],
  },
  {
    title: 'Actions & Editing',
    items: [
      { keys: ['c'], description: 'Log new session' },
      { keys: ['Ctrl+Drag'], description: 'Duplicate session pill' },
      { keys: ['s'], description: 'Open Settings & Slots' },
      { keys: ['z'], description: 'Undo last action (or Ctrl/Cmd+Z)' },
      { keys: ['e', 'Enter'], description: 'Edit focused session pill' },
      { keys: ['Del', 'Backspace'], description: 'Delete focused session pill' },
      { keys: ['Ctrl/Cmd+Enter'], description: 'Save open session form' },
      { keys: ['?'], description: 'Show keyboard shortcuts' },
      { keys: ['Esc'], description: 'Close active dialog or popover' },
    ],
  },
];

export interface ShortcutKeyLike {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  isComposing?: boolean;
}

export interface ShortcutMatchContext {
  isEditableTarget: boolean;
  hasOpenModalOrPopover: boolean;
  hasActiveUndo: boolean;
  hasFocusedSession: boolean;
}

export function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as {
    tagName?: string;
    isContentEditable?: boolean;
    closest?: (selector: string) => unknown;
  };
  const tag = el.tagName?.toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === 'function' && el.closest('[contenteditable="true"]')) {
    return true;
  }
  return false;
}

/**
 * Resolves a KeyboardEvent into a Google Calendar-style action, guarding against
 * editable targets, browser modifier combinations, and open overlays.
 */
export function resolveGlobalShortcut(
  event: ShortcutKeyLike,
  ctx: ShortcutMatchContext
): ShortcutAction | null {
  if (event.isComposing) return null;

  if (event.key === 'Escape') {
    return 'DISMISS';
  }

  const hasPrimaryMod = Boolean(event.ctrlKey || event.metaKey);
  const hasAlt = Boolean(event.altKey);

  if (hasPrimaryMod && !hasAlt && !event.shiftKey && event.key.toLowerCase() === 'z') {
    if (ctx.isEditableTarget || !ctx.hasActiveUndo) return null;
    return 'UNDO';
  }

  if (hasPrimaryMod && !hasAlt && event.key === '/') {
    return 'SHOW_SHORTCUTS';
  }

  if (hasPrimaryMod || hasAlt || ctx.isEditableTarget) {
    return null;
  }

  if (event.key === '?') {
    return 'SHOW_SHORTCUTS';
  }

  if (ctx.hasOpenModalOrPopover) {
    return null;
  }

  const lower = event.key.toLowerCase();

  if (!event.shiftKey) {
    switch (lower) {
      case 't':
        return 'TODAY';
      case 'j':
      case 'n':
        return 'NEXT_PERIOD';
      case 'k':
      case 'p':
        return 'PREV_PERIOD';
      case 'g':
        return 'GO_TO_DATE';
      case 'w':
      case '1':
        return 'VIEW_TIMELINE';
      case 'm':
      case '2':
        return 'VIEW_MONTH';
      case 'a':
      case '3':
        return 'VIEW_SUMMARY';
      case 'c':
        return 'CREATE_SESSION';
      case 's':
        return 'OPEN_SETTINGS';
      case 'z':
        return ctx.hasActiveUndo ? 'UNDO' : null;
      case 'e':
        return ctx.hasFocusedSession ? 'EDIT_FOCUSED_SESSION' : null;
      default:
        break;
    }
  }

  if ((event.key === 'Delete' || event.key === 'Backspace') && ctx.hasFocusedSession) {
    return 'DELETE_FOCUSED_SESSION';
  }

  return null;
}

