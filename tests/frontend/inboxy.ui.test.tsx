import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../src/App.tsx';
import { PlansScreen } from '../../src/components/MeAndBusinessScreens.tsx';
import { MessagesScreen } from '../../src/components/MessagesScreen.tsx';
import { AvatarWithPlatformBadge } from '../../src/components/PlatformLogo.tsx';
import { InboxyProvider } from '../../src/context/InboxyContext.tsx';

import { isNewerVersion, safeApkUrl } from '../../src/lib/version.ts';

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('INBOXY Frontend Checks', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    window.history.pushState({}, '', '/');
    vi.restoreAllMocks();
  });

  it('shows "Open in <platform>" instead of a reply box when a conversation lacks send capability', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/me')) {
        return jsonResponse({ id: 1, email: 'user@example.com', created_at: Date.now() });
      }
      if (url.endsWith('/api/accounts')) {
        return jsonResponse([
          {
            id: 10,
            platform: 'mastodon',
            handle: 'dev@mastodon.social',
            status: 'ok',
            dm_status: 'ok',
            last_sync: Date.now(),
            capabilities: ['posts.read', 'notifications.read'],
          },
        ]);
      }
      if (url.endsWith('/health')) {
        return jsonResponse({ ok: true, aiKeySet: true });
      }
      if (url.endsWith('/api/conversations')) {
        return jsonResponse([
          {
            account_id: 10,
            platform: 'mastodon',
            conv_id: 'm-1',
            author: 'Elena Mastodon',
            author_avatar: null,
            last_text: 'Read-only thread message',
            last_ts: Date.now(),
            account_handle: 'dev@mastodon.social',
            unread: 1,
            can_reply: false,
          },
        ]);
      }
      if (url.includes('/api/conversations/10/m-1')) {
        return jsonResponse([
          {
            id: 101,
            author: 'Elena Mastodon',
            text: 'Read-only thread message',
            media: [],
            ts: Date.now(),
            edited_at: null,
            outgoing: 0,
          },
        ]);
      }
      if (url.startsWith('/api/feed') || url.startsWith('/api/summary')) {
        return jsonResponse({ items: [], next: null, accounts: [], totalAccounts: 1 });
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(
      <InboxyProvider>
        <MessagesScreen />
      </InboxyProvider>
    );

    const convoBtn = await screen.findByText('Elena Mastodon');
    fireEvent.click(convoBtn);

    const openLink = await screen.findByRole('link', { name: /Open in Mastodon/i });
    expect(openLink).toBeInTheDocument();
    expect(openLink).toHaveAttribute('href', 'https://mastodon.social/');
    expect(screen.queryByPlaceholderText(/Reply on Mastodon/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Send message/i })).not.toBeInTheDocument();
  });

  it('inserts AI draft into the reply input and never sends until the user taps Send', async () => {
    const sendSpy = vi.fn();

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/api/auth/me')) {
        return jsonResponse({ id: 1, email: 'user@example.com', created_at: Date.now() });
      }
      if (url.endsWith('/api/accounts')) {
        return jsonResponse([
          {
            id: 20,
            platform: 'bluesky',
            handle: 'alice.bsky.social',
            status: 'ok',
            dm_status: 'ok',
            last_sync: Date.now(),
            capabilities: ['posts.read', 'notifications.read', 'messages.read', 'messages.send'],
          },
        ]);
      }
      if (url.endsWith('/health')) {
        return jsonResponse({ ok: true, aiKeySet: true });
      }
      if (url.endsWith('/api/conversations')) {
        return jsonResponse([
          {
            account_id: 20,
            platform: 'bluesky',
            conv_id: 'convo-bsky',
            author: 'Priya Buyer',
            author_avatar: null,
            last_text: 'Can you ship today?',
            last_ts: Date.now(),
            account_handle: 'alice.bsky.social',
            unread: 1,
            can_reply: true,
          },
        ]);
      }
      if (url.includes('/api/conversations/20/convo-bsky')) {
        return jsonResponse([
          {
            id: 201,
            author: 'Priya Buyer',
            text: 'Can you ship today?',
            media: [],
            ts: Date.now(),
            edited_at: null,
            outgoing: 0,
          },
        ]);
      }
      if (url.endsWith('/api/ai/draft')) {
        return jsonResponse({ draft: 'Yes, shipping today!', sent: false });
      }
      if (url.endsWith('/api/messages/send')) {
        const parsed = JSON.parse(String(init?.body || '{}'));
        sendSpy(parsed);
        return jsonResponse({ ok: true, ts: Date.now(), ext_id: 'sent-1' });
      }
      if (url.startsWith('/api/feed') || url.startsWith('/api/summary')) {
        return jsonResponse({ items: [], next: null, accounts: [], totalAccounts: 1 });
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(
      <InboxyProvider>
        <MessagesScreen />
      </InboxyProvider>
    );

    const convoBtn = await screen.findByText('Priya Buyer');
    fireEvent.click(convoBtn);

    const aiDraftBtn = await screen.findByRole('button', { name: /Draft reply with AI/i });
    fireEvent.click(aiDraftBtn);

    expect(await screen.findByText('Yes, shipping today!')).toBeInTheDocument();
    expect(screen.getByText(/AI DRAFT \(Review before sending\)/i)).toBeInTheDocument();
    expect(sendSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Use draft/i }));

    const replyInput = screen.getByPlaceholderText(/Reply on Bluesky/i) as HTMLInputElement;
    expect(replyInput.value).toBe('Yes, shipping today!');
    expect(sendSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Send message/i }));

    await waitFor(() => {
      expect(sendSpy).toHaveBeenCalledTimes(1);
    });
    expect(sendSpy).toHaveBeenCalledWith({
      accountId: 20,
      convId: 'convo-bsky',
      text: 'Yes, shipping today!',
      confirm: true,
    });
  });

  it('renders platform badges on avatars', () => {
    const { container } = render(
      <div>
        <AvatarWithPlatformBadge name="Priya Sen" platformId="bluesky" />
        <AvatarWithPlatformBadge
          src="https://files.mastodon.social/avatar.png"
          name="Dev User"
          platformId="mastodon"
          size="lg"
        />
      </div>
    );

    const bskyBadge = screen.getByLabelText('Bluesky');
    expect(bskyBadge).toHaveTextContent('B');
    expect(bskyBadge.className).toContain('-top-1');
    expect(bskyBadge.className).toContain('-left-1');

    const mastoBadge = screen.getByLabelText('Mastodon');
    expect(mastoBadge).toHaveTextContent('M+');
    expect(mastoBadge.className).toContain('-top-1');
    expect(mastoBadge.className).toContain('-left-1');

    expect(container.querySelector('img')).toHaveAttribute(
      'src',
      'https://files.mastodon.social/avatar.png'
    );
  });

  it('renders Plans screen with placeholder labels and no hardcoded final prices', () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({})) as typeof fetch;

    const { container } = render(
      <InboxyProvider>
        <PlansScreen />
      </InboxyProvider>
    );

    expect(screen.getByText(/Plans \(Draft Pricing\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Placeholder pricing tiers/i)).toBeInTheDocument();

    const priceInputs = screen.getAllByRole('textbox') as HTMLInputElement[];
    expect(priceInputs.length).toBeGreaterThanOrEqual(4);
    for (const input of priceInputs) {
      expect(input.value).toMatch(/TBD/i);
      expect(input.value).not.toMatch(/[₹$€£]/);
    }
    expect(container.textContent || '').not.toMatch(/[₹$€£]\s*\d+/);
  });

  it('transitions from boot splash to login screen and supports password visibility toggle', async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/auth/me')) {
        return jsonResponse({ error: 'unauthorized' }, 401);
      }
      if (url.endsWith('/health')) {
        return jsonResponse({ ok: true, aiKeySet: true });
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(<App />);

    const emailInput = await screen.findByLabelText(/Email address/i);
    expect(emailInput).toBeInTheDocument();

    const passwordInput = screen.getByLabelText('Password') as HTMLInputElement;
    expect(passwordInput.type).toBe('password');

    fireEvent.click(screen.getByRole('button', { name: /Show password/i }));
    expect(passwordInput.type).toBe('text');
  });

  it('validates real register, session restore, logout, login, and all bottom-nav screens with zero console errors', async () => {
    const users = new Map<string, string>();
    let currentUser: string | null = null;
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pageErrors: unknown[] = [];
    const onWindowError = (ev: ErrorEvent) => pageErrors.push(ev.error || ev.message);
    window.addEventListener('error', onWindowError);

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = init?.body ? (JSON.parse(String(init.body)) as { email?: string; password?: string }) : {};

      if (url.endsWith('/health')) {
        return jsonResponse({ ok: true, aiKeySet: true });
      }
      if (url.endsWith('/api/auth/register')) {
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        if (!email || password.length < 8) {
          return jsonResponse({ error: 'valid email and 8+ char password required' }, 400);
        }
        if (users.has(email)) {
          return jsonResponse({ error: 'email already registered' }, 409);
        }
        users.set(email, password);
        currentUser = email;
        return jsonResponse({ token: 'tok', email });
      }
      if (url.endsWith('/api/auth/login')) {
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        if (users.get(email) !== password) {
          return jsonResponse({ error: 'wrong email or password' }, 401);
        }
        currentUser = email;
        return jsonResponse({ token: 'tok', email });
      }
      if (url.endsWith('/api/auth/logout')) {
        currentUser = null;
        return jsonResponse({ ok: true });
      }
      if (url.endsWith('/api/auth/me')) {
        if (!currentUser) return jsonResponse({ error: 'unauthorized' }, 401);
        return jsonResponse({ id: 1, email: currentUser, created_at: Date.now() });
      }
      if (!currentUser) {
        return jsonResponse({ error: 'unauthorized' }, 401);
      }
      if (url.endsWith('/api/accounts')) {
        return jsonResponse([]);
      }
      if (url.startsWith('/api/summary')) {
        return jsonResponse({
          totalAccounts: 0,
          totalPosts: 0,
          totalMessages: 0,
          totalNotifications: 0,
          unreadMessages: 0,
          unreadNotifications: 0,
          pendingReplies: 0,
          itemsSyncedToday: 0,
          accounts: [],
        });
      }
      if (url.startsWith('/api/feed')) {
        return jsonResponse({ items: [], next: null });
      }
      if (url.endsWith('/api/conversations')) {
        return jsonResponse([]);
      }
      return jsonResponse({});
    }) as typeof fetch;

    try {
      // 1. Initial boot unauthenticated -> Login screen
      const view1 = render(<App />);
      expect(await screen.findByLabelText(/Email address/i)).toBeInTheDocument();

      // 2. Register new account -> Connect screen -> Skip for now -> Home screen
      fireEvent.click(screen.getByRole('button', { name: /New to INBOXY\? Create account/i }));
      fireEvent.change(screen.getByLabelText(/Email address/i), {
        target: { value: 'mvp@example.com' },
      });
      fireEvent.change(screen.getByLabelText('Password'), {
        target: { value: 'StrongPass123!' },
      });
      fireEvent.click(screen.getByRole('button', { name: /Create account/i }));

      expect(await screen.findByText(/Connect your accounts/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Skip for now/i }));
      expect(await screen.findByText(/No accounts connected yet/i)).toBeInTheDocument();

      // 3. Navigate all bottom-nav screens & sub-views without blank screens
      fireEvent.click(screen.getByRole('button', { name: /^Messages$/i }));
      expect(await screen.findByText(/No conversations yet/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /^Reels$/i }));
      expect(await screen.findByText(/Reels & Shorts require platform approval/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /^Activity$/i }));
      expect(await screen.findByText(/No notifications yet/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /^Me$/i }));
      expect(await screen.findByText(/Me & Settings/i)).toBeInTheDocument();

      // Open Summary sub-view and return
      fireEvent.click(screen.getByRole('button', { name: /Summary/i }));
      expect(await screen.findByText(/Account Summary/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Back to Me/i }));
      expect(await screen.findByText(/Me & Settings/i)).toBeInTheDocument();

      // Open Plans sub-view and return
      fireEvent.click(screen.getByRole('button', { name: /Plans/i }));
      expect(await screen.findByText(/Plans \(Draft Pricing\)/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Back to Me/i }));
      expect(await screen.findByText(/Me & Settings/i)).toBeInTheDocument();

      // Return to Home and open Search sub-view
      fireEvent.click(screen.getByRole('button', { name: /^Home$/i }));
      fireEvent.click(screen.getByRole('button', { name: /Global search/i }));
      expect(await screen.findByText(/Search across your inbox/i)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /Close search/i }));
      expect(await screen.findByText(/No accounts connected yet/i)).toBeInTheDocument();

      // 4. Simulate page reload -> session restore via /api/auth/me
      view1.unmount();
      cleanup();
      render(<App />);
      expect(await screen.findByText(/Connect your accounts/i)).toBeInTheDocument();
      expect(screen.queryByLabelText(/Email address/i)).not.toBeInTheDocument();

      // 5. Sign out -> returns to Login and clears session
      fireEvent.click(screen.getByRole('button', { name: /Skip for now/i }));
      fireEvent.click(await screen.findByRole('button', { name: /^Me$/i }));
      fireEvent.click(await screen.findByRole('button', { name: /Sign out/i }));
      expect(await screen.findByLabelText(/Email address/i)).toBeInTheDocument();
      expect(currentUser).toBeNull();

      // 6. Log back in with same credentials
      fireEvent.change(screen.getByLabelText(/Email address/i), {
        target: { value: 'mvp@example.com' },
      });
      fireEvent.change(screen.getByLabelText('Password'), {
        target: { value: 'StrongPass123!' },
      });
      fireEvent.click(screen.getByRole('button', { name: /^Sign in$/i }));
      expect(await screen.findByText(/Connect your accounts/i)).toBeInTheDocument();

      expect(errorSpy).not.toHaveBeenCalled();
      expect(pageErrors).toEqual([]);
    } finally {
      window.removeEventListener('error', onWindowError);
    }
  });

  it('renders /download publicly without login using public/version.json', async () => {
    window.history.pushState({}, '', '/download');

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/version.json')) {
        return jsonResponse({
          appName: 'INBOXY',
          packageName: 'app.inboxy.twa',
          version: '2.1.0',
          versionCode: 5,
          releaseDate: '2026-12-14',
          apkUrl: 'https://github.com/example/inboxy/releases/latest/download/inboxy.apk',
          changelog: ['Faster sync engine', 'Fullscreen TWA support'],
        });
      }
      if (url.endsWith('/api/auth/me')) {
        return jsonResponse({ error: 'unauthorized' }, 401);
      }
      if (url.endsWith('/health')) {
        return jsonResponse({ ok: true, aiKeySet: true });
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(<App />);

    const versionEls = await screen.findAllByText(/v2\.1\.0/i);
    expect(versionEls.length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Released 2026-12-14/i)).toBeInTheDocument();

    const apkBtn = screen.getByRole('link', { name: /Download APK \(v2\.1\.0\)/i });
    expect(apkBtn).toHaveAttribute(
      'href',
      'https://github.com/example/inboxy/releases/latest/download/inboxy.apk'
    );
    expect(screen.getByText(/Faster sync engine/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Install unknown apps/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/aapka data aur login safe rahega/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Email address/i)).not.toBeInTheDocument();
  });

  it('shows UpdateBanner only when version.json has a newer version and validates safeApkUrl', async () => {
    expect(isNewerVersion({ version: '1.0.0', versionCode: 1 }, '1.0.0', 1)).toBe(false);
    expect(isNewerVersion({ version: '1.0.1', versionCode: 1 }, '1.0.0', 1)).toBe(true);
    expect(isNewerVersion({ version: '1.0.0', versionCode: 2 }, '1.0.0', 1)).toBe(true);
    expect(safeApkUrl('javascript:alert(1)')).toBeNull();
    expect(safeApkUrl('http://insecure.example/app.apk')).toBeNull();
    expect(safeApkUrl('https://github.com/org/repo/releases/latest/download/inboxy.apk')).toBe(
      'https://github.com/org/repo/releases/latest/download/inboxy.apk'
    );

    // 1. Same version -> no banner
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/version.json')) {
        return jsonResponse({
          version: '1.0.0',
          versionCode: 1,
          releaseDate: '2026-12-13',
          apkUrl: '/downloads/inboxy.apk',
          changelog: [],
        });
      }
      if (url.endsWith('/api/auth/me')) {
        return jsonResponse({ error: 'unauthorized' }, 401);
      }
      return jsonResponse({});
    }) as typeof fetch;

    const first = render(<App />);
    await screen.findByLabelText(/Email address/i);
    expect(screen.queryByText(/Update available/i)).not.toBeInTheDocument();
    first.unmount();

    // 2. Newer version -> Update available banner links to /download
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/version.json')) {
        return jsonResponse({
          version: '1.2.0',
          versionCode: 3,
          releaseDate: '2026-12-14',
          apkUrl: '/downloads/inboxy.apk',
          changelog: ['Update test'],
        });
      }
      if (url.endsWith('/api/auth/me')) {
        return jsonResponse({ error: 'unauthorized' }, 401);
      }
      return jsonResponse({});
    }) as typeof fetch;

    render(<App />);
    const updateLink = await screen.findByRole('link', { name: /Update available \(v1\.2\.0\)/i });
    expect(updateLink).toHaveAttribute('href', '/download');
  });
});
