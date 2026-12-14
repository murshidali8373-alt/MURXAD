import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Copy,
  ExternalLink,
  Info,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  formatMsToLocalExact,
  formatMsToLocalRelative,
  useInboxy,
} from '../context/InboxyContext.tsx';
import { PLATFORM_BY_ID, safeExternalUrl } from '../lib/api.ts';
import { PWAInstallHeaderButton } from '../lib/pwa.tsx';
import { FeedItem, PlatformId } from '../types/inboxy.ts';
import { MediaAttachments } from './MediaAttachments.tsx';
import { AvatarWithPlatformBadge, PlatformBadge } from './PlatformLogo.tsx';

export function HomeFeedScreen() {
  const {
    accounts,
    posts,
    postsNext,
    postsLoading,
    postsLoadingMore,
    postsError,
    postFilter,
    setPostFilter,
    notifications,
    setActiveTab,
    setSubView,
    openConnectScreen,
    syncAllAccounts,
    refreshPosts,
    loadMorePosts,
    showToast,
  } = useInboxy();

  const [sheetPost, setSheetPost] = useState<FeedItem | null>(null);
  const [syncing, setSyncing] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const unreadNotifs = notifications.filter((n) => n.read === 0).length;
  const unhealthyAccounts = accounts.filter(
    (a) => a.status === 'needs_reauth' || a.status === 'error'
  );

  const connectedPlatforms = useMemo(
    () => Array.from(new Set(accounts.map((a) => a.platform))),
    [accounts]
  );

  // Infinite scroll observer using "next" cursor
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !postsNext || postsLoadingMore || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMorePosts();
        }
      },
      { rootMargin: '180px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [postsNext, postsLoadingMore, loadMorePosts]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      await syncAllAccounts();
    } finally {
      setSyncing(false);
    }
  };

  const resolveAccountLabel = (item: FeedItem) => {
    if (item.account_handle) return item.account_handle;
    return accounts.find((a) => a.id === item.account_id)?.handle || PLATFORM_BY_ID[item.platform]?.name;
  };

  return (
    <div className="pb-28 inb-top-gradient min-h-full">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 px-4 h-14 flex items-center justify-between bg-[var(--inb-bg)]/85 backdrop-blur-md border-b border-[var(--inb-line)]">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-xl bg-[#8b7bff] flex items-center justify-center text-white text-xs font-extrabold">
            I
          </div>
          <span className="font-extrabold text-base tracking-tight text-[var(--inb-text)]">
            INBOXY
          </span>
        </div>

        <div className="flex items-center gap-1">
          <PWAInstallHeaderButton />
          <button
            type="button"
            onClick={handleSync}
            disabled={syncing || accounts.length === 0}
            aria-label="Sync connected accounts"
            className="min-w-11 min-h-11 flex items-center justify-center rounded-full text-[var(--inb-text)] hover:bg-[var(--inb-surface2)] disabled:opacity-40"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => setSubView('search')}
            aria-label="Global search"
            className="min-w-11 min-h-11 flex items-center justify-center rounded-full text-[var(--inb-text)] hover:bg-[var(--inb-surface2)]"
          >
            <Search className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('activity')}
            aria-label="Activity notifications"
            className="relative min-w-11 min-h-11 flex items-center justify-center rounded-full text-[var(--inb-text)] hover:bg-[var(--inb-surface2)]"
          >
            <Bell className="w-5 h-5" />
            {unreadNotifs > 0 && (
              <span className="absolute top-2 right-2 min-w-4 h-4 px-1 rounded-full bg-[#ff7ab6] text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                {unreadNotifs}
              </span>
            )}
          </button>
        </div>
      </header>

      <div className="px-4 pt-3 space-y-4">
        {/* Account Error / Needs Reauth Banner */}
        {unhealthyAccounts.map((acct) => (
          <div
            key={acct.id}
            className="p-3.5 rounded-[20px] bg-[var(--inb-surface)] border border-[#ff7ab6]/55 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <PlatformBadge platformId={acct.platform} size="sm" />
              <div className="min-w-0">
                <div className="text-xs font-bold text-[var(--inb-text)] truncate">
                  {acct.handle} ({acct.status === 'needs_reauth' ? 'Needs re-auth' : 'Sync error'})
                </div>
                <div className="text-[11px] text-[var(--inb-muted)] truncate">
                  {acct.last_error || 'Reconnect credentials to resume syncing'}
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => openConnectScreen(acct.platform)}
              className="min-h-9 px-3.5 rounded-xl bg-[#8b7bff] text-white text-xs font-bold shrink-0"
            >
              Fix
            </button>
          </div>
        ))}

        {/* Honest Platform Limit Info Card */}
        <div className="p-3 rounded-[20px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] flex items-start gap-2.5 text-[11px] text-[var(--inb-muted)] leading-relaxed">
          <Info className="w-4 h-4 text-[#8b7bff] shrink-0 mt-0.5" />
          <span>
            Live feed syncs your connected Bluesky &amp; Mastodon accounts every 60s. Instagram, Facebook, WhatsApp, X, YouTube &amp; Gmail require platform approvals.
          </span>
        </div>

        {/* Platform Filter Chips from GET /api/accounts */}
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setPostFilter('all')}
            className={`min-h-9 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
              postFilter === 'all'
                ? 'bg-[#8b7bff] text-white'
                : 'bg-[var(--inb-surface)] border border-[var(--inb-line)] text-[var(--inb-muted)]'
            }`}
          >
            All
          </button>
          {connectedPlatforms.map((pid: PlatformId) => (
            <button
              key={pid}
              type="button"
              onClick={() => setPostFilter(pid)}
              className={`min-h-9 px-3 rounded-full text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                postFilter === pid
                  ? 'bg-[#8b7bff] text-white'
                  : 'bg-[var(--inb-surface)] border border-[var(--inb-line)] text-[var(--inb-muted)]'
              }`}
            >
              <PlatformBadge platformId={pid} size="xs" />
              <span>{PLATFORM_BY_ID[pid]?.name || pid}</span>
            </button>
          ))}
        </div>

        {/* Error Banner with Retry */}
        {postsError && (
          <div
            role="alert"
            className="p-3.5 rounded-[20px] bg-[#ff7ab6]/15 border border-[#ff7ab6]/50 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#ff7ab6] min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{postsError}</span>
            </div>
            <button
              type="button"
              onClick={() => void refreshPosts(postFilter)}
              className="min-h-9 px-3 rounded-xl bg-[#ff7ab6] text-[#0b0c14] text-xs font-bold shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {/* Feed Stream */}
        {postsLoading ? (
          <div className="space-y-3" aria-label="Loading feed">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-36 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] animate-pulse"
              />
            ))}
          </div>
        ) : accounts.length === 0 ? (
          <div className="p-6 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-center space-y-3">
            <AlertCircle className="w-6 h-6 text-[#8b7bff] mx-auto" />
            <div className="text-sm font-bold text-[var(--inb-text)]">No accounts connected yet</div>
            <p className="text-xs text-[var(--inb-muted)]">
              Link Bluesky, Mastodon, or Telegram to see live posts, notifications, and DMs here.
            </p>
            <button
              type="button"
              onClick={() => openConnectScreen(null)}
              className="px-4 min-h-11 rounded-[16px] bg-[#8b7bff] text-white text-xs font-bold inline-flex items-center gap-1.5 inb-primary-glow"
            >
              <Plus className="w-4 h-4" />
              <span>Connect an account</span>
            </button>
          </div>
        ) : posts.length === 0 ? (
          <div className="p-6 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-center space-y-3">
            <AlertCircle className="w-6 h-6 text-[var(--inb-muted)] mx-auto" />
            <div className="text-sm font-bold text-[var(--inb-text)]">No posts synced yet</div>
            <p className="text-xs text-[var(--inb-muted)]">
              Tap Sync to fetch recent timeline posts from your connected accounts.
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                type="button"
                onClick={handleSync}
                disabled={syncing}
                className="px-4 min-h-10 rounded-[16px] bg-[#8b7bff] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                <span>Sync now</span>
              </button>
              {postFilter !== 'all' && (
                <button
                  type="button"
                  onClick={() => setPostFilter('all')}
                  className="px-4 min-h-10 rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-text)]"
                >
                  Show all
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3.5">
            {posts.map((post) => {
              const safeUrl = safeExternalUrl(post.url);
              const authorName = post.author || 'Unknown author';
              return (
                <article
                  key={post.id}
                  className="rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] p-4 space-y-3"
                >
                  {/* Card Header: Avatar with TOP-LEFT platform badge */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <AvatarWithPlatformBadge
                        src={post.author_avatar}
                        name={authorName}
                        platformId={post.platform}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-[var(--inb-text)] truncate">
                          {authorName}
                        </div>
                        <div className="text-xs text-[var(--inb-muted)] truncate tabular-nums">
                          {resolveAccountLabel(post)} · {formatMsToLocalRelative(post.ts)}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setSheetPost(post)}
                      aria-label="Post options and details"
                      className="min-w-11 min-h-11 -mr-2 flex items-center justify-center rounded-full text-[var(--inb-muted)] hover:bg-[var(--inb-surface2)]"
                    >
                      <MoreHorizontal className="w-5 h-5" />
                    </button>
                  </div>

                  {/* Body Text */}
                  <p className="text-sm text-[var(--inb-text)] leading-relaxed whitespace-pre-wrap break-words">
                    {post.text || '(No text content)'}
                  </p>

                  {/* Media & Link Previews */}
                  <MediaAttachments media={post.media} />

                  {safeUrl && (
                    <div className="flex items-center justify-between pt-1 border-t border-[var(--inb-line)]/60">
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-10 inline-flex items-center gap-1.5 text-xs font-semibold text-[#8b7bff] hover:underline"
                      >
                        <span>Open on {PLATFORM_BY_ID[post.platform]?.name || post.platform}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(safeUrl).catch(() => {});
                          showToast('Link copied', 'success');
                        }}
                        className="min-h-10 px-2.5 rounded-xl inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--inb-muted)] hover:text-[var(--inb-text)]"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </button>
                    </div>
                  )}
                </article>
              );
            })}

            {/* Infinite scroll sentinel & Load More fallback */}
            <div ref={sentinelRef} className="pt-1 flex justify-center">
              {postsNext ? (
                <button
                  type="button"
                  onClick={() => void loadMorePosts()}
                  disabled={postsLoadingMore}
                  className="min-h-11 px-5 rounded-[16px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-text)] inline-flex items-center gap-2"
                >
                  {postsLoadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{postsLoadingMore ? 'Loading older...' : 'Load more'}</span>
                </button>
              ) : (
                <span className="text-[11px] text-[var(--inb-muted)] py-2">
                  You’re caught up
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 3-Dot Extra Info Bottom Sheet */}
      {sheetPost && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end justify-center"
          onClick={() => setSheetPost(null)}
        >
          <div
            className="w-full max-w-[430px] bg-[var(--inb-surface)] border-t border-[var(--inb-line)] rounded-t-[28px] p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1 rounded-full bg-[var(--inb-line)] mx-auto" />
            <div className="flex items-center gap-2.5">
              <PlatformBadge platformId={sheetPost.platform} size="md" />
              <div className="min-w-0">
                <div className="text-sm font-bold text-[var(--inb-text)] truncate">
                  {sheetPost.author || 'Unknown'}
                </div>
                <div className="text-xs text-[var(--inb-muted)] truncate">
                  {PLATFORM_BY_ID[sheetPost.platform]?.name || sheetPost.platform} ·{' '}
                  {resolveAccountLabel(sheetPost)}
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-[20px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] space-y-2 text-xs">
              <div className="flex justify-between gap-3">
                <span className="text-[var(--inb-muted)]">Platform</span>
                <span className="font-semibold text-[var(--inb-text)]">
                  {PLATFORM_BY_ID[sheetPost.platform]?.name || sheetPost.platform}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--inb-muted)]">Account</span>
                <span className="font-semibold text-[var(--inb-text)] truncate">
                  {resolveAccountLabel(sheetPost)}
                </span>
              </div>
              <div className="flex justify-between gap-3">
                <span className="text-[var(--inb-muted)]">Exact time (local)</span>
                <span className="font-semibold text-[var(--inb-text)] tabular-nums text-right">
                  {formatMsToLocalExact(sheetPost.ts)}
                </span>
              </div>
              {safeExternalUrl(sheetPost.url) && (
                <div className="flex justify-between gap-4">
                  <span className="text-[var(--inb-muted)] shrink-0">Original URL</span>
                  <span className="font-mono text-[11px] text-[var(--inb-text)] truncate">
                    {safeExternalUrl(sheetPost.url)}
                  </span>
                </div>
              )}
            </div>

            {safeExternalUrl(sheetPost.url) ? (
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    const u = safeExternalUrl(sheetPost.url);
                    if (u) navigator.clipboard?.writeText(u).catch(() => {});
                    showToast('Copied link', 'success');
                    setSheetPost(null);
                  }}
                  className="min-h-11 px-3 rounded-[16px] bg-[var(--inb-surface2)] text-xs font-semibold text-[var(--inb-text)] inline-flex items-center justify-center gap-2"
                >
                  <Copy className="w-4 h-4" />
                  <span>Copy link</span>
                </button>
                <a
                  href={safeExternalUrl(sheetPost.url)!}
                  target="_blank"
                  rel="noreferrer"
                  className="min-h-11 px-3 rounded-[16px] bg-[#8b7bff] text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Open original</span>
                </a>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setSheetPost(null)}
                className="w-full min-h-11 rounded-[16px] bg-[var(--inb-surface2)] text-xs font-semibold text-[var(--inb-text)]"
              >
                Close
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
