import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ExternalLink,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  formatMsToLocalExact,
  formatMsToLocalRelative,
  useInboxy,
} from '../context/InboxyContext.tsx';
import { PLATFORM_BY_ID, safeExternalUrl } from '../lib/api.ts';
import { MediaAttachments } from './MediaAttachments.tsx';
import { AvatarWithPlatformBadge } from './PlatformLogo.tsx';

type MsgChip = 'all' | 'unread';

export function MessagesScreen() {
  const {
    accounts,
    aiConfigured,
    conversations,
    convosLoading,
    convosError,
    activeThread,
    threadMessages,
    threadLoading,
    threadError,
    openThread,
    closeThread,
    sendMessage,
    requestAiDraft,
    refreshConversations,
    syncAllAccounts,
    openConnectScreen,
    showToast,
  } = useInboxy();

  const [chip, setChip] = useState<MsgChip>('all');
  const [replyText, setReplyText] = useState('');
  const [aiDraftText, setAiDraftText] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [sending, setSending] = useState(false);

  const blueskyNoDmPermission = useMemo(
    () =>
      accounts.some(
        (a) => a.platform === 'bluesky' && a.dm_status === 'no_permission' && a.status !== 'error'
      ),
    [accounts]
  );

  const blueskySyncError = useMemo(
    () =>
      !blueskyNoDmPermission
        ? accounts.find((a) => a.platform === 'bluesky' && a.status === 'error')
        : undefined,
    [accounts, blueskyNoDmPermission]
  );

  const filteredConvos = useMemo(() => {
    return conversations.filter((c) => (chip === 'unread' ? c.unread > 0 : true));
  }, [conversations, chip]);

  const activeConvo = useMemo(() => {
    if (!activeThread) return null;
    return (
      conversations.find(
        (c) => c.account_id === activeThread.accountId && c.conv_id === activeThread.convId
      ) || null
    );
  }, [conversations, activeThread]);

  const handleRequestAiDraft = async () => {
    if (!activeThread) return;
    setDrafting(true);
    try {
      const draft = await requestAiDraft(activeThread.accountId, activeThread.convId);
      if (draft !== null) {
        setAiDraftText(draft || '(Empty draft returned)');
      }
    } finally {
      setDrafting(false);
    }
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !replyText.trim() || sending) return;
    const textToSend = replyText.trim();
    setReplyText('');
    setSending(true);
    try {
      await sendMessage(activeThread.accountId, activeThread.convId, textToSend);
      setAiDraftText(null);
    } catch {
      // Restore text so the user does not lose their message after rollback
      setReplyText(textToSend);
    } finally {
      setSending(false);
    }
  };

  // Thread Screen View
  if (activeThread) {
    const fallbackAcct = accounts.find((a) => a.id === activeThread.accountId) || null;
    const platformId = activeConvo?.platform || fallbackAcct?.platform || 'bluesky';
    const platformMeta = PLATFORM_BY_ID[platformId];
    const contactName = activeConvo?.author || activeThread.convId || 'Conversation';
    const accountHandle =
      activeConvo?.account_handle || fallbackAcct?.handle || `Account #${activeThread.accountId}`;
    const canReply = activeConvo
      ? Boolean(activeConvo.can_reply)
      : Boolean(fallbackAcct?.capabilities.includes('messages.send'));
    const openPlatformUrl = safeExternalUrl(platformMeta?.deepLinkUrl);

    return (
      <div className="flex flex-col h-full bg-[var(--inb-bg)]">
        {/* Thread Top Bar */}
        <header className="px-3 h-14 flex items-center justify-between gap-2 bg-[var(--inb-surface)] border-b border-[var(--inb-line)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                closeThread();
                setAiDraftText(null);
                setReplyText('');
              }}
              aria-label="Back to messages"
              className="min-w-11 min-h-11 -ml-1 flex items-center justify-center rounded-full text-[var(--inb-text)]"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <AvatarWithPlatformBadge
              src={activeConvo?.author_avatar}
              name={contactName}
              platformId={platformId}
              size="sm"
            />
            <div className="min-w-0">
              <div className="text-sm font-bold text-[var(--inb-text)] truncate">
                {contactName}
              </div>
              <div className="text-[11px] text-[var(--inb-muted)] truncate">
                {platformMeta?.name || platformId} · {accountHandle}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void openThread(activeThread.accountId, activeThread.convId)}
            aria-label="Refresh thread"
            className="min-w-11 min-h-11 flex items-center justify-center rounded-full text-[var(--inb-text)] hover:bg-[var(--inb-surface2)]"
          >
            <RefreshCw className={`w-4 h-4 ${threadLoading ? 'animate-spin' : ''}`} />
          </button>
        </header>

        {/* Message Bubbles */}
        <div className="flex-1 overflow-y-auto inb-scroll p-4 space-y-3">
          {threadError && (
            <div
              role="alert"
              className="p-3 rounded-[16px] bg-[#ff7ab6]/15 border border-[#ff7ab6]/50 flex items-center justify-between gap-2 text-xs text-[#ff7ab6]"
            >
              <span className="truncate">{threadError}</span>
              <button
                type="button"
                onClick={() => void openThread(activeThread.accountId, activeThread.convId)}
                className="px-2.5 py-1 rounded-lg bg-[#ff7ab6] text-[#0b0c14] font-bold shrink-0"
              >
                Retry
              </button>
            </div>
          )}

          {threadLoading && threadMessages.length === 0 ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className={`h-12 w-3/4 rounded-[20px] bg-[var(--inb-surface)] animate-pulse ${
                    i % 2 === 0 ? 'ml-auto' : ''
                  }`}
                />
              ))}
            </div>
          ) : (
            threadMessages.map((msg) => {
              const isOut = msg.outgoing === 1;
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isOut ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[82%] px-3.5 py-2.5 rounded-[20px] text-sm leading-relaxed ${
                      isOut
                        ? `bg-[#8b7bff] text-white rounded-br-md ${msg.pending ? 'opacity-70' : ''}`
                        : 'bg-[var(--inb-surface)] border border-[var(--inb-line)] text-[var(--inb-text)] rounded-bl-md'
                    }`}
                  >
                    <p className="whitespace-pre-wrap break-words">{msg.text}</p>
                    {msg.media && msg.media.length > 0 && (
                      <div className="mt-2">
                        <MediaAttachments media={msg.media} compact />
                      </div>
                    )}
                  </div>
                  <span className="mt-1 text-[10px] text-[var(--inb-muted)] tabular-nums">
                    {formatMsToLocalExact(msg.ts)}
                    {msg.edited_at ? ' · Edited' : ''}
                    {msg.pending ? ' · Sending...' : ''}
                  </span>
                </div>
              );
            })
          )}
        </div>

        {/* AI Draft Preview Card (Never auto-sends) */}
        {aiDraftText !== null && (
          <div className="mx-3 mb-2 p-3.5 rounded-[20px] bg-[var(--inb-surface)] border border-[#8b7bff]/50 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#8b7bff]">
                <Sparkles className="w-3.5 h-3.5" />
                AI DRAFT (Review before sending)
              </span>
            </div>
            <p className="text-xs text-[var(--inb-text)] leading-relaxed whitespace-pre-wrap">
              {aiDraftText}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setReplyText(aiDraftText);
                  setAiDraftText(null);
                  showToast('Draft inserted — tap Send to approve', 'info');
                }}
                className="min-h-9 px-3.5 rounded-xl bg-[#8b7bff] text-white text-xs font-semibold"
              >
                Use draft
              </button>
              <button
                type="button"
                onClick={() => setAiDraftText(null)}
                className="min-h-9 px-3.5 rounded-xl bg-[var(--inb-surface2)] text-[var(--inb-text)] text-xs font-semibold"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Reply Composer OR Open in <platform> */}
        <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] bg-[var(--inb-surface)] border-t border-[var(--inb-line)] shrink-0">
          {!canReply ? (
            <div className="space-y-2">
              <p className="text-[11px] text-[var(--inb-muted)] text-center">
                {platformMeta?.honestLimitNotice ||
                  `${platformMeta?.name || platformId} does not support replying from INBOXY.`}
              </p>
              {openPlatformUrl && (
                <a
                  href={openPlatformUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full min-h-11 rounded-[16px] bg-[#8b7bff] text-white text-xs font-bold flex items-center justify-center gap-2 inb-primary-glow"
                >
                  <span>Open in {platformMeta?.name || platformId}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          ) : (
            <form onSubmit={handleSend} className="flex items-center gap-2">
              {aiConfigured && (
                <button
                  type="button"
                  onClick={() => void handleRequestAiDraft()}
                  disabled={drafting}
                  aria-label="Draft reply with AI"
                  title="AI Draft"
                  className="min-w-11 min-h-11 rounded-2xl bg-[var(--inb-surface2)] border border-[var(--inb-line)] flex items-center justify-center text-[#8b7bff] shrink-0 disabled:opacity-40"
                >
                  <Sparkles className={`w-4 h-4 ${drafting ? 'animate-spin' : ''}`} />
                </button>
              )}
              <input
                value={replyText}
                maxLength={4000}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={`Reply on ${platformMeta?.name || platformId}`}
                className="flex-1 min-w-0 min-h-11 px-3.5 rounded-[16px] bg-[var(--inb-surface2)] border border-[var(--inb-line)] text-sm text-[var(--inb-text)] focus:outline-none focus:ring-2 focus:ring-[#8b7bff]"
              />
              <button
                type="submit"
                disabled={sending || !replyText.trim()}
                aria-label="Send message"
                className="min-w-11 min-h-11 rounded-[16px] bg-[#8b7bff] text-white flex items-center justify-center shrink-0 disabled:opacity-40 inb-primary-glow"
              >
                {sending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // Conversation List View
  const totalUnread = conversations.reduce((s, c) => s + c.unread, 0);

  return (
    <div className="min-h-full pb-28 inb-top-gradient">
      <header className="sticky top-0 z-20 px-4 pt-3 pb-2.5 bg-[var(--inb-bg)]/90 backdrop-blur-md border-b border-[var(--inb-line)] space-y-3">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-extrabold text-[var(--inb-text)]">Messages</h1>
          <div className="flex items-center gap-2">
            <span className="text-xs text-[var(--inb-muted)] tabular-nums">
              {totalUnread} unread
            </span>
            <button
              type="button"
              onClick={() => void refreshConversations()}
              aria-label="Refresh conversations"
              className="min-w-9 min-h-9 rounded-full bg-[var(--inb-surface)] border border-[var(--inb-line)] flex items-center justify-center text-[var(--inb-text)]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${convosLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {(['all', 'unread'] as MsgChip[]).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => setChip(c)}
              className={`min-h-9 px-3.5 rounded-full text-xs font-semibold capitalize whitespace-nowrap transition-colors ${
                chip === c
                  ? 'bg-[#8b7bff] text-white'
                  : 'bg-[var(--inb-surface)] border border-[var(--inb-line)] text-[var(--inb-muted)]'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </header>

      <div className="p-4 space-y-2.5">
        {convosError && (
          <div
            role="alert"
            className="p-3.5 rounded-[20px] bg-[#ff7ab6]/15 border border-[#ff7ab6]/50 flex items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 text-xs font-semibold text-[#ff7ab6] min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{convosError}</span>
            </div>
            <button
              type="button"
              onClick={() => void refreshConversations()}
              className="min-h-9 px-3 rounded-xl bg-[#ff7ab6] text-[#0b0c14] text-xs font-bold shrink-0"
            >
              Retry
            </button>
          </div>
        )}

        {convosLoading && conversations.length === 0 ? (
          <div className="space-y-2.5" aria-label="Loading conversations">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-20 rounded-[22px] bg-[var(--inb-surface)] border border-[var(--inb-line)] animate-pulse"
              />
            ))}
          </div>
        ) : filteredConvos.length === 0 ? (
          <div className="space-y-3">
            {blueskyNoDmPermission && (
              <div className="p-4 rounded-[20px] bg-[var(--inb-surface)] border border-[#8b7bff]/50 space-y-2.5">
                <p className="text-xs text-[var(--inb-text)] leading-relaxed">
                  Direct messages are off for this Bluesky account. Create a new app password with &apos;Allow access to your direct messages&apos; and reconnect.
                </p>
                <button
                  type="button"
                  onClick={() => openConnectScreen('bluesky')}
                  className="px-4 min-h-10 rounded-[14px] bg-[#8b7bff] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  Reconnect
                </button>
              </div>
            )}

            {blueskySyncError && (
              <div
                role="alert"
                className="p-3.5 rounded-[20px] bg-[#ff7ab6]/15 border border-[#ff7ab6]/50 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-[#ff7ab6] min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    {blueskySyncError.last_error || 'Could not sync Bluesky right now.'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void syncAllAccounts()}
                  className="min-h-9 px-3 rounded-xl bg-[#ff7ab6] text-[#0b0c14] text-xs font-bold shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            <div className="p-6 rounded-[24px] bg-[var(--inb-surface)] border border-[var(--inb-line)] text-center space-y-3">
              <MessageSquare className="w-6 h-6 text-[var(--inb-muted)] mx-auto" />
              <div className="text-sm font-bold text-[var(--inb-text)]">No conversations yet</div>
              <p className="text-xs text-[var(--inb-muted)]">
                {accounts.length === 0
                  ? 'Connect Bluesky (with DM access enabled) or a Telegram bot to message here.'
                  : 'Bluesky DMs and incoming Telegram bot messages will appear here once received.'}
              </p>
              {accounts.length === 0 ? (
                <button
                  type="button"
                  onClick={() => openConnectScreen(null)}
                  className="px-4 min-h-10 rounded-[16px] bg-[#8b7bff] text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Connect messaging app</span>
                </button>
              ) : (
                chip !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setChip('all')}
                    className="px-4 min-h-10 rounded-[16px] bg-[#8b7bff] text-white text-xs font-semibold"
                  >
                    View All
                  </button>
                )
              )}
            </div>
          </div>
        ) : (
          filteredConvos.map((convo) => {
            const name = convo.author || 'Unknown';
            return (
              <button
                key={`${convo.account_id}:${convo.conv_id}`}
                type="button"
                onClick={() => void openThread(convo.account_id, convo.conv_id)}
                className="w-full p-3.5 rounded-[22px] bg-[var(--inb-surface)] border border-[var(--inb-line)] flex items-center gap-3 active:scale-[0.99] transition-transform text-left"
              >
                <AvatarWithPlatformBadge
                  src={convo.author_avatar}
                  name={name}
                  platformId={convo.platform}
                  size="md"
                />

                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[var(--inb-text)] truncate">
                      {name}
                    </span>
                    <span className="text-[11px] text-[var(--inb-muted)] tabular-nums shrink-0">
                      {formatMsToLocalRelative(convo.last_ts)}
                    </span>
                  </div>

                  <div className="mt-1 flex items-center justify-between gap-2">
                    <span className="text-xs text-[var(--inb-muted)] truncate">
                      {convo.last_text || 'Tap to open thread'}
                    </span>
                    {convo.unread > 0 && (
                      <span className="min-w-5 h-5 px-1.5 rounded-full bg-[#8b7bff] text-white text-[10px] font-bold flex items-center justify-center tabular-nums shrink-0">
                        {convo.unread}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}
