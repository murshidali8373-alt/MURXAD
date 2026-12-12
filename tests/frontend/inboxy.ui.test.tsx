import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlansScreen } from '../../src/components/MeAndBusinessScreens.tsx';
import { MessagesScreen } from '../../src/components/MessagesScreen.tsx';
import { AvatarWithPlatformBadge } from '../../src/components/PlatformLogo.tsx';
import { InboxyProvider } from '../../src/context/InboxyContext.tsx';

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
});
