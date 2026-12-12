import {
  ConversationRow,
  FeedItem,
  PlatformId,
  PlatformSpec,
  RealAccount,
  RealPlatformId,
  SearchResultItem,
  SummaryResponse,
  ThreadMessage,
} from '../types/inboxy.ts';

export const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) || '').replace(
  /\/+$/,
  ''
);

let unauthorizedHandler: (() => void) | null = null;

export function registerUnauthorizedHandler(cb: () => void) {
  unauthorizedHandler = cb;
}

export function safeExternalUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function safeHttpsUrl(raw?: string | null): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export class ApiError extends Error {
  status: number;
  body?: Record<string, unknown>;
  constructor(message: string, status: number, body?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  init: RequestInit = {},
  options: { skipUnauthorized?: boolean } = {}
): Promise<T> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  const isMutation = method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS';
  if (isMutation && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const body =
    init.body !== undefined
      ? init.body
      : method === 'POST' || method === 'PUT' || method === 'PATCH'
        ? '{}'
        : undefined;

  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    method,
    headers,
    body,
    credentials: 'include',
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = { error: text };
    }
  }

  if (res.status === 401 && !options.skipUnauthorized) {
    unauthorizedHandler?.();
  }

  if (!res.ok) {
    const msg =
      (typeof data.error === 'string' && data.error) ||
      (typeof data.message === 'string' && data.message) ||
      `Request failed (${res.status})`;
    throw new ApiError(msg, res.status, data);
  }

  return data as T;
}

export const PLATFORMS: PlatformSpec[] = [
  {
    id: 'bluesky',
    name: 'Bluesky',
    badgeText: 'B',
    honestSubtitle: 'Live · Posts, Notifs & DMs',
    liveSupported: true,
    deepLinkUrl: 'https://bsky.app',
    honestLimitNotice: 'Polls every 60s. DMs require an App Password with direct messages enabled.',
  },
  {
    id: 'mastodon',
    name: 'Mastodon',
    badgeText: 'M+',
    honestSubtitle: 'Live · Timeline & Notifs',
    liveSupported: true,
    deepLinkUrl: 'https://mastodon.social',
    honestLimitNotice: 'Read-only timeline and notifications. Reply on your Mastodon instance.',
  },
  {
    id: 'telegram',
    name: 'Telegram',
    badgeText: 'T',
    honestSubtitle: 'Live · Real-time Bot DMs',
    liveSupported: true,
    deepLinkUrl: 'https://web.telegram.org',
    honestLimitNotice: 'Real-time via webhook (requires HTTPS PUBLIC_URL). Bots see chats sent to the bot.',
  },
  {
    id: 'instagram',
    name: 'Instagram',
    badgeText: 'IG',
    honestSubtitle: 'Needs platform approval',
    liveSupported: false,
    deepLinkUrl: 'https://www.instagram.com',
    honestLimitNotice: 'Requires Meta App Review & Business/Creator accounts. Not yet connected.',
  },
  {
    id: 'facebook',
    name: 'Facebook',
    badgeText: 'f',
    honestSubtitle: 'Needs platform approval',
    liveSupported: false,
    deepLinkUrl: 'https://www.facebook.com',
    honestLimitNotice: 'Requires Meta Pages & Messenger review. Not yet connected.',
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    badgeText: 'W',
    honestSubtitle: 'Needs platform approval',
    liveSupported: false,
    deepLinkUrl: 'https://web.whatsapp.com',
    honestLimitNotice: 'Requires WhatsApp Cloud API Business verification. Status has no API.',
  },
  {
    id: 'x',
    name: 'X',
    badgeText: 'X',
    honestSubtitle: 'Needs platform approval',
    liveSupported: false,
    deepLinkUrl: 'https://x.com/messages',
    honestLimitNotice: 'X pay-per-call API requires metered billing.',
  },
  {
    id: 'youtube',
    name: 'YouTube',
    badgeText: '▶',
    honestSubtitle: 'Needs platform approval',
    liveSupported: false,
    deepLinkUrl: 'https://studio.youtube.com',
    honestLimitNotice: 'Requires Google OAuth verification for YouTube channel comments.',
  },
  {
    id: 'threads',
    name: 'Threads',
    badgeText: '@',
    honestSubtitle: 'Needs platform approval',
    liveSupported: false,
    deepLinkUrl: 'https://www.threads.net',
    honestLimitNotice: 'Requires Meta Threads API approval. No third-party DM API.',
  },
  {
    id: 'gmail',
    name: 'Gmail',
    badgeText: 'M',
    honestSubtitle: 'Needs platform approval',
    liveSupported: false,
    deepLinkUrl: 'https://mail.google.com',
    honestLimitNotice: 'Requires Google OAuth restricted scope verification & security assessment.',
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    badgeText: 'in',
    honestSubtitle: 'Needs platform approval',
    liveSupported: false,
    deepLinkUrl: 'https://www.linkedin.com/messaging/',
    honestLimitNotice: 'LinkedIn Messaging API is partner-only.',
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    badgeText: 'TT',
    honestSubtitle: 'Needs platform approval',
    liveSupported: false,
    deepLinkUrl: 'https://www.tiktok.com/messages',
    honestLimitNotice: 'TikTok has no live DM inbox API or For You feed API.',
  },
];

