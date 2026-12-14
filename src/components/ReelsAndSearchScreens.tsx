import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ExternalLink,
  Film,
  Info,
  Loader2,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { formatMsToLocalRelative, useInboxy } from '../context/InboxyContext.tsx';
import { api, PLATFORM_BY_ID, safeExternalUrl } from '../lib/api.ts';
import { PlatformId, SearchResultItem } from '../types/inboxy.ts';
import { MediaAttachments } from './MediaAttachments.tsx';
import { AvatarWithPlatformBadge, PlatformBadge } from './PlatformLogo.tsx';

export function ReelsScreen() {
  const { platforms, openConnectScreen } = useInboxy();
  const unapprovedVideoPlatforms = platforms.filter((p) =>
    ['instagram', 'youtube', 'tiktok'].includes(p.id)
  );

  return (
    <div className="min-h-full pb-28 inb-top-gradient flex flex-col">
      <header className="sticky top-0 z-20 px-4 h-14 flex items-center justify-between bg-[var(--inb-bg)]/90 backdrop-blur-md border-b border-[var(--inb-line)]">
        <h1 className="text-xl font-extrabold text-[var(--inb-text)]">Reels &amp; Shorts</h1>
        <span className="px-2.5 py-1 rounded-full bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-[10px] font-bold text-[var(--inb-muted)]">
          Embed-only
        </span>
      </header>

      <div className="p-4 space-y-4 flex-1 flex flex-col justify-center">
        <div className="p-5 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] space-y-3 text-center">
          <div className="w-12 h-12 rounded-2xl bg-[#8b7bff]/15 text-[#8b7bff] flex items-center justify-center mx-auto">
            <Film className="w-6 h-6" />
          </div>
          <h2 className="text-base font-extrabold text-[var(--inb-text)]">
            Reels &amp; Shorts require platform approval
          </h2>
          <p className="text-xs text-[var(--inb-muted)] leading-relaxed">
            Instagram Reels, YouTube Shorts, and TikTok feeds are unavailable without official app approvals and never expose third-party “following” streams.
          </p>
          <button
            type="button"
            onClick={() => openConnectScreen(null)}
            className="w-full min-h-11 rounded-[16px] bg-[#8b7bff] text-white text-xs font-bold inline-flex items-center justify-center gap-2 inb-primary-glow"
          >
            <Plus className="w-4 h-4" />
            <span>Connect Bluesky, Mastodon or Telegram</span>
          </button>
        </div>

        <div className="space-y-2">
          {unapprovedVideoPlatforms.map((p) => (
            <div
              key={p.id}
              className="p-3.5 rounded-[20px] bg-[var(--inb-surface)] border border-[var(--inb-line)] opacity-75 flex items-start gap-3"
            >
              <PlatformBadge platformId={p.id} size="sm" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-[var(--inb-text)]">{p.name}</span>
                  <span className="text-[10px] font-semibold text-[var(--inb-muted)]">
                    Needs platform approval
                  </span>
                </div>
                <p className="text-[11px] text-[var(--inb-muted)] mt-0.5 leading-relaxed">
                  {p.honestLimitNotice}
                </p>
              </div>
            </div>
          ))}
        </div>

        <div className="p-3 rounded-[18px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] flex items-start gap-2 text-[11px] text-[var(--inb-muted)]">
          <Info className="w-4 h-4 text-[#8b7bff] shrink-0 mt-0.5" />
          <span>No fake demo videos are shown here. Everything in INBOXY reflects live connected accounts.</span>
        </div>
      </div>
    </div>
  );
}

