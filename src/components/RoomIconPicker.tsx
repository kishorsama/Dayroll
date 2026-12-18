import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  autoUpdate,
  flip,
  offset,
  shift,
  size,
  useClick,
  useDismiss,
  useFloating,
  useInteractions,
  type Placement,
} from '@floating-ui/react';
import { Check, ChevronDown, RotateCcw, Search, Smile, Sparkles, X } from 'lucide-react';
import {
  parseRoomIcon,
  ROOM_ICON_COLOR_SWATCHES,
} from '../../shared/roomIcons.mjs';
import {
  getRoomIconLabel,
  getRoomIconToken,
  ROOM_ICON_CATEGORY_META,
  searchRoomEmojis,
  searchRoomMdiIcons,
  type RoomEmojiItem,
  type RoomIconCategoryId,
  type RoomMdiIconItem,
} from '../utils/roomIcons';
import { MdiIconSvg, RoomIconBadge } from './RoomIconBadge';

export interface RoomIconValue {
  icon: string | null;
  iconColor: string | null;
}

interface RoomIconPickerProps {
  value: RoomIconValue;
  onChange: (next: RoomIconValue) => void;
  disabled?: boolean;
  variant?: 'compact' | 'button';
  buttonLabel?: string;
}

type PickerTab = 'mdi' | 'emoji';

export const ROOM_ICON_PICKER_DESKTOP_MAX_HEIGHT = 460;
export const ROOM_ICON_PICKER_DESKTOP_MAX_WIDTH = 368;
export const ROOM_ICON_PICKER_VIEWPORT_PADDING = 12;
export const ROOM_ICON_PICKER_OFFSET = 8;

export function getRoomIconPickerPlacementConfig(variant: 'compact' | 'button'): {
  placement: Placement;
  fallbackPlacements: Placement[];
} {
  if (variant === 'button') {
    return {
      placement: 'bottom-end',
      fallbackPlacements: [
        'top-end',
        'left-end',
        'left-start',
        'bottom-start',
        'top-start',
        'right-end',
        'right-start',
      ],
    };
  }
  return {
    placement: 'bottom-start',
    fallbackPlacements: [
      'top-start',
      'right-start',
      'right-end',
      'bottom-end',
      'top-end',
      'left-start',
      'left-end',
    ],
  };
}

export function computeRoomIconPickerDesktopSize(
  availableWidth: number,
  availableHeight: number
): { maxWidth: number; maxHeight: number } {
  return {
    maxWidth: Math.max(
      0,
      Math.min(ROOM_ICON_PICKER_DESKTOP_MAX_WIDTH, Math.floor(availableWidth))
    ),
    maxHeight: Math.max(
      0,
      Math.min(ROOM_ICON_PICKER_DESKTOP_MAX_HEIGHT, Math.floor(availableHeight))
    ),
  };
}

