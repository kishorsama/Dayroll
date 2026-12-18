import type { CSSProperties } from 'react';
import { Users } from 'lucide-react';
import {
  normalizeRoomIconColorInput,
  parseRoomIcon,
} from '../../shared/roomIcons.mjs';
import { getBadgeInkColor, hexToRgba } from '../utils/colors';
import { MDI_PATH_BY_SLUG } from '../utils/roomIcons';
import { useTheme } from '../utils/theme';

export type RoomIconBadgeSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const CONTAINER_SIZE_CLASS: Record<RoomIconBadgeSize, string> = {
  xs: 'w-5 h-5 rounded-md',
  sm: 'w-7 h-7 rounded-lg',
  md: 'w-9 h-9 rounded-xl',
  lg: 'w-11 h-11 rounded-xl',
  xl: 'w-16 h-16 rounded-[20px]',
};

const ICON_SIZE_CLASS: Record<RoomIconBadgeSize, string> = {
  xs: 'w-3.5 h-3.5',
  sm: 'w-4 h-4',
  md: 'w-5 h-5',
  lg: 'w-6 h-6',
  xl: 'w-8 h-8',
};

const EMOJI_SIZE_CLASS: Record<RoomIconBadgeSize, string> = {
  xs: 'text-[12px] leading-none',
  sm: 'text-[15px] leading-none',
  md: 'text-[18px] leading-none',
  lg: 'text-[22px] leading-none',
  xl: 'text-[34px] leading-none',
};

export function MdiIconSvg({
  path,
  className = 'w-5 h-5',
}: {
  path: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className={`fill-current shrink-0 ${className}`.trim()}
    >
      <path d={path} />
    </svg>
  );
}

interface RoomIconBadgeProps {
  icon?: string | null;
  iconColor?: string | null;
  size?: RoomIconBadgeSize;
  className?: string;
}

/**
 * Renders a room's Paisa-style Material Design symbol or curated emoji badge,
 * falling back to the default Users icon when unset.
 */
export function RoomIconBadge({
  icon,
  iconColor,
  size = 'md',
  className = '',
}: RoomIconBadgeProps) {
  const { isDark } = useTheme();
  const parsed = parseRoomIcon(icon);
  const colorNorm = normalizeRoomIconColorInput(iconColor);
  const validColor = colorNorm.ok ? colorNorm.value : null;

  const isEmoji = parsed?.kind === 'emoji';
  const mdiPath =
    parsed?.kind === 'mdi' ? MDI_PATH_BY_SLUG[parsed.slug] ?? null : null;

  let customStyle: CSSProperties | undefined;
  let fallbackClass = 'bg-gcal-blueTint text-gcal-blue';

  if (validColor) {
    customStyle = {
      backgroundColor: hexToRgba(validColor, isDark ? 0.22 : 0.14),
      border: `1px solid ${hexToRgba(validColor, isDark ? 0.36 : 0.22)}`,
      color: getBadgeInkColor(validColor, isDark),
    };
    fallbackClass = '';
  } else if (isEmoji) {
    fallbackClass = 'bg-gcal-surfaceAlt border border-gcal-borderLight';
  }

  return (
    <span
      style={customStyle}
      className={`inline-flex items-center justify-center shrink-0 select-none ${CONTAINER_SIZE_CLASS[size]} ${fallbackClass} ${className}`.trim()}
      aria-hidden="true"
    >
      {isEmoji ? (
        <span className={EMOJI_SIZE_CLASS[size]}>{parsed.emoji}</span>
      ) : mdiPath ? (
        <MdiIconSvg path={mdiPath} className={ICON_SIZE_CLASS[size]} />
      ) : (
        <Users className={ICON_SIZE_CLASS[size]} />
      )}
    </span>
  );
}