function HighlightedSnippet({ text }: { text: string }) {
  const parts = text.split(/(\[\[mark\]\][\s\S]*?\[\[\/mark\]\])/g);
  return (
    <>
      {parts.map((part, idx) => {
        if (part.startsWith('[[mark]]') && part.endsWith('[[/mark]]')) {
          const inner = part.slice(8, -9);
          return (
            <mark
              key={idx}
              className="bg-[#8b7bff]/30 text-[var(--inb-text)] rounded px-0.5 font-semibold"
            >
              {inner}
            </mark>
          );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
      })}
    </>
  );
}

export function SearchScreen() {
  const {
    accounts,
    setSubView,
    setActiveTab,
    openThread,
  } = useInboxy();
  const [query, setQuery] = useState('');
  const [platformFilter, setPlatformFilter] = useState<'all' | PlatformId>('all');
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const [nextCursor, setNextCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const reqSeqRef = useRef(0);

  const connectedPids = useMemo(
    () => Array.from(new Set(accounts.map((a) => a.platform))),
    [accounts]
  );

  const trimmedQuery = query.trim();

  const runSearch = useCallback(
    async (qStr: string, platform: 'all' | PlatformId, signal?: AbortSignal) => {
      const seq = ++reqSeqRef.current;
      setLoading(true);
      setError(null);
      try {
        const res = await api.search(
          { q: qStr, platform, limit: 30 },
          signal
        );
        if (reqSeqRef.current !== seq) return;
        setResults(res.items);
        setNextCursor(res.next);
        setHasSearched(true);
      } catch (err) {
        if (signal?.aborted || reqSeqRef.current !== seq) return;
        setError(err instanceof Error ? err.message : 'Search failed');
      } finally {
        if (reqSeqRef.current === seq) {
          setLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (trimmedQuery.length < 2) {
      reqSeqRef.current += 1;
      setResults([]);
      setNextCursor(null);
      setLoading(false);
      setError(null);
      setHasSearched(false);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      void runSearch(trimmedQuery, platformFilter, controller.signal);
    }, 300);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedQuery, platformFilter, runSearch]);

  const loadMore = useCallback(async () => {
    if (!nextCursor || loadingMore || trimmedQuery.length < 2) return;
    setLoadingMore(true);
    setError(null);
    try {
      const res = await api.search({
        q: trimmedQuery,
        platform: platformFilter,
        before: nextCursor,
        limit: 30,
      });
      setResults((prev) => {
        const seen = new Set(prev.map((it) => it.id));
        const extra = res.items.filter((it) => !seen.has(it.id));
        return [...prev, ...extra];
      });
      setNextCursor(res.next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load more results');
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, trimmedQuery, platformFilter]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !nextCursor || loadingMore || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          void loadMore();
        }
      },
      { rootMargin: '160px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [nextCursor, loadingMore, loadMore]);

  const matchedMessages = useMemo(
    () => results.filter((r) => r.kind === 'message'),
    [results]
  );
  const matchedPosts = useMemo(
    () => results.filter((r) => r.kind === 'post'),
    [results]
  );
  const matchedNotifs = useMemo(
    () => results.filter((r) => r.kind === 'notification'),
    [results]
  );

  return (
    <div className="min-h-full pb-28 inb-top-gradient">
      <header className="sticky top-0 z-20 px-4 py-2.5 bg-[var(--inb-bg)]/90 backdrop-blur-md border-b border-[var(--inb-line)] space-y-2.5">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSubView('none')}
            aria-label="Close search"
            className="min-w-11 min-h-11 -ml-2 flex items-center justify-center rounded-full text-[var(--inb-text)]"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="flex-1 flex items-center gap-2 px-3.5 min-h-11 rounded-[16px] bg-[var(--inb-surface)] border border-[var(--inb-line)]">
            <Search className="w-4 h-4 text-[var(--inb-muted)] shrink-0" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              maxLength={100}
              placeholder="Search messages, posts, activity..."
              aria-label="Search query"
              className="w-full min-w-0 bg-transparent text-sm text-[var(--inb-text)] focus:outline-none"
            />
            {loading ? (
              <Loader2 className="w-4 h-4 text-[#8b7bff] animate-spin shrink-0" />
            ) : (
              query.length > 0 && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear search"
                  className="min-w-8 min-h-8 -mr-1.5 flex items-center justify-center rounded-full text-[var(--inb-muted)] hover:text-[var(--inb-text)]"
                >
                  <X className="w-4 h-4" />
                </button>
              )
            )}
          </div>
        </div>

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
            All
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

      <div className="p-4 space-y-5">
        {error && (
          <div
            role="alert"
            className="p-3.5 rounded-[20px] bg-[#ff7ab6]/15 border border-[#ff7ab6]/50 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#ff7ab6] min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{error}</span>
            </div>
            <button
              type="button"
              onClick={() => void runSearch(trimmedQuery, platformFilter)}
              className="min-h-9 px-3 rounded-xl bg-[#ff7ab6] text-[#0b0c14] text-xs font-bold shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {trimmedQuery.length < 2 ? (
          <div className="p-6 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-center space-y-2">
            <Search className="w-6 h-6 text-[var(--inb-muted)] mx-auto" />
            <div className="text-sm font-bold text-[var(--inb-text)]">Search across your inbox</div>
            <p className="text-xs text-[var(--inb-muted)]">
              Type at least 2 characters to search your messages, posts, and notifications.
            </p>
          </div>
        ) : loading && results.length === 0 ? (
          <div className="space-y-2.5" aria-label="Searching">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-20 rounded-[20px] bg-[var(--inb-surface)] border border-[var(--inb-line)] animate-pulse"
              />
            ))}
          </div>
        ) : hasSearched && results.length === 0 && !error ? (
          <div className="p-6 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-center space-y-2">
            <Search className="w-6 h-6 text-[var(--inb-muted)] mx-auto" />
            <div className="text-sm font-bold text-[var(--inb-text)]">No matches found</div>
            <p className="text-xs text-[var(--inb-muted)]">
              Try a different keyword or switch the platform filter.
            </p>
          </div>
        ) : (
          <>
            <section className="space-y-2">
              <h3 className="text-xs font-bold text-[var(--inb-muted)]">
                Messages ({matchedMessages.length})
              </h3>
              {matchedMessages.length === 0 ? (
                <p className="text-xs text-[var(--inb-muted)]">No matching messages.</p>
              ) : (
                matchedMessages.map((m) => {
                  const safeUrl = safeExternalUrl(m.url);
                  const rowInner = (
                    <>
                      <AvatarWithPlatformBadge
                        src={m.author_avatar}
                        name={m.author || 'Contact'}
                        platformId={m.platform}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-[var(--inb-text)] truncate">
                          {m.author_snippet ? (
                            <HighlightedSnippet text={m.author_snippet} />
                          ) : (
                            m.author || 'Unknown'
                          )}
                        </div>
                        <div className="text-xs text-[var(--inb-muted)] line-clamp-2">
                          <HighlightedSnippet text={m.snippet || m.text} />
                        </div>
                      </div>
                      <span className="text-[11px] text-[var(--inb-muted)] tabular-nums shrink-0">
                        {formatMsToLocalRelative(m.ts)}
                      </span>
                    </>
                  );

                  if (!m.conv_id && safeUrl) {
                    return (
                      <a
                        key={m.id}
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="w-full p-3 rounded-[20px] bg-[var(--inb-surface)] border border-[var(--inb-line)] flex items-center gap-3 text-left"
                      >
                        {rowInner}
                      </a>
                    );
                  }

                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        if (m.conv_id) {
                          setSubView('none');
                          setActiveTab('messages');
                          void openThread(m.account_id, m.conv_id);
                        } else {
                          setSubView('none');
                          setActiveTab('messages');
                        }
                      }}
                      className="w-full p-3 rounded-[20px] bg-[var(--inb-surface)] border border-[var(--inb-line)] flex items-center gap-3 text-left"
                    >
                      {rowInner}
                    </button>
                  );
                })
              )}
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-bold text-[var(--inb-muted)]">
                Posts ({matchedPosts.length})
              </h3>
              {matchedPosts.length === 0 ? (
                <p className="text-xs text-[var(--inb-muted)]">No matching posts.</p>
              ) : (
                matchedPosts.map((p) => {
                  const safeUrl = safeExternalUrl(p.url);
                  return (
                    <div
                      key={p.id}
                      className="p-3 rounded-[20px] bg-[var(--inb-surface)] border border-[var(--inb-line)] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <AvatarWithPlatformBadge
                            src={p.author_avatar}
                            name={p.author || 'Author'}
                            platformId={p.platform}
                            size="sm"
                          />
                          <span className="text-xs font-bold text-[var(--inb-text)] truncate">
                            {p.author_snippet ? (
                              <HighlightedSnippet text={p.author_snippet} />
                            ) : (
                              p.author || 'Unknown'
                            )}
                          </span>
                        </div>
                        <span className="text-[11px] text-[var(--inb-muted)] tabular-nums shrink-0">
                          {formatMsToLocalRelative(p.ts)}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--inb-muted)] leading-relaxed whitespace-pre-wrap break-words">
                        <HighlightedSnippet text={p.snippet || p.text} />
                      </p>
                      <MediaAttachments media={p.media} compact />
                      {safeUrl && (
                        <a
                          href={safeUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#8b7bff]"
                        >
                          <span>Open original</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                  );
                })
              )}
            </section>

            <section className="space-y-2">
              <h3 className="text-xs font-bold text-[var(--inb-muted)]">
                Notifications ({matchedNotifs.length})
              </h3>
              {matchedNotifs.length === 0 ? (
                <p className="text-xs text-[var(--inb-muted)]">No matching notifications.</p>
              ) : (
                matchedNotifs.map((n) => {
                  const safeUrl = safeExternalUrl(n.url);
                  const content = (
                    <>
                      <AvatarWithPlatformBadge
                        src={n.author_avatar}
                        name={n.author || 'User'}
                        platformId={n.platform}
                        size="sm"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-bold text-[var(--inb-text)] truncate">
                          {n.author_snippet ? (
                            <HighlightedSnippet text={n.author_snippet} />
                          ) : (
                            n.author || n.platform
                          )}
                        </div>
                        <div className="text-xs text-[var(--inb-muted)] line-clamp-2">
                          <HighlightedSnippet text={n.snippet || n.text} />
                        </div>
                      </div>
                      <span className="text-[11px] text-[var(--inb-muted)] tabular-nums shrink-0">
                        {formatMsToLocalRelative(n.ts)}
                      </span>
                    </>
                  );

                  if (safeUrl) {
                    return (
                      <a
                        key={n.id}
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-3 rounded-[20px] bg-[var(--inb-surface)] border border-[var(--inb-line)] flex items-center gap-3"
                      >
                        {content}
                      </a>
                    );
                  }

                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => {
                        setSubView('none');
                        setActiveTab('activity');
                      }}
                      className="w-full p-3 rounded-[20px] bg-[var(--inb-surface)] border border-[var(--inb-line)] flex items-center gap-3 text-left"
                    >
                      {content}
                    </button>
                  );
                })
              )}
            </section>

            {/* Infinite scroll sentinel & Load More */}
            <div ref={sentinelRef} className="pt-1 flex justify-center">
              {nextCursor && (
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  className="min-h-11 px-5 rounded-[16px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-xs font-semibold text-[var(--inb-text)] inline-flex items-center gap-2"
                >
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{loadingMore ? 'Loading more...' : 'Load more'}</span>
                </button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

