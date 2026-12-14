import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  API_BASE,
  ApiError,
  PLATFORM_BY_ID,
  PLATFORMS,
  api,
  registerUnauthorizedHandler,
} from '../lib/api.ts';
import {
  ConversationRow,
  FeedItem,
  PlanTier,
  PlatformId,
  PlatformSpec,
  RealAccount,
  RealPlatformId,
  SummaryResponse,
  ThreadMessage,
} from '../types/inboxy.ts';

export type AppTab = 'home' | 'messages' | 'reels' | 'activity' | 'me';
export type SubView = 'none' | 'search' | 'business' | 'plans';
export type ScreenMode = 'login' | 'connect' | 'app';

export interface ActiveThreadKey {
  accountId: number;
  convId: string;
}

interface ToastData {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

interface InboxyContextValue {
  theme: 'dark' | 'light';
  toggleTheme: () => void;
  authChecking: boolean;
  authenticated: boolean;
  userEmail: string | null;
  screenMode: ScreenMode;
  setScreenMode: (m: ScreenMode) => void;
  connectPrefillPlatform: RealPlatformId | null;
  openConnectScreen: (prefill?: RealPlatformId | null) => void;
  activeTab: AppTab;
  setActiveTab: (t: AppTab) => void;
  subView: SubView;
  setSubView: (v: SubView) => void;
  platforms: PlatformSpec[];
  accounts: RealAccount[];
  accountsLoading: boolean;
  accountsError: string | null;
  summary: SummaryResponse | null;
  summaryLoading: boolean;
  summaryError: string | null;
  refreshSummary: () => Promise<void>;
  aiConfigured: boolean;
  posts: FeedItem[];
  postsNext: number | null;
  postsLoading: boolean;
  postsLoadingMore: boolean;
  postsError: string | null;
  postFilter: 'all' | PlatformId;
  setPostFilter: (f: 'all' | PlatformId) => void;
  notifications: FeedItem[];
  notifsLoading: boolean;
  notifsError: string | null;
  conversations: ConversationRow[];
  convosLoading: boolean;
  convosError: string | null;
  activeThread: ActiveThreadKey | null;
  threadMessages: ThreadMessage[];
  threadLoading: boolean;
  threadError: string | null;
  plans: PlanTier[];
  updatePlanPrice: (id: PlanTier['id'], newPriceLabel: string) => void;
  toast: ToastData | null;
  showToast: (message: string, tone?: ToastData['tone']) => void;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  connectRealAccount: (
    platform: RealPlatformId,
    payload: Record<string, string>
  ) => Promise<RealAccount>;
  disconnectAccount: (accountId: number) => Promise<void>;
  syncAllAccounts: () => Promise<void>;
  refreshPosts: (platform?: 'all' | PlatformId) => Promise<void>;
  loadMorePosts: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  markNotificationRead: (id: number) => Promise<void>;
  refreshConversations: () => Promise<void>;
  openThread: (accountId: number, convId: string) => Promise<void>;
  closeThread: () => void;
  sendMessage: (accountId: number, convId: string, text: string) => Promise<void>;
  requestAiDraft: (accountId: number, convId: string) => Promise<string | null>;
  exportUserData: () => Promise<void>;
  deleteUserAccount: () => Promise<void>;
}

const InboxyContext = createContext<InboxyContextValue | null>(null);

const INITIAL_PLANS: PlanTier[] = [
  {
    id: 'free',
    name: 'Free',
    editablePriceLabel: 'TBD / Free',
    accountLimit: '3 open connectors',
    historyWindow: 'SQLite local window',
    notes: 'Bluesky, Mastodon & Telegram',
  },
  {
    id: 'basic',
    name: 'Basic',
    editablePriceLabel: 'TBD (Placeholder)',
    accountLimit: '4+ accounts',
    historyWindow: '90 days',
    notes: 'Unified inbox & filters',
  },
  {
    id: 'plus',
    name: 'Plus',
    editablePriceLabel: 'TBD (Placeholder)',
    accountLimit: '8 accounts',
    historyWindow: '180 days',
    notes: 'Multi-account sync & AI drafts',
  },
  {
    id: 'pro',
    name: 'Pro',
    editablePriceLabel: 'TBD (Placeholder)',
    accountLimit: '15+ accounts',
    historyWindow: '365 days',
    notes: 'Future Meta/Google/X add-ons',
  },
];

export function formatMsToLocalRelative(ts: number | null | undefined): string {
  if (!ts) return 'Never';
  const diffMins = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m`;
  const hrs = Math.floor(diffMins / 60);
  if (hrs < 24) return `${hrs}h`;
  return `${Math.floor(hrs / 24)}d`;
}

export function formatMsToLocalExact(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function InboxyProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = typeof window !== 'undefined' ? window.localStorage.getItem('inboxy_theme') : null;
      return saved === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [authChecking, setAuthChecking] = useState<boolean>(true);
  const [authenticated, setAuthenticated] = useState<boolean>(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [screenMode, setScreenMode] = useState<ScreenMode>('login');
  const [connectPrefillPlatform, setConnectPrefillPlatform] =
    useState<RealPlatformId | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('home');
  const [subView, setSubView] = useState<SubView>('none');
  const [aiConfigured, setAiConfigured] = useState<boolean>(true);

  const [accounts, setAccounts] = useState<RealAccount[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountsError, setAccountsError] = useState<string | null>(null);

  const [summary, setSummary] = useState<SummaryResponse | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [posts, setPosts] = useState<FeedItem[]>([]);
  const [postsNext, setPostsNext] = useState<number | null>(null);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postsLoadingMore, setPostsLoadingMore] = useState(false);
  const [postsError, setPostsError] = useState<string | null>(null);
  const [postFilter, setPostFilterState] = useState<'all' | PlatformId>('all');

  const [notifications, setNotifications] = useState<FeedItem[]>([]);
  const [notifsLoading, setNotifsLoading] = useState(false);
  const [notifsError, setNotifsError] = useState<string | null>(null);

  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [convosLoading, setConvosLoading] = useState(false);
  const [convosError, setConvosError] = useState<string | null>(null);

  const [activeThread, setActiveThread] = useState<ActiveThreadKey | null>(null);
  const [threadMessages, setThreadMessages] = useState<ThreadMessage[]>([]);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);

  const [plans, setPlans] = useState<PlanTier[]>(INITIAL_PLANS);
  const [toast, setToast] = useState<ToastData | null>(null);

  const activeThreadRef = useRef<ActiveThreadKey | null>(null);
  const postFilterRef = useRef<'all' | PlatformId>('all');
  activeThreadRef.current = activeThread;
  postFilterRef.current = postFilter;

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem('inboxy_theme', theme);
    } catch {
      // ignore storage errors
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0b0c14' : '#f4f5fb');
    }
  }, [theme]);

  const showToast = useCallback((message: string, tone: ToastData['tone'] = 'info') => {
    setToast({ id: Date.now(), message, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const clearSessionState = useCallback(() => {
    setAuthenticated(false);
    setUserEmail(null);
    setAccounts([]);
    setAccountsError(null);
    setSummary(null);
    setSummaryError(null);
    setPosts([]);
    setPostsNext(null);
    setPostsError(null);
    setNotifications([]);
    setNotifsError(null);
    setConversations([]);
    setConvosError(null);
    setActiveThread(null);
    setThreadMessages([]);
    setThreadError(null);
    setSubView('none');
    setActiveTab('home');
    setScreenMode('login');
  }, []);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      clearSessionState();
      showToast('Session expired — please sign in again', 'error');
    });
  }, [clearSessionState, showToast]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  const refreshPosts = useCallback(async (platform: 'all' | PlatformId = postFilterRef.current) => {
    setPostsLoading(true);
    setPostsError(null);
    try {
      const res = await api.getFeed({ kind: 'post', platform });
      setPosts(res.items);
      setPostsNext(res.next);
    } catch (err) {
      setPostsError(err instanceof Error ? err.message : 'Failed to load feed');
    } finally {
      setPostsLoading(false);
    }
  }, []);

  const loadMorePosts = useCallback(async () => {
    if (!postsNext || postsLoadingMore) return;
    setPostsLoadingMore(true);
    try {
      const res = await api.getFeed({
        kind: 'post',
        platform: postFilterRef.current,
        before: postsNext,
      });
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const extra = res.items.filter((it) => !seen.has(it.id));
        return [...prev, ...extra];
      });
      setPostsNext(res.next);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not load older posts', 'error');
    } finally {
      setPostsLoadingMore(false);
    }
  }, [postsNext, postsLoadingMore, showToast]);

  const setPostFilter = useCallback(
    (f: 'all' | PlatformId) => {
      setPostFilterState(f);
      void refreshPosts(f);
    },
    [refreshPosts]
  );

  const refreshNotifications = useCallback(async () => {
    setNotifsLoading(true);
    setNotifsError(null);
    try {
      const res = await api.getFeed({ kind: 'notification', limit: 50 });
      setNotifications(res.items);
    } catch (err) {
      setNotifsError(err instanceof Error ? err.message : 'Failed to load notifications');
    } finally {
      setNotifsLoading(false);
    }
  }, []);

  const refreshConversations = useCallback(async () => {
    setConvosLoading(true);
    setConvosError(null);
    try {
      const rows = await api.getConversations();
      setConversations(rows);
    } catch (err) {
      setConvosError(err instanceof Error ? err.message : 'Failed to load conversations');
    } finally {
      setConvosLoading(false);
    }
  }, []);

  const refreshAccounts = useCallback(async (): Promise<RealAccount[]> => {
    setAccountsLoading(true);
    setAccountsError(null);
    try {
      const rows = await api.getAccounts();
      setAccounts(rows);
      return rows;
    } catch (err) {
      setAccountsError(err instanceof Error ? err.message : 'Failed to load accounts');
      return [];
    } finally {
      setAccountsLoading(false);
    }
  }, []);

  const refreshSummary = useCallback(async () => {
    setSummaryLoading(true);
    setSummaryError(null);
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const tzOffset = new Date().getTimezoneOffset();
      const data = await api.getSummary({ tz, tzOffset });
      setSummary(data);
    } catch (err) {
      setSummaryError(err instanceof Error ? err.message : 'Failed to load summary');
    } finally {
      setSummaryLoading(false);
    }
  }, []);

  const hydrateAfterAuth = useCallback(
    async (email: string) => {
      setAuthenticated(true);
      setUserEmail(email);

      const [accts, health] = await Promise.all([
        refreshAccounts(),
        api.health().catch(() => ({ ok: true, aiKeySet: true })),
      ]);
      if (typeof health.aiKeySet === 'boolean') {
        setAiConfigured(health.aiKeySet);
      }

      if (accts.length === 0) {
        void refreshSummary();
        setConnectPrefillPlatform(null);
        setScreenMode('connect');
        return;
      }

      setScreenMode('app');
      setActiveTab('home');
      setSubView('none');
      await Promise.all([
        refreshPosts('all'),
        refreshNotifications(),
        refreshConversations(),
        refreshSummary(),
      ]);
    },
    [refreshAccounts, refreshConversations, refreshNotifications, refreshPosts, refreshSummary]
  );

  // Restore session on app start via HttpOnly cookie -> GET /api/auth/me
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [me, health] = await Promise.all([
          api.authMe(),
          api.health().catch(() => ({ ok: true, aiKeySet: true })),
        ]);
        if (!cancelled && typeof health.aiKeySet === 'boolean') {
          setAiConfigured(health.aiKeySet);
        }
        if (!cancelled && me?.email) {
          await hydrateAfterAuth(me.email);
        }
      } catch {
        // Not signed in yet; remain on login screen
      } finally {
        if (!cancelled) {
          setAuthChecking(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hydrateAfterAuth]);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      const res = await api.login(email, password);
      await hydrateAfterAuth(res.email || email);
      showToast('Signed in', 'success');
    },
    [hydrateAfterAuth, showToast]
  );

  const registerWithEmail = useCallback(
    async (email: string, password: string) => {
      const res = await api.register(email, password);
      await hydrateAfterAuth(res.email || email);
      showToast('Account created', 'success');
    },
    [hydrateAfterAuth, showToast]
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // Clear local state even if offline
    }
    clearSessionState();
    showToast('Signed out', 'info');
  }, [clearSessionState, showToast]);

  const openConnectScreen = useCallback((prefill: RealPlatformId | null = null) => {
    setConnectPrefillPlatform(prefill);
    setSubView('none');
    setScreenMode('connect');
  }, []);

  const connectRealAccount = useCallback(
    async (platform: RealPlatformId, payload: Record<string, string>) => {
      const acct = await api.connectAccount(platform, payload);
      await refreshAccounts();
      await Promise.all([
        refreshPosts('all'),
        refreshNotifications(),
        refreshConversations(),
        refreshSummary(),
      ]);
      setScreenMode('app');
      setActiveTab('home');
      showToast(`Connected ${PLATFORM_BY_ID[platform].name} (${acct.handle})`, 'success');
      return acct;
    },
    [refreshAccounts, refreshConversations, refreshNotifications, refreshPosts, refreshSummary, showToast]
  );

  const disconnectAccount = useCallback(
    async (accountId: number) => {
      await api.disconnectAccount(accountId);
      await Promise.all([
        refreshAccounts(),
        refreshPosts(postFilterRef.current),
        refreshNotifications(),
        refreshConversations(),
        refreshSummary(),
      ]);
      if (activeThreadRef.current?.accountId === accountId) {
        setActiveThread(null);
        setThreadMessages([]);
      }
      showToast('Account disconnected', 'info');
    },
    [
      refreshAccounts,
      refreshConversations,
      refreshNotifications,
      refreshPosts,
      refreshSummary,
      showToast,
    ]
  );

  const syncAllAccounts = useCallback(async () => {
    try {
      const res = await api.syncAll();
      setAccounts(res.accounts);
      const currentThread = activeThreadRef.current;
      await Promise.all([
        refreshPosts(postFilterRef.current),
        refreshNotifications(),
        refreshConversations(),
        refreshSummary(),
        currentThread
          ? api
              .getThread(currentThread.accountId, currentThread.convId)
              .then((msgs) => setThreadMessages(msgs))
              .catch(() => {})
          : Promise.resolve(),
      ]);
      showToast('Synced connected accounts', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sync failed', 'error');
    }
  }, [refreshConversations, refreshNotifications, refreshPosts, refreshSummary, showToast]);

  const markAllNotificationsRead = useCallback(async () => {
    try {
      await api.markNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, read: 1 })));
      void refreshSummary();
      showToast('Marked all as read', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to mark read', 'error');
    }
  }, [refreshSummary, showToast]);

  const markNotificationRead = useCallback(async (id: number) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: 1 } : n)));
    try {
      await api.markNotificationsRead(id);
      void refreshSummary();
    } catch {
      // non-fatal
    }
  }, [refreshSummary]);

  const openThread = useCallback(async (accountId: number, convId: string) => {
    setActiveThread({ accountId, convId });
    setThreadLoading(true);
    setThreadError(null);
    try {
      const msgs = await api.getThread(accountId, convId);
      setThreadMessages(msgs);
      setConversations((prev) =>
        prev.map((c) =>
          c.account_id === accountId && c.conv_id === convId ? { ...c, unread: 0 } : c
        )
      );
      void refreshSummary();
    } catch (err) {
      setThreadError(err instanceof Error ? err.message : 'Failed to load messages');
    } finally {
      setThreadLoading(false);
    }
  }, [refreshSummary]);

  const closeThread = useCallback(() => {
    setActiveThread(null);
    setThreadMessages([]);
    setThreadError(null);
  }, []);

  const sendMessage = useCallback(
    async (accountId: number, convId: string, text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      const tempId = `opt_${Date.now()}`;
      const optimistic: ThreadMessage = {
        id: tempId,
        author: 'You',
        text: trimmed,
        ts: Date.now(),
        outgoing: 1,
        pending: true,
      };
      setThreadMessages((prev) => [...prev, optimistic]);
      try {
        const res = await api.sendMessage(accountId, convId, trimmed);
        setThreadMessages((prev) =>
          prev.map((m) => (m.id === tempId ? { ...m, ts: res.ts, pending: false } : m))
        );
        setConversations((prev) =>
          prev.map((c) =>
            c.account_id === accountId && c.conv_id === convId
              ? { ...c, last_text: trimmed, last_ts: res.ts, unread: 0 }
              : c
          )
        );
        void refreshSummary();
        showToast('Message sent', 'success');
      } catch (err) {
        // Rollback optimistic bubble on failure
        setThreadMessages((prev) => prev.filter((m) => m.id !== tempId));
        const msg = err instanceof Error ? err.message : 'Failed to send message';
        showToast(msg, 'error');
        throw err;
      }
    },
    [refreshSummary, showToast]
  );

  const requestAiDraft = useCallback(
    async (accountId: number, convId: string): Promise<string | null> => {
      try {
        const res = await api.aiDraft(accountId, convId);
        return res.draft || '';
      } catch (err) {
        if (err instanceof ApiError && err.status === 501) {
          setAiConfigured(false);
          showToast('AI drafting is not configured on the server', 'info');
          return null;
        }
        showToast(err instanceof Error ? err.message : 'AI draft failed', 'error');
        return null;
      }
    },
    [showToast]
  );

  const exportUserData = useCallback(async () => {
    const payload = await api.exportData();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `inboxy-export-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported JSON archive', 'success');
  }, [showToast]);

  const deleteUserAccount = useCallback(async () => {
    await api.deleteMe();
    clearSessionState();
    showToast('Account permanently deleted', 'info');
  }, [clearSessionState, showToast]);

  const updatePlanPrice = useCallback((id: PlanTier['id'], newPriceLabel: string) => {
    setPlans((prev) =>
      prev.map((p) => (p.id === id ? { ...p, editablePriceLabel: newPriceLabel } : p))
    );
  }, []);

  // Realtime SSE connection using same-origin HttpOnly cookie with exponential backoff reconnect
  useEffect(() => {
    if (!authenticated || typeof EventSource === 'undefined') return;
    let cancelled = false;
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;

    const connect = () => {
      if (cancelled) return;
      es = new EventSource(`${API_BASE}/api/events`, { withCredentials: true });
      es.addEventListener('connected', () => {
        attempt = 0;
      });
      es.addEventListener('item', (ev) => {
        try {
          const data = JSON.parse((ev as MessageEvent).data) as {
            kind?: 'post' | 'notification' | 'message';
            conv_id?: string | null;
          };
          if (data.kind === 'post') {
            void refreshPosts(postFilterRef.current);
          } else if (data.kind === 'notification') {
            void refreshNotifications();
          } else if (data.kind === 'message') {
            void refreshConversations();
            const current = activeThreadRef.current;
            if (current && data.conv_id && current.convId === data.conv_id) {
              void openThread(current.accountId, current.convId);
            }
          }
          void refreshSummary();
        } catch {
          // ignore malformed SSE data
        }
      });
      es.onerror = () => {
        es?.close();
        if (cancelled) return;
        const delay = Math.min(30_000, 1000 * 2 ** attempt);
        attempt += 1;
        retryTimer = setTimeout(connect, delay);
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      es?.close();
    };
  }, [
    authenticated,
    openThread,
    refreshConversations,
    refreshNotifications,
    refreshPosts,
    refreshSummary,
  ]);

  return (
    <InboxyContext.Provider
      value={{
        theme,
        toggleTheme,
        authChecking,
        authenticated,
        userEmail,
        screenMode,
        setScreenMode,
        connectPrefillPlatform,
        openConnectScreen,
        activeTab,
        setActiveTab,
        subView,
        setSubView,
        platforms: PLATFORMS,
        accounts,
        accountsLoading,
        accountsError,
        summary,
        summaryLoading,
        summaryError,
        refreshSummary,
        aiConfigured,
        posts,
        postsNext,
        postsLoading,
        postsLoadingMore,
        postsError,
        postFilter,
        setPostFilter,
        notifications,
        notifsLoading,
        notifsError,
        conversations,
        convosLoading,
        convosError,
        activeThread,
        threadMessages,
        threadLoading,
        threadError,
        plans,
        updatePlanPrice,
        toast,
        showToast,
        loginWithEmail,
        registerWithEmail,
        logout,
        connectRealAccount,
        disconnectAccount,
        syncAllAccounts,
        refreshPosts,
        loadMorePosts,
        refreshNotifications,
        markAllNotificationsRead,
        markNotificationRead,
        refreshConversations,
        openThread,
        closeThread,
        sendMessage,
        requestAiDraft,
        exportUserData,
        deleteUserAccount,
      }}
    >
      {children}
    </InboxyContext.Provider>
  );
}

export function useInboxy() {
  const ctx = useContext(InboxyContext);
  if (!ctx) throw new Error('useInboxy must be used within InboxyProvider');
  return ctx;
}
