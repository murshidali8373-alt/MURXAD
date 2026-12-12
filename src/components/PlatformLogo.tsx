import React, { useEffect, useState } from 'react';
import { PlatformId } from '../types/inboxy.ts';

/**
 * Central platform badge registry.
 * Uses clean letter/glyph badges (IG, f, W, X, ▶, T, @, B, M, in, TT, M+).
 */
export const PLATFORM_BADGE_MAP: Record<
  PlatformId,
  {
    code: string;
    name: string;
    bgClass: string;
    textClass: string;
  }
> = {
  bluesky: {
    code: 'B',
    name: 'Bluesky',
    bgClass: 'bg-[#0085FF]',
    textClass: 'text-white',
  },
  mastodon: {
    code: 'M+',
    name: 'Mastodon',
    bgClass: 'bg-[#6364FF]',
    textClass: 'text-white',
  },
  telegram: {
    code: 'T',
    name: 'Telegram',
    bgClass: 'bg-[#229ED9]',
    textClass: 'text-white',
  },
  instagram: {
    code: 'IG',
    name: 'Instagram',
    bgClass: 'bg-gradient-to-br from-[#f58529] via-[#dd2a7b] to-[#8134af]',
    textClass: 'text-white',
  },
  facebook: {
    code: 'f',
    name: 'Facebook',
    bgClass: 'bg-[#1877F2]',
    textClass: 'text-white',
  },
  whatsapp: {
    code: 'W',
    name: 'WhatsApp',
    bgClass: 'bg-[#25D366]',
    textClass: 'text-[#0b0c14]',
  },
  x: {
    code: 'X',
    name: 'X',
    bgClass: 'bg-[#11131e] dark:bg-[#f3f4fb]',
    textClass: 'text-white dark:text-[#0b0c14]',
  },
  youtube: {
    code: '▶',
    name: 'YouTube',
    bgClass: 'bg-[#FF0000]',
    textClass: 'text-white',
  },
  threads: {
    code: '@',
    name: 'Threads',
    bgClass: 'bg-[#1b1e33]',
    textClass: 'text-white',
  },
  gmail: {
    code: 'M',
    name: 'Gmail',
    bgClass: 'bg-[#EA4335]',
    textClass: 'text-white',
  },
  linkedin: {
    code: 'in',
    name: 'LinkedIn',
    bgClass: 'bg-[#0A66C2]',
    textClass: 'text-white',
  },
  tiktok: {
    code: 'TT',
    name: 'TikTok',
    bgClass: 'bg-[#0b0c14] border border-white/20',
    textClass: 'text-white',
  },
};

export function PlatformBadge({
  platformId,
  size = 'sm',
  className = '',
}: {
  platformId: PlatformId;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
}) {
  const meta = PLATFORM_BADGE_MAP[platformId] || {
    code: '?',
    name: String(platformId),
    bgClass: 'bg-[#8b7bff]',
    textClass: 'text-white',
  };
  const dims =
    size === 'xs'
      ? 'w-4 h-4 text-[8px]'
      : size === 'sm'
        ? 'w-5 h-5 text-[9px]'
        : 'w-7 h-7 text-[11px]';

  return (
    <span
      title={meta.name}
      aria-label={meta.name}
      className={`inline-flex items-center justify-center rounded-md font-extrabold leading-none tracking-tight select-none shrink-0 ring-2 ring-[var(--inb-surface)] ${dims} ${meta.bgClass} ${meta.textClass} ${className}`}
    >
      {meta.code}
    </span>
  );
}

/**
 * CRITICAL UI RULE:
 * Every post, reel, message row, notification, and search avatar
 * renders its platform badge at the TOP-LEFT corner of the avatar.
 */
export function AvatarWithPlatformBadge({
  src,
  name,
  platformId,
  size = 'md',
  ring = false,
}: {
  src?: string | null;
  name: string;
  platformId: PlatformId;
  size?: 'sm' | 'md' | 'lg';
  ring?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [src]);

  const boxSize =
    size === 'sm' ? 'w-9 h-9' : size === 'lg' ? 'w-14 h-14' : 'w-11 h-11';
  const cleanName = (name || 'U').trim();
  const initials =
    cleanName
      .split(/\s+/)
      .filter(Boolean)
      .map((p) => p[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'U';

  return (
    <div className={`relative inline-flex shrink-0 ${boxSize}`}>
      <div
        className={`w-full h-full rounded-full overflow-hidden flex items-center justify-center bg-[var(--inb-surface2)] text-xs font-bold text-[var(--inb-text)] ${
          ring
            ? 'p-[2px] bg-gradient-to-tr from-[#8b7bff] via-[#ff7ab6] to-[#3ddc97]'
            : 'border border-[var(--inb-line)]'
        }`}
      >
        {src && !imgFailed ? (
          <img
            src={src}
            alt={cleanName}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full rounded-full object-cover bg-[var(--inb-surface)]"
          />
        ) : (
          <span className="w-full h-full rounded-full bg-[var(--inb-surface2)] flex items-center justify-center">
            {initials}
          </span>
        )}
      </div>

      {/* TOP-LEFT CORNER PLATFORM BADGE */}
      <PlatformBadge
        platformId={platformId}
        size={size === 'lg' ? 'sm' : 'xs'}
        className="absolute -top-1 -left-1 z-10 shadow-sm"
      />
    </div>
  );
}
