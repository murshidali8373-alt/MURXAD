import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  CreateAppOptions,
  createApp,
  isDisallowedIp,
} from '../server.ts';

async function startTestServer(opts: CreateAppOptions = {}) {
  const app = createApp({
    dbPath: ':memory:',
    nodeEnv: 'test',
    jwtSecret: 'test-jwt-secret-key-for-unit-tests-only',
    encKeyHex: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    geminiApiKey: opts.geminiApiKey ?? '',
    startBackgroundSync: false,
    ...opts,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  return {
    baseUrl,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      app.close();
    },
  };
}

function extractSessionCookie(res: Response): string {
  const raw = res.headers.get('set-cookie') || '';
  const match = raw.match(/inboxy_session=([^;]+)/);
  assert.ok(match, `Expected inboxy_session Set-Cookie header, got: ${raw}`);
  return `inboxy_session=${match[1]}`;
}

test('Health reports only whether AI key is set and platforms return live connectors', async () => {
  const srv = await startTestServer({ geminiApiKey: '' });
  try {
    const h = await fetch(`${srv.baseUrl}/health`);
    assert.equal(h.status, 200);
    const hJson = (await h.json()) as Record<string, unknown>;
    assert.equal(hJson.ok, true);
    assert.equal(hJson.aiKeySet, false);
    assert.equal('aiConfigured' in hJson, false);

    const p = await fetch(`${srv.baseUrl}/api/platforms`);
    assert.equal(p.status, 200);
    const platforms = (await p.json()) as Array<{ id: string; capabilities: string[] }>;
    assert.deepEqual(
      platforms.map((x) => x.id).sort(),
      ['bluesky', 'mastodon', 'telegram']
    );
  } finally {
    await srv.close();
  }
});

test('Auth register/login/me lifecycle, Bearer support, and 401 enforcement', async () => {
  const srv = await startTestServer();
  try {
    const unauth = await fetch(`${srv.baseUrl}/api/accounts`);
    assert.equal(unauth.status, 401);

    const badReg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'meera@example.com', password: '123' }),
    });
    assert.equal(badReg.status, 400);

    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'Meera@Example.com', password: 'strongpassword123' }),
    });
    assert.equal(reg.status, 200);
    const regCookieHeader = reg.headers.get('set-cookie') || '';
    assert.match(regCookieHeader, /inboxy_session=/);
    assert.match(regCookieHeader, /HttpOnly/i);
    assert.match(regCookieHeader, /SameSite=Lax/i);
    const regJson = (await reg.json()) as { token: string; email: string };
    assert.ok(regJson.token);
    assert.equal(regJson.email, 'meera@example.com');

    const dup = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'meera@example.com', password: 'strongpassword123' }),
    });
    assert.equal(dup.status, 409);

    const login = await fetch(`${srv.baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'meera@example.com', password: 'strongpassword123' }),
    });
    assert.equal(login.status, 200);
    const { token } = (await login.json()) as { token: string };

    const accts = await fetch(`${srv.baseUrl}/api/accounts`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(accts.status, 200);
    assert.deepEqual(await accts.json(), []);

    const exp = await fetch(`${srv.baseUrl}/api/export`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(exp.status, 200);
    const expJson = (await exp.json()) as { accounts: unknown[]; items: unknown[] };
    assert.deepEqual(expJson.accounts, []);
    assert.deepEqual(expJson.items, []);

    const del = await fetch(`${srv.baseUrl}/api/me`, {
      method: 'DELETE',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(del.status, 200);

    const afterDel = await fetch(`${srv.baseUrl}/api/accounts`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(afterDel.status, 401);
  } finally {
    await srv.close();
  }
});

test('Session survives reload via HttpOnly cookie + GET /api/auth/me and clears on logout', async () => {
  const srv = await startTestServer();
  try {
    const login = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'reload@example.com', password: 'strongpassword123' }),
    });
    assert.equal(login.status, 200);
    const cookie = extractSessionCookie(login);

    // Simulate reload: only cookie sent, no Authorization header
    const me = await fetch(`${srv.baseUrl}/api/auth/me`, {
      headers: { cookie },
    });
    assert.equal(me.status, 200);
    const meJson = (await me.json()) as { id: number; email: string; created_at: number };
    assert.equal(meJson.email, 'reload@example.com');
    assert.ok(meJson.id > 0);

    // Logout clears cookie
    const out = await fetch(`${srv.baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: {
        cookie,
        origin: srv.baseUrl,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(out.status, 200);
    const clearedHeader = out.headers.get('set-cookie') || '';
    assert.match(clearedHeader, /inboxy_session=;/);

    // Without cookie, /api/auth/me returns 401
    const afterLogout = await fetch(`${srv.baseUrl}/api/auth/me`);
    assert.equal(afterLogout.status, 401);
  } finally {
    await srv.close();
  }
});

test('CSRF protection rejects cross-origin POST and non-JSON cookie mutations', async () => {
  const srv = await startTestServer();
  try {
    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'csrf@example.com', password: 'strongpassword123' }),
    });
    const cookie = extractSessionCookie(reg);

    // Cross-origin POST with cookie -> 403
    const crossOrigin = await fetch(`${srv.baseUrl}/api/sync`, {
      method: 'POST',
      headers: {
        cookie,
        origin: 'https://evil.example',
        'content-type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(crossOrigin.status, 403);

    // Non-JSON content-type on cookie POST -> 415
    const nonJson = await fetch(`${srv.baseUrl}/api/sync`, {
      method: 'POST',
      headers: {
        cookie,
        origin: srv.baseUrl,
        'content-type': 'text/plain',
      },
      body: 'hi',
    });
    assert.equal(nonJson.status, 415);

    // Same-origin JSON POST with cookie -> 200
    const sameOrigin = await fetch(`${srv.baseUrl}/api/sync`, {
      method: 'POST',
      headers: {
        cookie,
        origin: srv.baseUrl,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(sameOrigin.status, 200);

    // Bodyless DELETE without JSON content-type -> 415; with application/json -> passes CSRF (404 missing id)
    const badDelete = await fetch(`${srv.baseUrl}/api/accounts/999999`, {
      method: 'DELETE',
      headers: {
        cookie,
        origin: srv.baseUrl,
      },
    });
    assert.equal(badDelete.status, 415);

    const okDelete = await fetch(`${srv.baseUrl}/api/accounts/999999`, {
      method: 'DELETE',
      headers: {
        cookie,
        origin: srv.baseUrl,
        'content-type': 'application/json',
      },
    });
    assert.equal(okDelete.status, 404);
  } finally {
    await srv.close();
  }
});

test('SSE rejects query-string JWT, accepts cookie, and single-use ticket works once only', async () => {
  const srv = await startTestServer();
  try {
    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'sse@example.com', password: 'strongpassword123' }),
    });
    const cookie = extractSessionCookie(reg);
    const { token } = (await reg.json()) as { token: string };

    // Query-string JWT rejected even if valid
    const qJwt = await fetch(`${srv.baseUrl}/api/events?token=${encodeURIComponent(token)}`);
    assert.equal(qJwt.status, 401);

    // Request single-use ticket via Bearer
    const tRes = await fetch(`${srv.baseUrl}/api/events/ticket`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: '{}',
    });
    assert.equal(tRes.status, 200);
    const { ticket, expiresIn } = (await tRes.json()) as { ticket: string; expiresIn: number };
    assert.ok(ticket);
    assert.equal(expiresIn, 60);

    // First use of ticket opens SSE stream
    const ac1 = new AbortController();
    const sse1 = await fetch(`${srv.baseUrl}/api/events?ticket=${encodeURIComponent(ticket)}`, {
      signal: ac1.signal,
    });
    assert.equal(sse1.status, 200);
    assert.match(sse1.headers.get('content-type') || '', /text\/event-stream/);
    const reader = sse1.body!.getReader();
    const chunk = await reader.read();
    const text = new TextDecoder().decode(chunk.value);
    assert.match(text, /event: connected/);
    ac1.abort();

    // Second use of the exact same ticket must fail with 401
    const sse2 = await fetch(`${srv.baseUrl}/api/events?ticket=${encodeURIComponent(ticket)}`);
    assert.equal(sse2.status, 401);

    // Cookie-authenticated SSE works without ticket
    const ac2 = new AbortController();
    const sseCookie = await fetch(`${srv.baseUrl}/api/events`, {
      headers: { cookie },
      signal: ac2.signal,
    });
    assert.equal(sseCookie.status, 200);
    ac2.abort();
  } finally {
    await srv.close();
  }
});

