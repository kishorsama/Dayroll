import { useState } from 'react';
import type { CloudAuthUser } from '../db/fileSync';

export type UserAvatarSize = 'xs' | 'sm' | 'md';

const SIZE_CLASS: Record<UserAvatarSize, string> = {
  xs: 'w-5 h-5 text-[10px]',
  sm: 'w-6 h-6 text-[11px]',
  md: 'w-9 h-9 text-[13px]',
};

interface UserAvatarProps {
  user: Pick<CloudAuthUser, 'displayName' | 'username' | 'avatarUrl'>;
  size?: UserAvatarSize;
  className?: string;
}

/**
 * Renders a user's stored profile photo with a seamless initials fallback.
 */
export function UserAvatar({ user, size = 'sm', className = '' }: UserAvatarProps) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  const avatarUrl = user.avatarUrl ?? null;
  const showImage = Boolean(avatarUrl && failedUrl !== avatarUrl);
  const initial =
    (user.displayName || user.username || '?').trim().slice(0, 1).toUpperCase() || '?';

  return (
    <span
      className={`inline-flex items-center justify-center rounded-full overflow-hidden shrink-0 select-none ${
        showImage
          ? 'bg-gcal-surfaceAlt ring-1 ring-black/10 dark:ring-white/15'
          : 'bg-gcal-blue text-gcal-onBlue font-semibold'
      } ${SIZE_CLASS[size]} ${className}`.trim()}
    >
      {showImage ? (
        <img
          src={avatarUrl!}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(avatarUrl)}
          className="w-full h-full object-cover"
        />
      ) : (
        initial
      )}
    </span>
  );
}

