export type PlatformId =
  | 'bluesky'
  | 'mastodon'
  | 'telegram'
  | 'instagram'
  | 'facebook'
  | 'whatsapp'
  | 'x'
  | 'youtube'
  | 'threads'
  | 'gmail'
  | 'linkedin'
  | 'tiktok';

export type RealPlatformId = 'bluesky' | 'mastodon' | 'telegram';

export interface PlatformSpec {
  id: PlatformId;
  name: string;
  badgeText: string;
  honestSubtitle: string;
  liveSupported: boolean;
  deepLinkUrl: string;
  honestLimitNotice: string;
}

export interface MediaAttachment {
  type: 'image' | 'video' | 'gif' | 'link';
  url: string;
  thumb_url?: string | null;
  width?: number | null;
  height?: number | null;
  alt?: string | null;
  title?: string | null;
  description?: string | null;
  domain?: string | null;
}

export interface RealAccount {
  id: number;
  platform: RealPlatformId;
  handle: string;
  status: 'ok' | 'error' | 'needs_reauth';
  dm_status?: 'ok' | 'no_permission';
  last_sync: number | null;
  last_error: string | null;
  capabilities: string[];
}

export interface FeedItem {
  id: number;
  platform: PlatformId;
  account_id: number;
  account_handle?: string;
  kind: 'post' | 'notification';
  ext_id: string;
  conv_id: string | null;
  author: string | null;
  author_avatar: string | null;
  text: string;
  url: string | null;
  media?: MediaAttachment[];
  ts: number;
  read: number;
}

export interface SearchResultItem {
  id: number;
  platform: PlatformId;
  account_id: number;
  account_handle?: string;
  kind: 'post' | 'message' | 'notification';
  ext_id: string;
  conv_id: string | null;
  author: string | null;
  author_avatar: string | null;
  text: string;
  snippet: string;
  author_snippet?: string | null;
  url: string | null;
  media?: MediaAttachment[];
  ts: number;
  read: number;
}

export interface SummaryAccountStat {
  id: number;
  platform: RealPlatformId;
  handle: string;
  status: 'ok' | 'error' | 'needs_reauth';
  dm_status?: 'ok' | 'no_permission';
  last_sync: number | null;
  posts: number;
  messages: number;
  notifications: number;
  total: number;
}

export interface SummaryResponse {
  totalAccounts: number;
  totalPosts: number;
  totalMessages: number;
  totalNotifications: number;
  unreadMessages: number;
  unreadNotifications: number;
  pendingReplies: number;
  itemsSyncedToday: number;
  accounts: SummaryAccountStat[];
}

export interface ConversationRow {
  account_id: number;
  platform: PlatformId;
  conv_id: string;
  author: string | null;
  author_avatar: string | null;
  last_text: string | null;
  last_ts: number;
  account_handle?: string;
  unread: number;
  can_reply: boolean;
}

export interface ThreadMessage {
  id: number | string;
  author: string | null;
  text: string;
  media?: MediaAttachment[];
  ts: number;
  edited_at?: number | null;
  outgoing: number;
  pending?: boolean;
}

export interface PlanTier {
  id: 'free' | 'basic' | 'plus' | 'pro';
  name: string;
  editablePriceLabel: string;
  accountLimit: string;
  historyWindow: string;
  notes: string;
}