test('SSRF protection blocks private/CGNAT/IPv6/mapped IPs, DNS rebinds, and redirects', async () => {
  // Direct IP range assertions
  for (const badIp of [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.5.4',
    '192.168.1.1',
    '100.64.0.1',
    '169.254.169.254',
    '0.0.0.0',
    '::1',
    '::',
    'fd00:ec2::254',
    'fe80::1',
    '::ffff:127.0.0.1',
    '::ffff:169.254.169.254',
    '::ffff:100.64.0.1',
    '::ffff:10.0.0.1',
  ]) {
    assert.equal(isDisallowedIp(badIp), true, `Expected ${badIp} to be blocked`);
  }
  assert.equal(isDisallowedIp('1.1.1.1'), false);
  assert.equal(isDisallowedIp('2606:4700:4700::1111'), false);

  // DNS resolution returning CGNAT / IPv4-mapped loopback / IPv6 link-local blocked at connect
  let currentResolvedIp = '100.64.0.1';
  let redirectResponse = false;
  const srv = await startTestServer({
    dnsLookup: async () => [{ address: currentResolvedIp, family: currentResolvedIp.includes(':') ? 6 : 4 }],
    fetchImpl: (async () => {
      if (redirectResponse) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        });
      }
      return new Response(JSON.stringify({ acct: 'tester' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch,
  });

  try {
    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'ssrf@example.com', password: 'strongpassword123' }),
    });
    const { token } = (await reg.json()) as { token: string };

    // Literal private hosts blocked
    for (const host of ['127.0.0.1', 'localhost', '169.254.169.254', '10.0.0.1', 'internal.local']) {
      const res = await fetch(`${srv.baseUrl}/api/accounts/mastodon`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ instance: host, token: 'dummy' }),
      });
      assert.equal(res.status, 400, `Expected 400 for blocked host ${host}`);
    }

    // Hostname resolving to CGNAT / IPv4-mapped loopback / IPv6 ULA blocked
    for (const badResolved of ['100.64.0.1', '::ffff:127.0.0.1', 'fd00:ec2::254']) {
      currentResolvedIp = badResolved;
      const res = await fetch(`${srv.baseUrl}/api/accounts/mastodon`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ instance: 'rebind.example', token: 'dummy' }),
      });
      assert.equal(res.status, 400, `Expected 400 when DNS resolves to ${badResolved}`);
    }

    // Public IP that responds with 302 redirect is blocked without following redirect
    currentResolvedIp = '93.184.216.34';
    redirectResponse = true;
    const redirRes = await fetch(`${srv.baseUrl}/api/accounts/mastodon`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ instance: 'mastodon.example', token: 'dummy' }),
    });
    assert.equal(redirRes.status, 400);
    const redirBody = (await redirRes.json()) as { error: string };
    assert.match(redirBody.error, /redirect/i);

    // Connect succeeds when DNS is public & no redirect, then re-checking on sync catches DNS rebind!
    redirectResponse = false;
    const okConnect = await fetch(`${srv.baseUrl}/api/accounts/mastodon`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ instance: 'mastodon.example', token: 'dummy' }),
    });
    assert.equal(okConnect.status, 201);

    // Simulate DNS rebind to loopback before sync
    currentResolvedIp = '127.0.0.1';
    const syncRes = await fetch(`${srv.baseUrl}/api/sync`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(syncRes.status, 200);
    const syncJson = (await syncRes.json()) as {
      accounts: Array<{ status: string; last_error: string | null }>;
    };
    assert.equal(syncJson.accounts[0].status, 'error');
    assert.match(syncJson.accounts[0].last_error || '', /disallowed|private/i);
  } finally {
    await srv.close();
  }
});

test('Production mode refuses to start without JWT_SECRET or ENC_KEY', () => {
  assert.throws(
    () =>
      createApp({
        dbPath: ':memory:',
        nodeEnv: 'production',
        jwtSecret: '',
        encKeyHex: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        startBackgroundSync: false,
      }),
    /JWT_SECRET/
  );

  assert.throws(
    () =>
      createApp({
        dbPath: ':memory:',
        nodeEnv: 'production',
        jwtSecret: 'a-strong-production-jwt-secret-value',
        encKeyHex: '',
        startBackgroundSync: false,
      }),
    /ENC_KEY/
  );
});

test('Feed query validation, AI 501 + 20/hr per-user rate limit, and Telegram webhook rejection', async () => {
  const srv = await startTestServer({ geminiApiKey: '' });
  try {
    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'feed@example.com', password: 'strongpassword123' }),
    });
    const { token } = (await reg.json()) as { token: string };

    const badKind = await fetch(`${srv.baseUrl}/api/feed?kind=invalid`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(badKind.status, 400);

    const posts = await fetch(`${srv.baseUrl}/api/feed?kind=post`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(posts.status, 200);
    assert.deepEqual(await posts.json(), { items: [], next: null });

    // First 20 AI draft attempts pass rate limit (hit 501 because key is empty)
    for (let i = 0; i < 20; i++) {
      const ai = await fetch(`${srv.baseUrl}/api/ai/draft`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ accountId: 1, convId: 'c1' }),
      });
      assert.equal(ai.status, 501);
    }
    // 21st attempt in the same hour is rate limited per user (429)
    const aiLimited = await fetch(`${srv.baseUrl}/api/ai/draft`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ accountId: 1, convId: 'c1' }),
    });
    assert.equal(aiLimited.status, 429);

    const sendNoConfirm = await fetch(`${srv.baseUrl}/api/messages/send`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ accountId: 1, convId: 'c1', text: 'Hi' }),
    });
    assert.equal(sendNoConfirm.status, 404);

    const wh = await fetch(`${srv.baseUrl}/webhooks/telegram/1`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: { chat: { id: 1 }, message_id: 1, text: 'hi' } }),
    });
    assert.equal(wh.status, 403);
  } finally {
    await srv.close();
  }
});

