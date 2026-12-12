import React, { useMemo, useState } from 'react';
import { AlertCircle, BellOff, Check, CheckCheck, ExternalLink, RefreshCw } from 'lucide-react';
import { formatMsToLocalRelative, useInboxy } from '../context/InboxyContext.tsx';
import { PLATFORM_BY_ID, safeExternalUrl } from '../lib/api.ts';
import { PlatformId } from '../types/inboxy.ts';
import { AvatarWithPlatformBadge, PlatformBadge } from './PlatformLogo.tsx';

export function ActivityScreen() {
  const {
    notifications,
    notifsLoading,
    notifsError,
    accounts,
    markAllNotificationsRead,
    markNotificationRead,
    refreshNotifications,
    showToast,
  } = useInboxy();

  const [platformFilter, setPlatformFilter] = useState<'all' | PlatformId>('all');
  const connectedPids = useMemo(
    () => Array.from(new Set(accounts.map((a) => a.platform))),
    [accounts]
  );

  const filtered = useMemo(() => {
    return notifications.filter((n) =>
      platformFilter === 'all' ? true : n.platform === platformFilter
    );
  }, [notifications, platformFilter]);

  const unreadCount = notifications.filter((n) => n.read === 0).length;

  return (
    <div className="min-h-full pb-28 inb-top-gradient">
      <header className="sticky top-0 z-20 px-4 pt-3 pb-2.5 bg-[var(--inb-bg)]/90 backdrop-blur-md border-b border-[var(--inb-line)] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h1 className="text-xl font-extrabold text-[var(--inb-text)]">Activity</h1>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void refreshNotifications()}
              aria-label="Refresh notifications"
              className="min-w-9 min-h-9 px-2 rounded-full bg-[var(--inb-surface)] border border-[var(--inb-line)] text-[var(--inb-text)] flex items-center justify-center"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${notifsLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => void markAllNotificationsRead()}
              disabled={unreadCount === 0}
              className="min-h-9 px-3 rounded-full bg-[var(--inb-surface)] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-text)] inline-flex items-center gap-1.5 disabled:opacity-40"
            >
              <CheckCheck className="w-3.5 h-3.5 text-[#3ddc97]" />
              <span>Mark all read</span>
            </button>
          </div>
        </div>

        {/* Platform Filter */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setPlatformFilter('all')}
            className={`min-h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap ${
              platformFilter === 'all'
                ? 'bg-[#8b7bff] text-white'
                : 'bg-[var(--inb-surface)] border border-[var(--inb-line)] text-[var(--inb-muted)]'
            }`}
          >
            All apps
          </button>
          {connectedPids.map((pid) => (
            <button
              key={pid}
              type="button"
              onClick={() => setPlatformFilter(pid)}
              className={`min-h-8 px-3 rounded-full text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 ${
                platformFilter === pid
                  ? 'bg-[#8b7bff] text-white'
                  : 'bg-[var(--inb-surface)] border border-[var(--inb-line)] text-[var(--inb-muted)]'
              }`}
            >
              <PlatformBadge platformId={pid} size="xs" />
              <span>{PLATFORM_BY_ID[pid]?.name || pid}</span>
            </button>
          ))}
        </div>
      </header>

      <div className="p-4 space-y-2.5">
        {notifsError && (
          <div
            role="alert"
            className="p-3.5 rounded-[20px] bg-[#ff7ab6]/15 border border-[#ff7ab6]/50 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#ff7ab6] min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{notifsError}</span>
            </div>
            <button
              type="button"
              onClick={() => void refreshNotifications()}
              className="min-h-9 px-3 rounded-xl bg-[#ff7ab6] text-[#0b0c14] text-xs font-bold shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {notifsLoading && notifications.length === 0 ? (
          <div className="space-y-2.5" aria-label="Loading activity">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-20 rounded-[22px] bg-[var(--inb-surface)] border border-[var(--inb-line)] animate-pulse"
              />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-center space-y-2">
            <BellOff className="w-6 h-6 text-[var(--inb-muted)] mx-auto" />
            <div className="text-sm font-bold text-[var(--inb-text)]">No notifications yet</div>
            <p className="text-xs text-[var(--inb-muted)]">
              Mentions, replies, and likes from connected accounts appear here automatically.
            </p>
          </div>
        ) : (
          filtered.map((notif) => {
            const isUnread = notif.read === 0;
            const author = notif.author || PLATFORM_BY_ID[notif.platform]?.name || notif.platform;
            const safeUrl = safeExternalUrl(notif.url);

            return (
              <div
                key={notif.id}
                className={`p-3.5 rounded-[22px] border flex items-center justify-between gap-3 transition-colors ${
                  isUnread
                    ? 'bg-[var(--inb-surface)] border-[#8b7bff]/50'
                    : 'bg-[var(--inb-surface)] border-[var(--inb-line)] opacity-75'
                }`}
              >
                <div className="flex-1 flex items-center gap-3 min-w-0">
                  <AvatarWithPlatformBadge
                    src={notif.author_avatar}
                    name={author}
                    platformId={notif.platform}
                    size="md"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-[var(--inb-text)] truncate">
                      {author}
                    </div>
                    <div className="text-xs text-[var(--inb-text)]/90 leading-snug line-clamp-2">
                      {notif.text}
                    </div>
                    <div className="mt-1 flex items-center gap-2 text-[11px] text-[var(--inb-muted)] tabular-nums">
                      <span>
                        {formatMsToLocalRelative(notif.ts)} · {isUnread ? 'Unread' : 'Read'}
                      </span>
                      {safeUrl && (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noreferrer"
                          onClick={() => void markNotificationRead(notif.id)}
                          className="inline-flex items-center gap-1 text-[#8b7bff] font-semibold"
                        >
                          <span>Open</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>

                {isUnread && (
                  <button
                    type="button"
                    onClick={() => {
                      void markNotificationRead(notif.id);
                      showToast('Marked as read', 'success');
                    }}
                    aria-label="Mark notification read"
                    className="min-w-10 min-h-10 rounded-full bg-[var(--inb-surface2)] flex items-center justify-center text-[#3ddc97] shrink-0"
                  >
                    <Check className="w-4 h-4" />
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