export function RoomIconPicker({
  value,
  onChange,
  disabled = false,
  variant = 'compact',
  buttonLabel = 'Customize icon',
}: RoomIconPickerProps) {
  const parsed = parseRoomIcon(value.icon);
  const [open, setOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<PickerTab>(
    parsed?.kind === 'emoji' ? 'emoji' : 'mdi'
  );
  const [query, setQuery] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const { placement: initialPlacement, fallbackPlacements } = useMemo(
    () => getRoomIconPickerPlacementConfig(variant),
    [variant]
  );

  const middleware = useMemo(
    () => [
      offset(ROOM_ICON_PICKER_OFFSET),
      flip({
        padding: ROOM_ICON_PICKER_VIEWPORT_PADDING,
        fallbackPlacements,
      }),
      shift({ padding: ROOM_ICON_PICKER_VIEWPORT_PADDING }),
      size({
        padding: ROOM_ICON_PICKER_VIEWPORT_PADDING,
        apply({ availableWidth, availableHeight, elements }) {
          if (typeof window !== 'undefined' && window.innerWidth < 640) {
            elements.floating.style.removeProperty('--room-icon-picker-max-h');
            elements.floating.style.removeProperty('--room-icon-picker-max-w');
            return;
          }
          const { maxWidth, maxHeight } = computeRoomIconPickerDesktopSize(
            availableWidth,
            availableHeight
          );
          elements.floating.style.setProperty('--room-icon-picker-max-h', `${maxHeight}px`);
          elements.floating.style.setProperty('--room-icon-picker-max-w', `${maxWidth}px`);
        },
      }),
    ],
    [fallbackPlacements]
  );

  const { refs, floatingStyles, context, isPositioned } = useFloating({
    open,
    onOpenChange: (nextOpen) => {
      if (disabled && nextOpen) return;
      setOpen(nextOpen);
      if (nextOpen) {
        const currentParsed = parseRoomIcon(value.icon);
        if (currentParsed) {
          setActiveTab(currentParsed.kind);
        }
        setQuery('');
      }
    },
    placement: initialPlacement,
    strategy: 'fixed',
    middleware,
    whileElementsMounted: autoUpdate,
  });

  const click = useClick(context);
  const dismiss = useDismiss(context, { escapeKey: false });
  const { getReferenceProps, getFloatingProps } = useInteractions([click, dismiss]);

  // Capture Escape before App-level modal dismiss closes RoomsModal underneath
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      if (window.innerWidth >= 640) {
        searchInputRef.current?.focus({ preventScroll: true });
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  const trimmedQuery = query.trim();
  const mdiMatches = useMemo(() => searchRoomMdiIcons(query), [query]);
  const emojiMatches = useMemo(() => searchRoomEmojis(query), [query]);

  const mdiGrouped = useMemo(() => {
    const byCat = new Map<RoomIconCategoryId, RoomMdiIconItem[]>();
    for (const item of mdiMatches) {
      const list = byCat.get(item.category);
      if (list) list.push(item);
      else byCat.set(item.category, [item]);
    }
    return ROOM_ICON_CATEGORY_META.map((cat) => ({
      ...cat,
      items: byCat.get(cat.id) ?? [],
    })).filter((g) => g.items.length > 0);
  }, [mdiMatches]);

  const emojiGrouped = useMemo(() => {
    const byCat = new Map<RoomIconCategoryId, RoomEmojiItem[]>();
    for (const item of emojiMatches) {
      const list = byCat.get(item.category);
      if (list) list.push(item);
      else byCat.set(item.category, [item]);
    }
    return ROOM_ICON_CATEGORY_META.map((cat) => ({
      ...cat,
      items: byCat.get(cat.id) ?? [],
    })).filter((g) => g.items.length > 0);
  }, [emojiMatches]);

  const currentLabel = getRoomIconLabel(value.icon);
  const hasCustomSelection = Boolean(value.icon || value.iconColor);

  const selectMdi = (slug: string) => {
    onChange({
      icon: getRoomIconToken('mdi', slug),
      iconColor: value.iconColor,
    });
  };

  const selectEmoji = (emoji: string) => {
    onChange({
      icon: getRoomIconToken('emoji', emoji),
      iconColor: value.iconColor,
    });
  };

  const selectColor = (hex: string | null) => {
    onChange({
      icon: value.icon,
      iconColor: hex,
    });
  };

  const handleReset = () => {
    onChange({ icon: null, iconColor: null });
  };

  const activeCount = activeTab === 'mdi' ? mdiMatches.length : emojiMatches.length;

  const renderMdiButton = (item: RoomMdiIconItem) => {
    const isSelected = parsed?.kind === 'mdi' && parsed.slug === item.slug;
    return (
      <button
        key={item.slug}
        type="button"
        onClick={() => selectMdi(item.slug)}
        title={item.label}
        aria-label={item.label}
        aria-pressed={isSelected}
        className={`h-10 rounded-xl flex items-center justify-center transition-colors ${
          isSelected
            ? 'bg-gcal-blueTint text-gcal-blue ring-2 ring-gcal-blue'
            : 'text-gcal-text hover:bg-gcal-hover'
        }`}
      >
        <MdiIconSvg path={item.path} className="w-5 h-5" />
      </button>
    );
  };

  const renderEmojiButton = (item: RoomEmojiItem) => {
    const isSelected = parsed?.kind === 'emoji' && parsed.emoji === item.emoji;
    return (
      <button
        key={item.emoji}
        type="button"
        onClick={() => selectEmoji(item.emoji)}
        title={item.label}
        aria-label={item.label}
        aria-pressed={isSelected}
        className={`h-10 rounded-xl flex items-center justify-center text-[20px] leading-none transition-colors ${
          isSelected
            ? 'bg-gcal-blueTint ring-2 ring-gcal-blue'
            : 'hover:bg-gcal-hover'
        }`}
      >
        <span aria-hidden="true">{item.emoji}</span>
      </button>
    );
  };

  const floatingContent =
    open && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-[60]"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(false);
            }}
            onPointerDown={(e) => e.stopPropagation()}
          >
            {/* Mobile dim backdrop */}
            <div
              className="fixed inset-0 bg-black/25 dark:bg-black/55 sm:bg-transparent sm:dark:bg-transparent"
              aria-hidden="true"
            />
            <div
              ref={refs.setFloating}
              style={{
                ...floatingStyles,
                visibility: isPositioned ? 'visible' : 'hidden',
              }}
              {...getFloatingProps({
                onClick: (e) => e.stopPropagation(),
                onPointerDown: (e) => e.stopPropagation(),
              })}
              role="dialog"
              aria-label="Choose room icon or emoji"
              className="z-[61] w-[min(94vw,368px)] sm:max-w-[var(--room-icon-picker-max-w,368px)] max-h-[80vh] sm:max-h-[var(--room-icon-picker-max-h,460px)] flex flex-col rounded-2xl bg-gcal-elevated border border-gcal-border shadow-gcal-popover ring-1 ring-black/[0.06] dark:ring-white/10 overflow-hidden max-sm:fixed max-sm:!left-1/2 max-sm:!top-1/2 max-sm:!-translate-x-1/2 max-sm:!-translate-y-1/2 max-sm:!transform"
            >
              {/* Header with live preview */}
              <div className="shrink-0 px-3.5 py-2.5 border-b border-gcal-borderLight flex items-center justify-between gap-2 bg-gcal-surfaceAlt/50">
                <div className="flex items-center gap-2.5 min-w-0">
                  <RoomIconBadge
                    icon={value.icon}
                    iconColor={value.iconColor}
                    size="md"
                  />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium text-gcal-text truncate">
                      {currentLabel}
                    </div>
                    <div className="text-[11px] text-gcal-textSubtle">
                      {value.iconColor
                        ? ROOM_ICON_COLOR_SWATCHES.find(
                            (s) => s.hex === value.iconColor
                          )?.name ?? value.iconColor
                        : 'Default tint'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {hasCustomSelection && (
                    <button
                      type="button"
                      onClick={handleReset}
                      title="Reset to default"
                      className="h-7 px-2 rounded-lg text-[11px] font-medium text-gcal-textMuted hover:text-gcal-text hover:bg-gcal-hover inline-flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Reset</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="h-7 px-2.5 rounded-lg bg-gcal-blue hover:bg-gcal-blueBright text-gcal-onBlue text-[11px] font-medium"
                  >
                    Done
                  </button>
                </div>
              </div>

              {/* Search + Tabs + Color Row */}
              <div className="shrink-0 p-3 space-y-2.5 border-b border-gcal-borderLight">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-gcal-textSubtle absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search icons & emojis (e.g. coding, lab, music)..."
                    className="w-full h-9 pl-8 pr-8 rounded-xl border border-gcal-border bg-gcal-surface text-[12.5px] text-gcal-text placeholder:text-gcal-textSubtle focus:outline-none focus:border-gcal-blue"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Clear search"
                      className="w-6 h-6 rounded-full flex items-center justify-center text-gcal-textMuted hover:bg-gcal-hover absolute right-1.5 top-1/2 -translate-y-1/2"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div
                  role="tablist"
                  className="grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-gcal-shell border border-gcal-borderLight"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'mdi'}
                    onClick={() => setActiveTab('mdi')}
                    className={`h-7 rounded-lg text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                      activeTab === 'mdi'
                        ? 'bg-gcal-surface text-gcal-text shadow-xs'
                        : 'text-gcal-textMuted hover:text-gcal-text'
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Symbols</span>
                    <span className="text-[10px] opacity-75 tabular-nums">
                      ({mdiMatches.length})
                    </span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === 'emoji'}
                    onClick={() => setActiveTab('emoji')}
                    className={`h-7 rounded-lg text-[12px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                      activeTab === 'emoji'
                        ? 'bg-gcal-surface text-gcal-text shadow-xs'
                        : 'text-gcal-textMuted hover:text-gcal-text'
                    }`}
                  >
                    <Smile className="w-3.5 h-3.5" />
                    <span>Emoji</span>
                    <span className="text-[10px] opacity-75 tabular-nums">
                      ({emojiMatches.length})
                    </span>
                  </button>
                </div>

                {/* Color accent row */}
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-gcal-textMuted shrink-0">
                    Tint
                  </span>
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    <button
                      type="button"
                      onClick={() => selectColor(null)}
                      title="Default theme tint"
                      aria-label="Default theme tint"
                      className={`w-5 h-5 rounded-full border border-gcal-border bg-gcal-blueTint flex items-center justify-center transition-transform ${
                        value.iconColor === null
                          ? 'ring-2 ring-offset-1 dark:ring-offset-[#232529] ring-gcal-blue scale-110'
                          : 'hover:scale-110'
                      }`}
                    >
                      {value.iconColor === null && (
                        <Check className="w-3 h-3 text-gcal-blue" />
                      )}
                    </button>
                    {ROOM_ICON_COLOR_SWATCHES.map((sw) => {
                      const selected =
                        value.iconColor?.toLowerCase() === sw.hex.toLowerCase();
                      return (
                        <button
                          key={sw.hex}
                          type="button"
                          onClick={() => selectColor(sw.hex)}
                          title={sw.name}
                          aria-label={`Select tint ${sw.name}`}
                          className={`w-5 h-5 rounded-full flex items-center justify-center transition-transform ${
                            selected
                              ? 'ring-2 ring-offset-1 dark:ring-offset-[#232529] ring-gcal-blue scale-110'
                              : 'hover:scale-110'
                          }`}
                          style={{ backgroundColor: sw.hex }}
                        >
                          {selected && (
                            <Check className="w-3 h-3 text-white drop-shadow-xs" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Scrollable Grid */}
              <div className="flex-1 min-h-0 overflow-y-auto gcal-scroll p-3 space-y-3">
                {activeCount === 0 ? (
                  <div className="py-8 text-center space-y-1.5">
                    <p className="text-[12.5px] text-gcal-textMuted">
                      No matching {activeTab === 'mdi' ? 'symbols' : 'emojis'} for &ldquo;
                      {trimmedQuery}&rdquo;
                    </p>
                    {activeTab === 'mdi' && emojiMatches.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('emoji')}
                        className="text-[12px] font-medium text-gcal-blue hover:underline"
                      >
                        See {emojiMatches.length} match
                        {emojiMatches.length === 1 ? '' : 'es'} in Emoji →
                      </button>
                    )}
                    {activeTab === 'emoji' && mdiMatches.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setActiveTab('mdi')}
                        className="text-[12px] font-medium text-gcal-blue hover:underline"
                      >
                        See {mdiMatches.length} match
                        {mdiMatches.length === 1 ? '' : 'es'} in Symbols →
                      </button>
                    )}
                  </div>
                ) : activeTab === 'mdi' ? (
                  trimmedQuery ? (
                    <div className="grid grid-cols-6 sm:grid-cols-7 gap-1">
                      {mdiMatches.map(renderMdiButton)}
                    </div>
                  ) : (
                    mdiGrouped.map((group) => (
                      <div key={group.id} className="space-y-1.5">
                        <div className="text-[10.5px] font-semibold uppercase tracking-wide text-gcal-textSubtle px-0.5">
                          {group.label}
                        </div>
                        <div className="grid grid-cols-6 sm:grid-cols-7 gap-1">
                          {group.items.map(renderMdiButton)}
                        </div>
                      </div>
                    ))
                  )
                ) : trimmedQuery ? (
                  <div className="grid grid-cols-6 sm:grid-cols-7 gap-1">
                    {emojiMatches.map(renderEmojiButton)}
                  </div>
                ) : (
                  emojiGrouped.map((group) => (
                    <div key={group.id} className="space-y-1.5">
                      <div className="text-[10.5px] font-semibold uppercase tracking-wide text-gcal-textSubtle px-0.5">
                        {group.label}
                      </div>
                      <div className="grid grid-cols-6 sm:grid-cols-7 gap-1">
                        {group.items.map(renderEmojiButton)}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  if (variant === 'button') {
    return (
      <>
        <button
          ref={refs.setReference}
          type="button"
          disabled={disabled}
          aria-expanded={open}
          aria-haspopup="dialog"
          {...getReferenceProps()}
          className="h-9 px-3 rounded-full border border-gcal-border bg-gcal-shell hover:bg-gcal-hover text-[12px] font-medium text-gcal-text inline-flex items-center gap-2 shrink-0 disabled:opacity-60"
        >
          <RoomIconBadge
            icon={value.icon}
            iconColor={value.iconColor}
            size="xs"
          />
          <span>{buttonLabel}</span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-gcal-textMuted transition-transform ${
              open ? 'rotate-180' : ''
            }`}
          />
        </button>
        {floatingContent}
      </>
    );
  }

  return (
    <>
      <button
        ref={refs.setReference}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-haspopup="dialog"
        {...getReferenceProps()}
        title={`Room icon: ${currentLabel} (click to choose symbol or emoji)`}
        aria-label={`Choose room icon (currently ${currentLabel})`}
        className="relative h-11 sm:h-10 w-12 sm:w-11 rounded-xl border border-gcal-border bg-gcal-surface hover:bg-gcal-hover/60 flex items-center justify-center shrink-0 transition-colors focus:outline-none focus:border-gcal-blue disabled:opacity-60"
      >
        <RoomIconBadge
          icon={value.icon}
          iconColor={value.iconColor}
          size="sm"
        />
        <span className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-gcal-elevated border border-gcal-border flex items-center justify-center shadow-xs">
          <ChevronDown className="w-2.5 h-2.5 text-gcal-textMuted" />
        </span>
      </button>
      {floatingContent}
    </>
  );
}