export const PLATFORM_BY_ID: Record<PlatformId, PlatformSpec> = PLATFORMS.reduce(
  (acc, item) => {
    acc[item.id] = item;
    return acc;
  },
  {} as Record<PlatformId, PlatformSpec>
);

export const api = {
  health: () => apiFetch<{ ok: boolean; aiKeySet?: boolean }>('/health'),
  register: (email: string, password: string) =>
    apiFetch<{ email?: string }>(
      '/api/auth/register',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      { skipUnauthorized: true }
    ),
  login: (email: string, password: string) =>
    apiFetch<{ email?: string }>(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      { skipUnauthorized: true }
    ),
  logout: () =>
    apiFetch<{ ok: boolean }>(
      '/api/auth/logout',
      { method: 'POST' },
      { skipUnauthorized: true }
    ),
  authMe: () =>
    apiFetch<{ id: number; email: string; created_at: number }>(
      '/api/auth/me',
      {},
      { skipUnauthorized: true }
    ),
  me: () => apiFetch<{ id: number; email: string; created_at: number }>('/api/auth/me'),
  getAccounts: () => apiFetch<RealAccount[]>('/api/accounts'),
  connectAccount: (platform: RealPlatformId, payload: Record<string, string>) =>
    apiFetch<RealAccount>(`/api/accounts/${platform}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  disconnectAccount: (id: number) =>
    apiFetch<{ ok: boolean }>(`/api/accounts/${id}`, { method: 'DELETE' }),
  syncAll: () =>
    apiFetch<{ ok: boolean; accounts: RealAccount[] }>('/api/sync', { method: 'POST' }),
  getFeed: (params: {
    kind: 'post' | 'notification';
    platform?: PlatformId | 'all';
    before?: number | null;
    limit?: number;
  }) => {
    const q = new URLSearchParams({ kind: params.kind });
    if (params.platform && params.platform !== 'all') q.set('platform', params.platform);
    if (params.before) q.set('before', String(params.before));
    if (params.limit) q.set('limit', String(params.limit));
    return apiFetch<{ items: FeedItem[]; next: number | null }>(`/api/feed?${q.toString()}`);
  },
  search: (
    params: {
      q: string;
      kind?: 'post' | 'message' | 'notification';
      platform?: PlatformId | 'all';
      before?: number | null;
      limit?: number;
    },
    signal?: AbortSignal
  ) => {
    const sp = new URLSearchParams({ q: params.q });
    if (params.kind) sp.set('kind', params.kind);
    if (params.platform && params.platform !== 'all') sp.set('platform', params.platform);
    if (params.before) sp.set('before', String(params.before));
    if (params.limit) sp.set('limit', String(params.limit));
    return apiFetch<{ items: SearchResultItem[]; next: number | null }>(
      `/api/search?${sp.toString()}`,
      { signal }
    );
  },
  getSummary: (params?: { tz?: string; tzOffset?: number }) => {
    const sp = new URLSearchParams();
    if (params?.tz) sp.set('tz', params.tz);
    if (typeof params?.tzOffset === 'number' && Number.isFinite(params.tzOffset)) {
      sp.set('tzOffset', String(params.tzOffset));
    }
    const qs = sp.toString();
    return apiFetch<SummaryResponse>(`/api/summary${qs ? `?${qs}` : ''}`);
  },
  markNotificationsRead: (id?: number) =>
    apiFetch<{ ok: boolean }>('/api/notifications/read', {
      method: 'POST',
      body: id ? JSON.stringify({ id }) : undefined,
    }),
  getConversations: () => apiFetch<ConversationRow[]>('/api/conversations'),
  getThread: (accountId: number, convId: string) =>
    apiFetch<ThreadMessage[]>(
      `/api/conversations/${accountId}/${encodeURIComponent(convId)}`
    ),
  sendMessage: (accountId: number, convId: string, text: string) =>
    apiFetch<{ ok: boolean; ts: number; ext_id: string }>('/api/messages/send', {
      method: 'POST',
      body: JSON.stringify({ accountId, convId, text, confirm: true }),
    }),
  aiDraft: (accountId: number, convId: string) =>
    apiFetch<{ draft: string; sent: boolean }>('/api/ai/draft', {
      method: 'POST',
      body: JSON.stringify({ accountId, convId }),
    }),
  exportData: () => apiFetch<{ exportedAt: string; accounts: RealAccount[]; items: unknown[] }>('/api/export'),
  deleteMe: () => apiFetch<{ ok: boolean }>('/api/me', { method: 'DELETE' }),
};