test('Bluesky DM 403 sets dm_status=no_permission, 5xx sets status=error, and later success resets dm_status=ok', async () => {
  let chatMode: '403' | '500' | 'ok' = '403';

  const srv = await startTestServer({
    fetchImpl: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('com.atproto.server.createSession')) {
        return new Response(
          JSON.stringify({
            handle: 'alice.bsky.social',
            did: 'did:plc:alice',
            accessJwt: 'access-1',
            refreshJwt: 'refresh-1',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.feed.getTimeline')) {
        return new Response(JSON.stringify({ feed: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('app.bsky.notification.listNotifications')) {
        return new Response(JSON.stringify({ notifications: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('chat.bsky.convo.listConvos')) {
        if (chatMode === '403') {
          return new Response(JSON.stringify({ error: 'ScopeMissing', message: 'No DM permission' }), {
            status: 403,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (chatMode === '500') {
          return new Response(JSON.stringify({ message: 'Upstream chat failure' }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response(
          JSON.stringify({
            convos: [
              {
                id: 'convo-1',
                members: [
                  { did: 'did:plc:alice', handle: 'alice.bsky.social' },
                  { did: 'did:plc:bob', handle: 'bob.bsky.social', displayName: 'Bob' },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.getMessages')) {
        return new Response(
          JSON.stringify({
            messages: [
              {
                id: 'msg-1',
                text: 'Hello from Bob',
                sentAt: new Date().toISOString(),
                sender: { did: 'did:plc:bob' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch,
  });

  try {
    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'bsky-dm@example.com', password: 'strongpassword123' }),
    });
    const { token } = (await reg.json()) as { token: string };

    // Connect triggers initial sync where chat.bsky returns 403
    const connect = await fetch(`${srv.baseUrl}/api/accounts/bluesky`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ identifier: 'alice.bsky.social', appPassword: 'abcd-efgh-ijkl-mnop' }),
    });
    assert.equal(connect.status, 201);
    const created = (await connect.json()) as { status: string; dm_status: string };
    assert.equal(created.status, 'ok');
    assert.equal(created.dm_status, 'no_permission');

    // GET /api/accounts exposes dm_status='no_permission'
    const list1 = await fetch(`${srv.baseUrl}/api/accounts`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(list1.status, 200);
    const accts1 = (await list1.json()) as Array<{ status: string; dm_status: string }>;
    assert.equal(accts1[0].dm_status, 'no_permission');

    // Later successful sync resets dm_status='ok'
    chatMode = 'ok';
    const syncOk = await fetch(`${srv.baseUrl}/api/sync`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(syncOk.status, 200);
    const syncOkJson = (await syncOk.json()) as {
      accounts: Array<{ status: string; dm_status: string }>;
    };
    assert.equal(syncOkJson.accounts[0].status, 'ok');
    assert.equal(syncOkJson.accounts[0].dm_status, 'ok');

    // Verify GET /api/accounts also shows dm_status='ok'
    const list2 = await fetch(`${srv.baseUrl}/api/accounts`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const accts2 = (await list2.json()) as Array<{ status: string; dm_status: string }>;
    assert.equal(accts2[0].dm_status, 'ok');

    // 5xx error on chat.bsky sets status='error', NOT dm_status='no_permission'
    chatMode = '500';
    const sync500 = await fetch(`${srv.baseUrl}/api/sync`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(sync500.status, 200);
    const sync500Json = (await sync500.json()) as {
      accounts: Array<{ status: string; dm_status: string; last_error: string | null }>;
    };
    assert.equal(sync500Json.accounts[0].status, 'error');
    assert.equal(sync500Json.accounts[0].dm_status, 'ok');
    assert.ok(sync500Json.accounts[0].last_error);
  } finally {
    await srv.close();
  }
});

test('Telegram webhook: photo+caption, edited_message, unknown update, duplicate dedupe, business_message, and stale >10m handling', async () => {
  let capturedWebhookSecret = '';
  let capturedAllowedUpdates: string[] = [];

  const srv = await startTestServer({
    publicUrl: 'https://inboxy.example',
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/getMe')) {
        return new Response(JSON.stringify({ ok: true, result: { username: 'inboxy_test_bot' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/setWebhook')) {
        const body = JSON.parse(String(init?.body || '{}')) as {
          secret_token?: string;
          allowed_updates?: string[];
        };
        capturedWebhookSecret = body.secret_token || '';
        capturedAllowedUpdates = body.allowed_updates || [];
        return new Response(JSON.stringify({ ok: true, result: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/deleteWebhook')) {
        return new Response(JSON.stringify({ ok: true, result: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch,
  });

  try {
    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'tg-wh@example.com', password: 'strongpassword123' }),
    });
    const { token } = (await reg.json()) as { token: string };

    const connect = await fetch(`${srv.baseUrl}/api/accounts/telegram`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ botToken: '123456:TEST_BOT_TOKEN' }),
    });
    assert.equal(connect.status, 201);
    const acct = (await connect.json()) as { id: number };
    assert.ok(capturedWebhookSecret);
    assert.deepEqual(capturedAllowedUpdates, ['message', 'edited_message', 'channel_post']);

    // Open SSE stream to verify stale updates do NOT emit new-item notifications while fresh ones do
    const tRes = await fetch(`${srv.baseUrl}/api/events/ticket`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{}',
    });
    const { ticket } = (await tRes.json()) as { ticket: string };
    const ac = new AbortController();
    const sseRes = await fetch(`${srv.baseUrl}/api/events?ticket=${encodeURIComponent(ticket)}`, {
      signal: ac.signal,
    });
    const sseReader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    let sseBuffer = '';
    const pumpSse = (async () => {
      try {
        while (true) {
          const { value, done } = await sseReader.read();
          if (done) break;
          sseBuffer += decoder.decode(value, { stream: true });
        }
      } catch {
        // aborted at end of test
      }
    })();

    const postWh = (payload: unknown) =>
      fetch(`${srv.baseUrl}/webhooks/telegram/${acct.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-telegram-bot-api-secret-token': capturedWebhookSecret,
        },
        body: JSON.stringify(payload),
      });

    const nowSec = Math.floor(Date.now() / 1000);

    // 1. Unknown update type -> 200, creates 0 rows
    const unknownRes = await postWh({ update_id: 1, callback_query: { id: 'cb1', data: 'tap' } });
    assert.equal(unknownRes.status, 200);

    // 2. business_message without business connection -> 200, ignored (0 rows)
    const bizRes = await postWh({
      update_id: 2,
      business_message: {
        message_id: 99,
        date: nowSec,
        chat: { id: 500 },
        text: 'Should be ignored',
      },
    });
    assert.equal(bizRes.status, 200);

    // 3. Stale (>10 min) message -> stored in DB with read=1 (unread=0), no SSE notification
    const staleRes = await postWh({
      update_id: 3,
      message: {
        message_id: 10,
        date: nowSec - 15 * 60,
        chat: { id: 700, title: 'Old Chat' },
        text: 'Old message',
      },
    });
    assert.equal(staleRes.status, 200);

    // Give async microtasks/SSE a brief moment and check no 'event: item' arrived for stale update
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(sseBuffer.includes('event: item'), false);

    // 4. Photo with caption -> stored as "[Photo] Receipt attached"
    const photoRes = await postWh({
      update_id: 4,
      message: {
        message_id: 20,
        date: nowSec,
        chat: { id: 800 },
        from: { first_name: 'Riya', last_name: 'Sen' },
        photo: [{ file_id: 'abc' }],
        caption: 'Receipt attached',
      },
    });
    assert.equal(photoRes.status, 200);

    // 5. Duplicate delivery of the exact same update -> creates only 1 row
    const dupRes = await postWh({
      update_id: 4,
      message: {
        message_id: 20,
        date: nowSec,
        chat: { id: 800 },
        from: { first_name: 'Riya', last_name: 'Sen' },
        photo: [{ file_id: 'abc' }],
        caption: 'Receipt attached',
      },
    });
    assert.equal(dupRes.status, 200);

    // Assert photo+caption stored before edit & deduped to 1 row
    const preEditExpRes = await fetch(`${srv.baseUrl}/api/export`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const preEditExp = (await preEditExpRes.json()) as {
      items: Array<{ ext_id: string; text: string; edited_at: number | null }>;
    };
    const preEditPhotos = preEditExp.items.filter((i) => i.ext_id === '800:20');
    assert.equal(preEditPhotos.length, 1);
    assert.equal(preEditPhotos[0].text, '[Photo] Receipt attached');
    assert.equal(preEditPhotos[0].edited_at, null);

    // 6. edited_message -> updates existing row's text & sets edited_at instead of duplicating
    const editRes = await postWh({
      update_id: 5,
      edited_message: {
        message_id: 20,
        date: nowSec,
        edit_date: nowSec + 5,
        chat: { id: 800 },
        from: { first_name: 'Riya', last_name: 'Sen' },
        photo: [{ file_id: 'abc' }],
        caption: 'Updated receipt caption',
      },
    });
    assert.equal(editRes.status, 200);

    // 7. channel_post with voice, plus document/video/sticker placeholders
    const channelRes = await postWh({
      update_id: 6,
      channel_post: {
        message_id: 30,
        date: nowSec,
        chat: { id: -100900, title: 'Updates Channel' },
        voice: { file_id: 'v1' },
      },
    });
    assert.equal(channelRes.status, 200);

    assert.equal(
      (
        await postWh({
          update_id: 7,
          message: {
            message_id: 31,
            date: nowSec,
            chat: { id: 901 },
            document: { file_id: 'd1' },
            caption: 'Invoice PDF',
          },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await postWh({
          update_id: 8,
          message: {
            message_id: 32,
            date: nowSec,
            chat: { id: 902 },
            video: { file_id: 'vid1' },
          },
        })
      ).status,
      200
    );
    assert.equal(
      (
        await postWh({
          update_id: 9,
          message: {
            message_id: 33,
            date: nowSec,
            chat: { id: 903 },
            sticker: { file_id: 'st1' },
          },
        })
      ).status,
      200
    );

    await new Promise((r) => setTimeout(r, 40));
    assert.equal(sseBuffer.includes('event: item'), true);
    ac.abort();
    await pumpSse;

    // Inspect stored rows via /api/export and /api/conversations
    const exp = await fetch(`${srv.baseUrl}/api/export`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(exp.status, 200);
    const expJson = (await exp.json()) as {
      items: Array<{
        ext_id: string;
        conv_id: string;
        text: string;
        edited_at: number | null;
        read: number;
      }>;
    };

    // 6 rows total: stale (700:10), photo+edited (800:20), channel voice (-100900:30), doc (901:31), video (902:32), sticker (903:33)
    assert.equal(expJson.items.length, 6);

    const staleItem = expJson.items.find((i) => i.ext_id === '700:10');
    assert.ok(staleItem);
    assert.equal(staleItem.text, 'Old message');
    assert.equal(staleItem.read, 1);

    const photoRows = expJson.items.filter((i) => i.ext_id === '800:20');
    assert.equal(photoRows.length, 1);
    assert.equal(photoRows[0].text, '[Photo] Updated receipt caption');
    assert.equal(photoRows[0].edited_at, (nowSec + 5) * 1000);

    assert.equal(expJson.items.find((i) => i.ext_id === '-100900:30')?.text, '[Voice]');
    assert.equal(expJson.items.find((i) => i.ext_id === '901:31')?.text, '[Document] Invoice PDF');
    assert.equal(expJson.items.find((i) => i.ext_id === '902:32')?.text, '[Video]');
    assert.equal(expJson.items.find((i) => i.ext_id === '903:33')?.text, '[Sticker]');

    // Conversations endpoint shows 0 unread for stale chat 700 and 1 unread for chat 800
    const convosRes = await fetch(`${srv.baseUrl}/api/conversations`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const convos = (await convosRes.json()) as Array<{ conv_id: string; unread: number }>;
    assert.equal(convos.find((c) => c.conv_id === '700')?.unread, 0);
    assert.equal(convos.find((c) => c.conv_id === '800')?.unread, 1);

    // Thread endpoint exposes edited_at
    const threadRes = await fetch(`${srv.baseUrl}/api/conversations/${acct.id}/800`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const threadMsgs = (await threadRes.json()) as Array<{ text: string; edited_at: number | null }>;
    assert.equal(threadMsgs.length, 1);
    assert.equal(threadMsgs[0].text, '[Photo] Updated receipt caption');
    assert.equal(threadMsgs[0].edited_at, (nowSec + 5) * 1000);
  } finally {
    await srv.close();
  }
});

test('Search: user isolation, FTS5/LIKE special chars (%, _, quotes), marker snippets, validation, and pagination', async () => {
  const now = Date.now();
  let syncUser = 'A';

  const srv = await startTestServer({
    fetchImpl: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('com.atproto.server.createSession')) {
        const handle = syncUser === 'A' ? 'alpha.bsky.social' : 'beta.bsky.social';
        const did = syncUser === 'A' ? 'did:plc:alpha' : 'did:plc:beta';
        return new Response(
          JSON.stringify({
            handle,
            did,
            accessJwt: `jwt-${syncUser}`,
            refreshJwt: `ref-${syncUser}`,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.feed.getTimeline')) {
        if (syncUser === 'B') {
          return new Response(
            JSON.stringify({
              feed: [
                {
                  post: {
                    uri: 'at://did:plc:beta/app.bsky.feed.post/b1',
                    author: { handle: 'beta.bsky.social', displayName: 'Beta Secret' },
                    record: {
                      text: 'Beta secret 50% foo_bar say "hello" <img src=x>',
                      createdAt: new Date(now - 500).toISOString(),
                    },
                  },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } }
          );
        }
        const pagedPosts = Array.from({ length: 5 }, (_, idx) => ({
          post: {
            uri: `at://did:plc:alpha/app.bsky.feed.post/page-${idx}`,
            author: { handle: 'author.bsky.social', displayName: 'Launch Author' },
            record: {
              text: `Launch milestone update #${idx} for Inboxy`,
              createdAt: new Date(now - (idx + 20) * 1000).toISOString(),
            },
          },
        }));
        return new Response(
          JSON.stringify({
            feed: [
              {
                post: {
                  uri: 'at://did:plc:alpha/app.bsky.feed.post/a1',
                  author: { handle: 'alpha.bsky.social', displayName: 'Alice' },
                  record: {
                    text: 'Flash sale: save 50% on bundles <script>alert(1)</script>',
                    createdAt: new Date(now - 1000).toISOString(),
                  },
                },
              },
              {
                post: {
                  uri: 'at://did:plc:alpha/app.bsky.feed.post/a2',
                  author: { handle: 'alpha.bsky.social', displayName: 'Alice' },
                  record: {
                    text: 'Save 50 off without percent sign',
                    createdAt: new Date(now - 2000).toISOString(),
                  },
                },
              },
              {
                post: {
                  uri: 'at://did:plc:alpha/app.bsky.feed.post/a3',
                  author: { handle: 'alpha.bsky.social', displayName: 'Alice' },
                  record: {
                    text: 'Identifier foo_bar matched cleanly',
                    createdAt: new Date(now - 3000).toISOString(),
                  },
                },
              },
              {
                post: {
                  uri: 'at://did:plc:alpha/app.bsky.feed.post/a4',
                  author: { handle: 'alpha.bsky.social', displayName: 'Alice' },
                  record: {
                    text: 'Identifier fooXbar should not match underscore',
                    createdAt: new Date(now - 4000).toISOString(),
                  },
                },
              },
              {
                post: {
                  uri: 'at://did:plc:alpha/app.bsky.feed.post/a5',
                  author: { handle: 'alpha.bsky.social', displayName: 'Alice' },
                  record: {
                    text: 'Quote test: say "hello" to everyone',
                    createdAt: new Date(now - 5000).toISOString(),
                  },
                },
              },
              ...pagedPosts,
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.notification.listNotifications')) {
        return new Response(
          JSON.stringify({
            notifications:
              syncUser === 'A'
                ? [
                    {
                      uri: 'at://did:plc:n1',
                      reason: 'mention',
                      author: { handle: 'maya.bsky.social', displayName: 'Maya' },
                      record: { text: 'Launch checklist ready' },
                      indexedAt: new Date(now - 6000).toISOString(),
                      isRead: false,
                    },
                  ]
                : [],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.listConvos')) {
        return new Response(JSON.stringify({ convos: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch,
  });

  try {
    // Register User A & connect Bluesky
    const regA = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'search-a@example.com', password: 'strongpassword123' }),
    });
    const { token: tokenA } = (await regA.json()) as { token: string };
    syncUser = 'A';
    const connA = await fetch(`${srv.baseUrl}/api/accounts/bluesky`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ identifier: 'alpha.bsky.social', appPassword: 'pw-a' }),
    });
    assert.equal(connA.status, 201);

    // Register User B & connect Bluesky
    const regB = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'search-b@example.com', password: 'strongpassword123' }),
    });
    const { token: tokenB } = (await regB.json()) as { token: string };
    syncUser = 'B';
    const connB = await fetch(`${srv.baseUrl}/api/accounts/bluesky`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ identifier: 'beta.bsky.social', appPassword: 'pw-b' }),
    });
    assert.equal(connB.status, 201);

    // Query length validation (< 2 or > 100 rejected with 400)
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/search?q=a`, { headers: { authorization: `Bearer ${tokenA}` } }))
        .status,
      400
    );
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/search?q=${encodeURIComponent('x'.repeat(101))}`, {
          headers: { authorization: `Bearer ${tokenA}` },
        })
      ).status,
      400
    );
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/search?q=Launch&kind=invalid`, {
          headers: { authorization: `Bearer ${tokenA}` },
        })
      ).status,
      400
    );

    // Literal '%' escaping: "50%" matches only User A's "50%" row (NOT "50 off", NOT User B's "Beta secret 50%")
    const pctRes = await fetch(`${srv.baseUrl}/api/search?q=${encodeURIComponent('50%')}`, {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    assert.equal(pctRes.status, 200);
    const pctJson = (await pctRes.json()) as {
      items: Array<{ text: string; snippet: string; author: string }>;
      next: number | null;
    };
    assert.equal(pctJson.items.length, 1);
    assert.match(pctJson.items[0].text, /50%/);
    assert.equal(pctJson.items[0].text.includes('Beta secret'), false);
    assert.equal(pctJson.items[0].snippet.includes('[[mark]]50%[[/mark]]'), true);
    assert.equal(pctJson.items[0].snippet.includes('<mark>'), false);

    // Literal '_' escaping: "foo_bar" matches foo_bar and NOT fooXbar
    const underRes = await fetch(`${srv.baseUrl}/api/search?q=${encodeURIComponent('foo_bar')}`, {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    assert.equal(underRes.status, 200);
    const underJson = (await underRes.json()) as { items: Array<{ text: string }> };
    assert.equal(underJson.items.length, 1);
    assert.equal(underJson.items[0].text, 'Identifier foo_bar matched cleanly');

    // Quotes in query: does not cause FTS syntax error and returns User A's row only
    const quoteRes = await fetch(
      `${srv.baseUrl}/api/search?q=${encodeURIComponent('say "hello"')}`,
      { headers: { authorization: `Bearer ${tokenA}` } }
    );
    assert.equal(quoteRes.status, 200);
    const quoteJson = (await quoteRes.json()) as { items: Array<{ text: string }> };
    assert.equal(quoteJson.items.length, 1);
    assert.equal(quoteJson.items[0].text, 'Quote test: say "hello" to everyone');

    // User B only sees User B's rows
    const userBRes = await fetch(`${srv.baseUrl}/api/search?q=${encodeURIComponent('50%')}`, {
      headers: { authorization: `Bearer ${tokenB}` },
    });
    const userBJson = (await userBRes.json()) as { items: Array<{ text: string }> };
    assert.equal(userBJson.items.length, 1);
    assert.match(userBJson.items[0].text, /Beta secret/);

    // Kind filter & cursor pagination (6 "Launch" items total: 1 notif + 5 posts; page limit=2)
    const page1 = await fetch(`${srv.baseUrl}/api/search?q=Launch&limit=2`, {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const page1Json = (await page1.json()) as {
      items: Array<{ id: number; kind: string; ts: number }>;
      next: number | null;
    };
    assert.equal(page1Json.items.length, 2);
    assert.ok(page1Json.next);

    const page2 = await fetch(
      `${srv.baseUrl}/api/search?q=Launch&limit=2&before=${page1Json.next}`,
      { headers: { authorization: `Bearer ${tokenA}` } }
    );
    const page2Json = (await page2.json()) as {
      items: Array<{ id: number; ts: number }>;
      next: number | null;
    };
    assert.equal(page2Json.items.length, 2);
    assert.ok(page2Json.next);

    const page3 = await fetch(
      `${srv.baseUrl}/api/search?q=Launch&limit=2&before=${page2Json.next}`,
      { headers: { authorization: `Bearer ${tokenA}` } }
    );
    const page3Json = (await page3.json()) as {
      items: Array<{ id: number; ts: number }>;
      next: number | null;
    };
    assert.equal(page3Json.items.length, 2);

    const allIds = [...page1Json.items, ...page2Json.items, ...page3Json.items].map((i) => i.id);
    assert.equal(new Set(allIds).size, 6);

    // Filter to notification only
    const notifOnly = await fetch(`${srv.baseUrl}/api/search?q=Launch&kind=notification`, {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const notifJson = (await notifOnly.json()) as { items: Array<{ kind: string }> };
    assert.equal(notifJson.items.length, 1);
    assert.equal(notifJson.items[0].kind, 'notification');
  } finally {
    await srv.close();
  }
});

test('Summary returns real SQLite counts, unread/pending-reply totals, and tz-aware itemsSyncedToday', async () => {
  const now = Date.now();
  const threeDaysAgo = now - 3 * 24 * 60 * 60 * 1000;

  const srv = await startTestServer({
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('com.atproto.server.createSession')) {
        return new Response(
          JSON.stringify({
            handle: 'alice.bsky.social',
            did: 'did:plc:alice',
            accessJwt: 'jwt-a',
            refreshJwt: 'ref-a',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.feed.getTimeline')) {
        return new Response(
          JSON.stringify({
            feed: [
              {
                post: {
                  uri: 'at://p1',
                  author: { handle: 'u1.bsky.social' },
                  record: { text: 'Post today 1', createdAt: new Date(now - 5000).toISOString() },
                },
              },
              {
                post: {
                  uri: 'at://p2',
                  author: { handle: 'u2.bsky.social' },
                  record: { text: 'Post today 2', createdAt: new Date(now - 6000).toISOString() },
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.notification.listNotifications')) {
        return new Response(
          JSON.stringify({
            notifications: [
              {
                uri: 'at://n1',
                reason: 'like',
                author: { handle: 'u1.bsky.social' },
                indexedAt: new Date(now - 4000).toISOString(),
                isRead: false,
              },
              {
                uri: 'at://n2',
                reason: 'follow',
                author: { handle: 'u2.bsky.social' },
                indexedAt: new Date(threeDaysAgo).toISOString(),
                isRead: true,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.listConvos')) {
        return new Response(
          JSON.stringify({
            convos: [
              {
                id: 'c-pending',
                members: [
                  { did: 'did:plc:alice', handle: 'alice.bsky.social' },
                  { did: 'did:plc:bob', handle: 'bob.bsky.social', displayName: 'Bob' },
                ],
              },
              {
                id: 'c-replied',
                members: [
                  { did: 'did:plc:alice', handle: 'alice.bsky.social' },
                  { did: 'did:plc:cara', handle: 'cara.bsky.social', displayName: 'Cara' },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.getMessages') && url.includes('c-pending')) {
        return new Response(
          JSON.stringify({
            messages: [
              {
                id: 'm1',
                text: 'Hey, are you free?',
                sentAt: new Date(now - 3000).toISOString(),
                sender: { did: 'did:plc:bob' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.getMessages') && url.includes('c-replied')) {
        return new Response(
          JSON.stringify({
            messages: [
              {
                id: 'm2',
                text: 'Old question',
                sentAt: new Date(threeDaysAgo).toISOString(),
                sender: { did: 'did:plc:cara' },
              },
              {
                id: 'm3',
                text: 'Yes, answered!',
                sentAt: new Date(now - 2000).toISOString(),
                sender: { did: 'did:plc:alice' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/accounts/verify_credentials')) {
        return new Response(JSON.stringify({ acct: 'masto_user' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/timelines/home')) {
        return new Response(
          JSON.stringify([
            {
              id: 'masto-p1',
              created_at: new Date(now - 1000).toISOString(),
              content: '<p>Mastodon today</p>',
              account: { acct: 'dev', display_name: 'Dev' },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/notifications')) {
        return new Response(
          JSON.stringify([
            {
              id: 'masto-n1',
              type: 'mention',
              created_at: new Date(now - 1500).toISOString(),
              account: { acct: 'friend', display_name: 'Friend' },
              status: { content: '<p>Hi!</p>' },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch,
  });

  try {
    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'summary@example.com', password: 'strongpassword123' }),
    });
    const { token } = (await reg.json()) as { token: string };

    const c1 = await fetch(`${srv.baseUrl}/api/accounts/bluesky`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ identifier: 'alice.bsky.social', appPassword: 'pw' }),
    });
    assert.equal(c1.status, 201);

    const c2 = await fetch(`${srv.baseUrl}/api/accounts/mastodon`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ instance: 'mastodon.social', token: 'm-tok' }),
    });
    assert.equal(c2.status, 201);

    // Invalid IANA timezone returns 400
    const badTz = await fetch(`${srv.baseUrl}/api/summary?tz=Invalid/Zone`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(badTz.status, 400);

    // Query with UTC tz (6 today items: 2 bsky posts + 1 bsky notif + 1 bsky m1 + 1 bsky m3 + 1 masto post + 1 masto notif = 7 today, 2 threeDaysAgo)
    const sumRes = await fetch(`${srv.baseUrl}/api/summary?tz=UTC`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(sumRes.status, 200);
    const sum = (await sumRes.json()) as {
      totalAccounts: number;
      totalPosts: number;
      totalMessages: number;
      totalNotifications: number;
      unreadMessages: number;
      unreadNotifications: number;
      pendingReplies: number;
      itemsSyncedToday: number;
      accounts: Array<{
        platform: string;
        posts: number;
        messages: number;
        notifications: number;
        total: number;
        last_sync: number | null;
      }>;
    };

    assert.equal(sum.totalAccounts, 2);
    assert.equal(sum.totalPosts, 3);
    assert.equal(sum.totalMessages, 3);
    assert.equal(sum.totalNotifications, 3);
    // Unread messages: m1 (outgoing=0, read=0) + m2 (outgoing=0, read=0) = 2
    assert.equal(sum.unreadMessages, 2);
    // Unread notifications: bsky n1 (isRead=false) + masto n1 (read=0) = 2
    assert.equal(sum.unreadNotifications, 2);
    // Pending replies: c-pending latest is m1 (outgoing=0), c-replied latest is m3 (outgoing=1) -> 1
    assert.equal(sum.pendingReplies, 1);
    // Today items in UTC: 7 items from today, 2 items from 3 days ago excluded
    assert.equal(sum.itemsSyncedToday, 7);

    const bskyAcct = sum.accounts.find((a) => a.platform === 'bluesky');
    const mastoAcct = sum.accounts.find((a) => a.platform === 'mastodon');
    assert.ok(bskyAcct && mastoAcct);
    assert.equal(bskyAcct.posts, 2);
    assert.equal(bskyAcct.messages, 3);
    assert.equal(bskyAcct.notifications, 2);
    assert.equal(bskyAcct.total, 7);
    assert.ok(bskyAcct.last_sync);
    assert.equal(mastoAcct.posts, 1);
    assert.equal(mastoAcct.messages, 0);
    assert.equal(mastoAcct.notifications, 1);
    assert.equal(mastoAcct.total, 2);
    assert.ok(mastoAcct.last_sync);

    // Also verify tzOffset param works cleanly
    const tzOffRes = await fetch(`${srv.baseUrl}/api/summary?tzOffset=-330`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(tzOffRes.status, 200);
    const tzOffJson = (await tzOffRes.json()) as { itemsSyncedToday: number };
    assert.equal(tzOffJson.itemsSyncedToday, 7);
  } finally {
    await srv.close();
  }
});

test('Media & link previews: maps Bluesky/Mastodon fixtures, drops http:// & javascript: URLs, and enforces safe CSP', async () => {
  const now = Date.now();
  const srv = await startTestServer({
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('com.atproto.server.createSession')) {
        return new Response(
          JSON.stringify({
            handle: 'media.bsky.social',
            did: 'did:plc:media',
            accessJwt: 'jwt-m',
            refreshJwt: 'ref-m',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.feed.getTimeline')) {
        return new Response(
          JSON.stringify({
            feed: [
              {
                post: {
                  uri: 'at://bsky-images',
                  author: { handle: 'a.bsky.social' },
                  record: { text: 'Bsky photos', createdAt: new Date(now - 1000).toISOString() },
                  embed: {
                    $type: 'app.bsky.embed.recordWithMedia#view',
                    media: {
                      $type: 'app.bsky.embed.images#view',
                      images: [
                        {
                          fullsize: 'https://cdn.bsky.app/img/full/1.jpg',
                          thumb: 'https://cdn.bsky.app/img/thumb/1.jpg',
                          alt: 'Mountain sunrise',
                          aspectRatio: { width: 1200, height: 800 },
                        },
                        {
                          fullsize: 'http://insecure.example/bad.jpg',
                          thumb: 'http://insecure.example/bad-thumb.jpg',
                          alt: 'Insecure',
                        },
                      ],
                    },
                  },
                },
              },
              {
                post: {
                  uri: 'at://bsky-link',
                  author: { handle: 'a.bsky.social' },
                  record: { text: 'Bsky link card', createdAt: new Date(now - 2000).toISOString() },
                  embed: {
                    $type: 'app.bsky.embed.external#view',
                    external: {
                      uri: 'https://www.example.com/article',
                      title: 'Design Notes',
                      description: 'Deep dive into mobile inbox layouts',
                      thumb: 'https://cdn.bsky.app/img/card.jpg',
                    },
                  },
                },
              },
              {
                post: {
                  uri: 'at://bsky-video',
                  author: { handle: 'a.bsky.social' },
                  record: { text: 'Bsky video post', createdAt: new Date(now - 3000).toISOString() },
                  embed: {
                    $type: 'app.bsky.embed.video#view',
                    playlist: 'https://video.bsky.app/watch/123/playlist.m3u8',
                    thumbnail: 'https://video.bsky.app/watch/123/thumb.jpg',
                    alt: 'Demo clip',
                    aspectRatio: { width: 1920, height: 1080 },
                  },
                },
              },
              {
                post: {
                  uri: 'at://bsky-xss-plain',
                  author: { handle: 'a.bsky.social' },
                  record: { text: 'Bad link post', createdAt: new Date(now - 4000).toISOString() },
                  embed: {
                    external: {
                      uri: 'javascript:alert(1)',
                      title: 'XSS attempt',
                      thumb: 'http://insecure.example/card.png',
                    },
                  },
                },
              },
              {
                post: {
                  uri: 'at://bsky-text-only',
                  author: { handle: 'a.bsky.social' },
                  record: { text: 'Just plain text', createdAt: new Date(now - 5000).toISOString() },
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.notification.listNotifications')) {
        return new Response(JSON.stringify({ notifications: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('chat.bsky.convo.listConvos')) {
        return new Response(JSON.stringify({ convos: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/accounts/verify_credentials')) {
        return new Response(JSON.stringify({ acct: 'masto_media' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/timelines/home')) {
        return new Response(
          JSON.stringify([
            {
              id: 'masto-media-1',
              created_at: new Date(now - 6000).toISOString(),
              content: '<p>Mastodon media + card</p>',
              account: { acct: 'photo', display_name: 'Photographer' },
              media_attachments: [
                {
                  type: 'image',
                  url: 'https://files.mastodon.social/media/1.png',
                  preview_url: 'https://files.mastodon.social/media/1-small.png',
                  description: 'Studio shot',
                  meta: { original: { width: 1000, height: 1000 } },
                },
                {
                  type: 'gifv',
                  url: 'https://files.mastodon.social/media/anim.mp4',
                  preview_url: 'https://files.mastodon.social/media/anim.png',
                  meta: { original: { width: 640, height: 360 } },
                },
                {
                  type: 'image',
                  url: 'http://files.mastodon.social/media/insecure.png',
                },
              ],
              card: {
                url: 'https://docs.joinmastodon.org/api/',
                title: 'Mastodon API Docs',
                description: 'Official documentation',
                image: 'https://docs.joinmastodon.org/card.png',
              },
            },
            {
              id: 'masto-plain',
              created_at: new Date(now - 7000).toISOString(),
              content: '<p>No media here</p>',
              account: { acct: 'plain', display_name: 'Plain' },
              media_attachments: [],
              card: { url: 'javascript:alert(2)', title: 'Evil' },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/notifications')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch,
  });

  try {
    // Check CSP headers on /health allow https: images/media without loosening script-src
    const healthRes = await fetch(`${srv.baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const csp = healthRes.headers.get('content-security-policy') || '';
    assert.match(csp, /img-src 'self' data: https:/);
    assert.match(csp, /media-src 'self' https:/);
    assert.match(csp, /script-src 'self'(?:;|$)/);

    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'media@example.com', password: 'strongpassword123' }),
    });
    const { token } = (await reg.json()) as { token: string };

    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/accounts/bluesky`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ identifier: 'media.bsky.social', appPassword: 'pw' }),
        })
      ).status,
      201
    );
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/accounts/mastodon`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ instance: 'mastodon.social', token: 'm-tok' }),
        })
      ).status,
      201
    );

    const feedRes = await fetch(`${srv.baseUrl}/api/feed?kind=post`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(feedRes.status, 200);
    const feedJson = (await feedRes.json()) as {
      items: Array<{
        ext_id: string;
        text: string;
        media: Array<{
          type: string;
          url: string;
          thumb_url?: string | null;
          width?: number | null;
          height?: number | null;
          alt?: string | null;
          title?: string | null;
          domain?: string | null;
        }>;
      }>;
    };

    const byExt = new Map(feedJson.items.map((it) => [it.ext_id, it]));

    // Bluesky image post: only https image kept, http image dropped
    const bImg = byExt.get('at://bsky-images');
    assert.ok(bImg);
    assert.equal(bImg.media.length, 1);
    assert.equal(bImg.media[0].type, 'image');
    assert.equal(bImg.media[0].url, 'https://cdn.bsky.app/img/full/1.jpg');
    assert.equal(bImg.media[0].width, 1200);
    assert.equal(bImg.media[0].height, 800);
    assert.equal(bImg.media[0].alt, 'Mountain sunrise');

    // Bluesky external link preview: www. stripped from domain
    const bLink = byExt.get('at://bsky-link');
    assert.ok(bLink);
    assert.equal(bLink.media.length, 1);
    assert.equal(bLink.media[0].type, 'link');
    assert.equal(bLink.media[0].domain, 'example.com');
    assert.equal(bLink.media[0].title, 'Design Notes');

    // Bluesky video post
    const bVid = byExt.get('at://bsky-video');
    assert.ok(bVid);
    assert.equal(bVid.media.length, 1);
    assert.equal(bVid.media[0].type, 'video');
    assert.equal(bVid.media[0].thumb_url, 'https://video.bsky.app/watch/123/thumb.jpg');

    // javascript: and http:// dropped -> empty media array
    assert.deepEqual(byExt.get('at://bsky-xss-plain')?.media, []);
    assert.deepEqual(byExt.get('at://bsky-text-only')?.media, []);

    // Mastodon media + card: http:// attachment dropped; image, gif, and link kept
    const mMedia = byExt.get('masto-media-1');
    assert.ok(mMedia);
    assert.equal(mMedia.media.length, 3);
    assert.deepEqual(
      mMedia.media.map((m) => m.type),
      ['image', 'gif', 'link']
    );
    assert.equal(mMedia.media[0].alt, 'Studio shot');
    assert.equal(mMedia.media[2].domain, 'docs.joinmastodon.org');

    // Mastodon plain + javascript: card -> empty media array
    assert.deepEqual(byExt.get('masto-plain')?.media, []);

    // Search also returns parsed media attachments
    const searchRes = await fetch(`${srv.baseUrl}/api/search?q=Mastodon%20media`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const searchJson = (await searchRes.json()) as {
      items: Array<{ media: Array<{ type: string; url: string }> }>;
    };
    assert.equal(searchJson.items.length, 1);
    assert.equal(searchJson.items[0].media.length, 3);
  } finally {
    await srv.close();
  }
});

test('POST /api/messages/send: validates confirm, capability, ownership, max length, and calls connector once on happy path', async () => {
  let sendCalls = 0;
  let lastSentBody: Record<string, unknown> | null = null;
  let activeUser = 'A';

  const srv = await startTestServer({
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('com.atproto.server.createSession')) {
        return new Response(
          JSON.stringify({
            handle: activeUser === 'A' ? 'a.bsky.social' : 'b.bsky.social',
            did: activeUser === 'A' ? 'did:plc:usera' : 'did:plc:userb',
            accessJwt: `jwt-${activeUser}`,
            refreshJwt: `ref-${activeUser}`,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.feed.getTimeline')) {
        return new Response(JSON.stringify({ feed: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('app.bsky.notification.listNotifications')) {
        return new Response(JSON.stringify({ notifications: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('chat.bsky.convo.listConvos')) {
        return new Response(
          JSON.stringify({
            convos: [
              {
                id: 'conv-1',
                members: [
                  { did: 'did:plc:usera', handle: 'a.bsky.social' },
                  { did: 'did:plc:peer', handle: 'peer.bsky.social', displayName: 'Peer' },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.getMessages')) {
        return new Response(
          JSON.stringify({
            messages: [
              {
                id: 'in-1',
                text: 'Hi there',
                sentAt: new Date(Date.now() - 2000).toISOString(),
                sender: { did: 'did:plc:peer' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.sendMessage')) {
        sendCalls += 1;
        lastSentBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({ id: 'sent-ext-1', sentAt: new Date().toISOString() }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/accounts/verify_credentials')) {
        return new Response(JSON.stringify({ acct: 'masto_send_check' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/timelines/home') || url.includes('/api/v1/notifications')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch,
  });

  try {
    const regA = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'send-a@example.com', password: 'strongpassword123' }),
    });
    const { token: tokenA } = (await regA.json()) as { token: string };

    activeUser = 'A';
    const bskyA = (await (
      await fetch(`${srv.baseUrl}/api/accounts/bluesky`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ identifier: 'a.bsky.social', appPassword: 'pw' }),
      })
    ).json()) as { id: number };

    const mastoA = (await (
      await fetch(`${srv.baseUrl}/api/accounts/mastodon`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ instance: 'mastodon.social', token: 'm-tok' }),
      })
    ).json()) as { id: number };

    const regB = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'send-b@example.com', password: 'strongpassword123' }),
    });
    const { token: tokenB } = (await regB.json()) as { token: string };

    activeUser = 'B';
    const bskyB = (await (
      await fetch(`${srv.baseUrl}/api/accounts/bluesky`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenB}` },
        body: JSON.stringify({ identifier: 'b.bsky.social', appPassword: 'pw' }),
      })
    ).json()) as { id: number };

    const postSend = (token: string, body: Record<string, unknown>) =>
      fetch(`${srv.baseUrl}/api/messages/send`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      });

    // confirm missing -> 400
    assert.equal(
      (await postSend(tokenA, { accountId: bskyA.id, convId: 'conv-1', text: 'Hello' })).status,
      400
    );
    // confirm: false -> 400
    assert.equal(
      (
        await postSend(tokenA, {
          accountId: bskyA.id,
          convId: 'conv-1',
          text: 'Hello',
          confirm: false,
        })
      ).status,
      400
    );
    // platform without send capability (Mastodon) -> 422
    assert.equal(
      (
        await postSend(tokenA, {
          accountId: mastoA.id,
          convId: 'conv-1',
          text: 'Hello',
          confirm: true,
        })
      ).status,
      422
    );
    // wrong account id -> 404
    assert.equal(
      (
        await postSend(tokenA, {
          accountId: 999999,
          convId: 'conv-1',
          text: 'Hello',
          confirm: true,
        })
      ).status,
      404
    );
    // another user's account -> 404
    assert.equal(
      (
        await postSend(tokenA, {
          accountId: bskyB.id,
          convId: 'conv-1',
          text: 'Hello',
          confirm: true,
        })
      ).status,
      404
    );
    // text over 4000 chars -> 400
    assert.equal(
      (
        await postSend(tokenA, {
          accountId: bskyA.id,
          convId: 'conv-1',
          text: 'x'.repeat(4001),
          confirm: true,
        })
      ).status,
      400
    );

    assert.equal(sendCalls, 0);

    // Happy path: calls connector once and stores outgoing=1 item
    const okRes = await postSend(tokenA, {
      accountId: bskyA.id,
      convId: 'conv-1',
      text: 'Confirmed reply!',
      confirm: true,
    });
    assert.equal(okRes.status, 200);
    const okJson = (await okRes.json()) as { ok: boolean; ext_id: string };
    assert.equal(okJson.ok, true);
    assert.equal(okJson.ext_id, 'sent-ext-1');
    assert.equal(sendCalls, 1);
    assert.deepEqual(lastSentBody, { convoId: 'conv-1', message: { text: 'Confirmed reply!' } });

    const threadRes = await fetch(`${srv.baseUrl}/api/conversations/${bskyA.id}/conv-1`, {
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const msgs = (await threadRes.json()) as Array<{ text: string; outgoing: number }>;
    const outgoingMsgs = msgs.filter((m) => m.outgoing === 1);
    assert.equal(outgoingMsgs.length, 1);
    assert.equal(outgoingMsgs[0].text, 'Confirmed reply!');
  } finally {
    await srv.close();
  }
});

test('POST /api/ai/draft: returns sent:false, creates no outgoing item, and enforces ownership', async () => {
  let connectorSendCalls = 0;
  let activeUser = 'A';
  const origGlobalFetch = globalThis.fetch;

  const srv = await startTestServer({
    geminiApiKey: 'mock-gemini-key-for-test',
    fetchImpl: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('com.atproto.server.createSession')) {
        return new Response(
          JSON.stringify({
            handle: activeUser === 'A' ? 'a.bsky.social' : 'b.bsky.social',
            did: activeUser === 'A' ? 'did:plc:a' : 'did:plc:b',
            accessJwt: `jwt-${activeUser}`,
            refreshJwt: `ref-${activeUser}`,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.feed.getTimeline') || url.includes('app.bsky.notification.listNotifications')) {
        return new Response(JSON.stringify({ feed: [], notifications: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('chat.bsky.convo.listConvos')) {
        return new Response(
          JSON.stringify({
            convos: [
              {
                id: 'c-draft',
                members: [
                  { did: activeUser === 'A' ? 'did:plc:a' : 'did:plc:b', handle: 'me.bsky.social' },
                  { did: 'did:plc:cust', handle: 'cust.bsky.social', displayName: 'Customer' },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.getMessages')) {
        return new Response(
          JSON.stringify({
            messages: [
              {
                id: 'm-in',
                text: 'Is this order ready?',
                sentAt: new Date().toISOString(),
                sender: { did: 'did:plc:cust' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.sendMessage')) {
        connectorSendCalls += 1;
        return new Response(JSON.stringify({ id: 'should-never-send' }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch,
  });

  // Intercept @google/genai outbound HTTPS calls while passing localhost calls to real fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('generativelanguage.googleapis.com')) {
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ text: 'Yes, your order is ready for pickup!' }],
              },
              finishReason: 'STOP',
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return origGlobalFetch(input, init);
  }) as typeof fetch;

  try {
    const regA = await origGlobalFetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'draft-a@example.com', password: 'strongpassword123' }),
    });
    const { token: tokenA } = (await regA.json()) as { token: string };
    activeUser = 'A';
    const acctA = (await (
      await origGlobalFetch(`${srv.baseUrl}/api/accounts/bluesky`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ identifier: 'a.bsky.social', appPassword: 'pw' }),
      })
    ).json()) as { id: number };

    const regB = await origGlobalFetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'draft-b@example.com', password: 'strongpassword123' }),
    });
    const { token: tokenB } = (await regB.json()) as { token: string };
    activeUser = 'B';
    const acctB = (await (
      await origGlobalFetch(`${srv.baseUrl}/api/accounts/bluesky`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenB}` },
        body: JSON.stringify({ identifier: 'b.bsky.social', appPassword: 'pw' }),
      })
    ).json()) as { id: number };

    // Cannot draft on another user's account
    const foreignDraft = await origGlobalFetch(`${srv.baseUrl}/api/ai/draft`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ accountId: acctB.id, convId: 'c-draft' }),
    });
    assert.equal(foreignDraft.status, 404);

    // Own conversation returns draft + sent:false and never creates an outgoing item
    const draftRes = await origGlobalFetch(`${srv.baseUrl}/api/ai/draft`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ accountId: acctA.id, convId: 'c-draft' }),
    });
    assert.equal(draftRes.status, 200);
    const draftJson = (await draftRes.json()) as { draft: string; sent: boolean };
    assert.equal(draftJson.sent, false);
    assert.equal(draftJson.draft, 'Yes, your order is ready for pickup!');
    assert.equal(connectorSendCalls, 0);

    const threadMsgs = (await (
      await origGlobalFetch(`${srv.baseUrl}/api/conversations/${acctA.id}/c-draft`, {
        headers: { authorization: `Bearer ${tokenA}` },
      })
    ).json()) as Array<{ outgoing: number }>;
    assert.equal(threadMsgs.length, 1);
    assert.equal(threadMsgs[0].outgoing, 0);
  } finally {
    globalThis.fetch = origGlobalFetch;
    await srv.close();
  }
});

test('Deduplication across repeated syncs and repeated Telegram updates + webhook secret & can_reply', async () => {
  let webhookSecret = '';
  const nowSec = Math.floor(Date.now() / 1000);

  const srv = await startTestServer({
    publicUrl: 'https://inboxy.example',
    fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('com.atproto.server.createSession')) {
        return new Response(
          JSON.stringify({
            handle: 'dedupe.bsky.social',
            did: 'did:plc:dedupe',
            accessJwt: 'jwt',
            refreshJwt: 'ref',
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.feed.getTimeline')) {
        return new Response(
          JSON.stringify({
            feed: [
              {
                post: {
                  uri: 'at://dedupe-post-1',
                  author: { handle: 'a.bsky.social' },
                  record: { text: 'Same post every sync', createdAt: new Date().toISOString() },
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.notification.listNotifications')) {
        return new Response(
          JSON.stringify({
            notifications: [
              {
                uri: 'at://dedupe-notif-1',
                reason: 'like',
                author: { handle: 'fan.bsky.social' },
                indexedAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.listConvos')) {
        return new Response(
          JSON.stringify({
            convos: [
              {
                id: 'convo-dup',
                members: [
                  { did: 'did:plc:dedupe', handle: 'dedupe.bsky.social' },
                  { did: 'did:plc:other', handle: 'other.bsky.social' },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.getMessages')) {
        return new Response(
          JSON.stringify({
            messages: [
              {
                id: 'dm-dup-1',
                text: 'Same DM every sync',
                sentAt: new Date().toISOString(),
                sender: { did: 'did:plc:other' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/getMe')) {
        return new Response(JSON.stringify({ ok: true, result: { username: 'tg_dedupe_bot' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/setWebhook')) {
        const body = JSON.parse(String(init?.body || '{}')) as { secret_token?: string };
        webhookSecret = body.secret_token || '';
        return new Response(JSON.stringify({ ok: true, result: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch,
  });

  try {
    const reg = await fetch(`${srv.baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'dedupe@example.com', password: 'strongpassword123' }),
    });
    const { token } = (await reg.json()) as { token: string };

    // Connect Bluesky (runs sync #1) then run sync #2 explicitly
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/accounts/bluesky`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ identifier: 'dedupe.bsky.social', appPassword: 'pw' }),
        })
      ).status,
      201
    );
    assert.equal(
      (
        await fetch(`${srv.baseUrl}/api/sync`, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}` },
        })
      ).status,
      200
    );

    // Connect Telegram
    const tg = (await (
      await fetch(`${srv.baseUrl}/api/accounts/telegram`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ botToken: '123:abc' }),
      })
    ).json()) as { id: number };

    // Wrong webhook secret -> 403
    const badWh = await fetch(`${srv.baseUrl}/webhooks/telegram/${tg.id}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-telegram-bot-api-secret-token': 'wrong-secret',
      },
      body: JSON.stringify({
        update_id: 1,
        message: { message_id: 50, date: nowSec, chat: { id: 555, title: 'Neha' }, text: 'Hi!' },
      }),
    });
    assert.equal(badWh.status, 403);

    // Deliver the exact same valid Telegram update twice -> creates 1 row and conversation with can_reply: true
    for (const updateId of [10, 10]) {
      const okWh = await fetch(`${srv.baseUrl}/webhooks/telegram/${tg.id}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-telegram-bot-api-secret-token': webhookSecret,
        },
        body: JSON.stringify({
          update_id: updateId,
          message: { message_id: 51, date: nowSec, chat: { id: 556, title: 'Kiran' }, text: 'Order #9' },
        }),
      });
      assert.equal(okWh.status, 200);
    }

    const exp = (await (
      await fetch(`${srv.baseUrl}/api/export`, { headers: { authorization: `Bearer ${token}` } })
    ).json()) as { items: Array<{ platform: string; kind: string; ext_id: string }> };

    // 1 Bluesky post + 1 Bluesky notif + 1 Bluesky DM + 1 Telegram message = 4 rows total
    assert.equal(exp.items.length, 4);
    assert.equal(exp.items.filter((i) => i.ext_id === '556:51').length, 1);

    const convos = (await (
      await fetch(`${srv.baseUrl}/api/conversations`, {
        headers: { authorization: `Bearer ${token}` },
      })
    ).json()) as Array<{ account_id: number; conv_id: string; can_reply: boolean }>;
    const tgConvo = convos.find((c) => c.account_id === tg.id && c.conv_id === '556');
    assert.ok(tgConvo);
    assert.equal(tgConvo.can_reply, true);
  } finally {
    await srv.close();
  }
});

test('Tenant isolation across feed, conversations, search, summary, export, and complete account/user/FTS deletion', async () => {
  const tmpDb = path.join(os.tmpdir(), `inboxy-batch4-${Date.now()}-${Math.random().toString(16).slice(2)}.db`);
  let who: 'A' | 'B' = 'A';

  const srv = await startTestServer({
    dbPath: tmpDb,
    dnsLookup: async () => [{ address: '93.184.216.34', family: 4 }],
    fetchImpl: (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('com.atproto.server.createSession')) {
        return new Response(
          JSON.stringify({
            handle: who === 'A' ? 'alice-iso.bsky.social' : 'bob-iso.bsky.social',
            did: who === 'A' ? 'did:plc:isoa' : 'did:plc:isob',
            accessJwt: `jwt-${who}`,
            refreshJwt: `ref-${who}`,
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.feed.getTimeline')) {
        return new Response(
          JSON.stringify({
            feed: [
              {
                post: {
                  uri: `at://post-${who}`,
                  author: { handle: `${who}.bsky.social` },
                  record: { text: `TenantToken_${who} shared post`, createdAt: new Date().toISOString() },
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('app.bsky.notification.listNotifications')) {
        return new Response(
          JSON.stringify({
            notifications: [
              {
                uri: `at://notif-${who}`,
                reason: 'reply',
                author: { handle: `${who}-fan.bsky.social` },
                record: { text: `TenantToken_${who} notif` },
                indexedAt: new Date().toISOString(),
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.listConvos')) {
        return new Response(
          JSON.stringify({
            convos: [
              {
                id: `convo-${who}`,
                members: [
                  { did: who === 'A' ? 'did:plc:isoa' : 'did:plc:isob', handle: `${who}.bsky.social` },
                  { did: `did:plc:peer-${who}`, handle: `peer-${who}.bsky.social` },
                ],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('chat.bsky.convo.getMessages')) {
        return new Response(
          JSON.stringify({
            messages: [
              {
                id: `dm-${who}`,
                text: `TenantToken_${who} private dm`,
                sentAt: new Date().toISOString(),
                sender: { did: `did:plc:peer-${who}` },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/accounts/verify_credentials')) {
        return new Response(JSON.stringify({ acct: 'masto_iso' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.includes('/api/v1/timelines/home')) {
        return new Response(
          JSON.stringify([
            {
              id: 'masto-iso-1',
              created_at: new Date().toISOString(),
              content: '<p>MastodonSurvivorToken post</p>',
              account: { acct: 'm', display_name: 'M' },
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('/api/v1/notifications')) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch,
  });

  try {
    const { token: tokenA } = (await (
      await fetch(`${srv.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'iso-a@example.com', password: 'strongpassword123' }),
      })
    ).json()) as { token: string };
    const { token: tokenB } = (await (
      await fetch(`${srv.baseUrl}/api/auth/register`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'iso-b@example.com', password: 'strongpassword123' }),
      })
    ).json()) as { token: string };

    who = 'A';
    const bskyA = (await (
      await fetch(`${srv.baseUrl}/api/accounts/bluesky`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ identifier: 'alice-iso.bsky.social', appPassword: 'pw' }),
      })
    ).json()) as { id: number };
    const mastoA = (await (
      await fetch(`${srv.baseUrl}/api/accounts/mastodon`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
        body: JSON.stringify({ instance: 'mastodon.social', token: 'm-tok' }),
      })
    ).json()) as { id: number };

    who = 'B';
    const bskyB = (await (
      await fetch(`${srv.baseUrl}/api/accounts/bluesky`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenB}` },
        body: JSON.stringify({ identifier: 'bob-iso.bsky.social', appPassword: 'pw' }),
      })
    ).json()) as { id: number };

    const authA = { authorization: `Bearer ${tokenA}` };

    // Feed isolation (posts + notifications)
    const feedPostsA = (await (await fetch(`${srv.baseUrl}/api/feed?kind=post`, { headers: authA })).json()) as {
      items: Array<{ text: string }>;
    };
    const feedNotifsA = (await (
      await fetch(`${srv.baseUrl}/api/feed?kind=notification`, { headers: authA })
    ).json()) as { items: Array<{ text: string }> };
    assert.equal(feedPostsA.items.some((i) => i.text.includes('TenantToken_B')), false);
    assert.equal(feedNotifsA.items.some((i) => i.text.includes('TenantToken_B')), false);

    // Conversations + direct thread isolation
    const convosA = (await (await fetch(`${srv.baseUrl}/api/conversations`, { headers: authA })).json()) as Array<{
      conv_id: string;
    }>;
    assert.deepEqual(convosA.map((c) => c.conv_id), ['convo-A']);
    assert.equal(
      (await fetch(`${srv.baseUrl}/api/conversations/${bskyB.id}/convo-B`, { headers: authA })).status,
      404
    );

    // Search, summary, and export isolation
    const searchA = (await (
      await fetch(`${srv.baseUrl}/api/search?q=TenantToken`, { headers: authA })
    ).json()) as { items: Array<{ text: string }> };
    assert.equal(searchA.items.length, 3);
    assert.equal(searchA.items.every((i) => i.text.includes('TenantToken_A')), true);

    const summaryA = (await (await fetch(`${srv.baseUrl}/api/summary`, { headers: authA })).json()) as {
      totalAccounts: number;
      totalPosts: number;
    };
    assert.equal(summaryA.totalAccounts, 2);
    assert.equal(summaryA.totalPosts, 2);

    const exportA = (await (await fetch(`${srv.baseUrl}/api/export`, { headers: authA })).json()) as {
      accounts: Array<{ id: number }>;
      items: Array<{ text: string }>;
    };
    assert.equal(exportA.accounts.length, 2);
    assert.equal(exportA.items.some((i) => i.text.includes('TenantToken_B')), false);

    // 1) Delete Bluesky account for User A -> removes its account, items, and FTS rows, keeping Mastodon
    const delAcct = await fetch(`${srv.baseUrl}/api/accounts/${bskyA.id}`, {
      method: 'DELETE',
      headers: authA,
    });
    assert.equal(delAcct.status, 200);

    const searchAfterAcctDel = (await (
      await fetch(`${srv.baseUrl}/api/search?q=TenantToken_A`, { headers: authA })
    ).json()) as { items: Array<{ text: string }> };
    assert.equal(searchAfterAcctDel.items.length, 0);

    const searchSurvivor = (await (
      await fetch(`${srv.baseUrl}/api/search?q=MastodonSurvivorToken`, { headers: authA })
    ).json()) as { items: Array<{ text: string }> };
    assert.equal(searchSurvivor.items.length, 1);

    // Inspect SQLite directly to verify items & FTS rows for bskyA are gone
    const inspectDb1 = new DatabaseSync(tmpDb);
    try {
      assert.equal(
        (inspectDb1.prepare('SELECT COUNT(*) AS c FROM accounts WHERE id=?').get(bskyA.id) as { c: number }).c,
        0
      );
      assert.equal(
        (inspectDb1.prepare('SELECT COUNT(*) AS c FROM items WHERE account_id=?').get(bskyA.id) as { c: number }).c,
        0
      );
      assert.equal(
        (inspectDb1.prepare("SELECT COUNT(*) AS c FROM items_fts WHERE items_fts MATCH '\"TenantToken_A\"'").get() as { c: number }).c,
        0
      );
      assert.equal(
        (inspectDb1.prepare('SELECT COUNT(*) AS c FROM accounts WHERE id=?').get(mastoA.id) as { c: number }).c,
        1
      );
    } finally {
      inspectDb1.close();
    }

    // 2) DELETE /api/me for User A -> removes user, remaining accounts, items, and FTS rows while leaving User B intact
    const meA = (await (await fetch(`${srv.baseUrl}/api/auth/me`, { headers: authA })).json()) as {
      id: number;
    };
    assert.equal((await fetch(`${srv.baseUrl}/api/me`, { method: 'DELETE', headers: authA })).status, 200);
    assert.equal((await fetch(`${srv.baseUrl}/api/auth/me`, { headers: authA })).status, 401);

    const inspectDb2 = new DatabaseSync(tmpDb);
    try {
      assert.equal(
        (inspectDb2.prepare('SELECT COUNT(*) AS c FROM users WHERE id=?').get(meA.id) as { c: number }).c,
        0
      );
      assert.equal(
        (inspectDb2.prepare('SELECT COUNT(*) AS c FROM accounts WHERE user_id=?').get(meA.id) as { c: number }).c,
        0
      );
      assert.equal(
        (inspectDb2.prepare('SELECT COUNT(*) AS c FROM items WHERE user_id=?').get(meA.id) as { c: number }).c,
        0
      );
      assert.equal(
        (inspectDb2.prepare("SELECT COUNT(*) AS c FROM items_fts WHERE items_fts MATCH '\"MastodonSurvivorToken\"'").get() as { c: number }).c,
        0
      );
      // User B untouched
      assert.equal(
        (inspectDb2.prepare("SELECT COUNT(*) AS c FROM items_fts WHERE items_fts MATCH '\"TenantToken_B\"'").get() as { c: number }).c,
        3
      );
    } finally {
      inspectDb2.close();
    }
  } finally {
    await srv.close();
    for (const suffix of ['', '-shm', '-wal']) {
      try {
        fs.unlinkSync(`${tmpDb}${suffix}`);
      } catch {
        // ignore missing temp files
      }
    }
  }
});

test('Serves /.well-known/assetlinks.json, /version.json, and HTTPS-enforced APK MIME type', async () => {
  const tmpDownloadsDir = path.resolve(process.cwd(), 'public', 'downloads');
  const tmpApk = path.join(tmpDownloadsDir, 'test-inboxy.apk');
  fs.mkdirSync(tmpDownloadsDir, { recursive: true });
  fs.writeFileSync(tmpApk, 'PK-mock-apk');

  const srv = await startTestServer({
    nodeEnv: 'production',
    jwtSecret: 'prod-test-jwt-secret-123456',
    encKeyHex: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  });

  try {
    const assetLinks = await fetch(`${srv.baseUrl}/.well-known/assetlinks.json`);
    assert.equal(assetLinks.status, 200);
    assert.match(assetLinks.headers.get('content-type') || '', /application\/json/);
    const assetJson = (await assetLinks.json()) as Array<{
      relation: string[];
      target: { namespace: string; package_name: string };
    }>;
    assert.equal(assetJson[0]?.target.namespace, 'android_app');
    assert.equal(assetJson[0]?.target.package_name, 'app.inboxy.twa');
    assert.ok(assetJson[0]?.relation.includes('delegate_permission/common.handle_all_urls'));

    const verRes = await fetch(`${srv.baseUrl}/version.json`);
    assert.equal(verRes.status, 200);
    assert.equal(verRes.headers.get('cache-control'), 'no-store');
    const verJson = (await verRes.json()) as {
      version: string;
      versionCode: number;
      apkUrl: string;
      changelog: string[];
    };
    assert.equal(typeof verJson.version, 'string');
    assert.equal(typeof verJson.versionCode, 'number');
    assert.ok(Array.isArray(verJson.changelog));

    // Plain HTTP APK request in production -> 403
    const plainApk = await fetch(`${srv.baseUrl}/downloads/test-inboxy.apk`);
    assert.equal(plainApk.status, 403);

    // HTTPS forwarded APK request -> 200 with exact APK content-type & strict CSP
    const httpsApk = await fetch(`${srv.baseUrl}/downloads/test-inboxy.apk`, {
      headers: { 'x-forwarded-proto': 'https' },
    });
    assert.equal(httpsApk.status, 200);
    assert.equal(httpsApk.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.match(httpsApk.headers.get('content-security-policy') || '', /script-src 'self'(?:;|$)/);
  } finally {
    await srv.close();
    try {
      fs.unlinkSync(tmpApk);
    } catch {
      // ignore cleanup error
    }
    try {
      if (fs.readdirSync(tmpDownloadsDir).length === 0) {
        fs.rmdirSync(tmpDownloadsDir);
      }
    } catch {
      // ignore cleanup error
    }
  }
});




