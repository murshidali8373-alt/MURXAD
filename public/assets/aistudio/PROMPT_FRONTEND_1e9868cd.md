# Prompt: wire the INBOXY frontend to the real backend

Paste this into AI Studio / Cursor / Claude Code together with public/index.html (the demo UI) and the README.

```
You are a senior React/TypeScript engineer. I have a finished mobile-first UI (public/index.html, mock data) and a working REST backend (README.md). Replace ALL mock data with real API calls. Keep the visual design exactly as is.

API base: same origin by default; read VITE_API_URL if set. Auth: JWT in memory + localStorage key "inboxy_token", sent as "Authorization: Bearer". On any 401, clear it and show login.

1. LOGIN SCREEN
- Email + password, with "Create account" toggle. POST /api/auth/register | /api/auth/login. Show server error text.
- Remove the fake Google/OTP buttons, or show them disabled with the label "Coming soon".

2. CONNECT SCREEN (after login if GET /api/accounts is empty, and from Me > Add account)
- Only three live tiles: Bluesky, Mastodon, Telegram. Other platforms appear greyed with "Needs platform approval".
- Bluesky form: handle + app password, with a 2-line help text and link "How to create an app password". POST /api/accounts/bluesky {identifier, appPassword}.
- Mastodon form: instance + access token. POST /api/accounts/mastodon {instance, token}.
- Telegram form: bot token. POST /api/accounts/telegram {botToken}.
- Show spinner, then success toast, or the exact error message returned.
- Never store or log the entered secrets on the client after submit.

3. HOME FEED: GET /api/feed?kind=post&platform=&before=. Infinite scroll with the "next" cursor. Chips come from GET /api/accounts. Keep platform badge top-left on every avatar. 3-dot sheet shows platform, account, exact local time (items.ts is UTC ms), original url, Copy link, Open original.
4. ACTIVITY: GET /api/feed?kind=notification. "Mark all read" calls POST /api/notifications/read. Unread = read===0.
5. MESSAGES: GET /api/conversations (row: account_id, conv_id, author, last_text, last_ts, unread, can_reply). Thread: GET /api/conversations/:accountId/:convId. If can_reply is false hide the reply box and show "Open in <platform>".
6. SEND: only when the user taps Send, POST /api/messages/send {accountId, convId, text, confirm:true}. Optimistic bubble, rollback with error toast on failure.
7. AI DRAFT: sparkle button calls POST /api/ai/draft {accountId, convId}. Put the draft in a preview card with "Use draft" (fills the input, user must still tap Send) and "Dismiss". If it returns 501, hide the button.
8. REALTIME: open EventSource(`/api/events?token=...`). On "item" event, refresh the affected list and bump unread badges. Reconnect with backoff.
9. ME: list accounts with status (ok, error, needs_reauth + last_error). "Fix" for needs_reauth reopens the connect form. Disconnect = DELETE /api/accounts/:id with confirm dialog built into the page (no window.confirm). Export = GET /api/export download. Delete account = DELETE /api/me with typed confirmation.
10. STATES: skeleton loaders, empty states with a next action, error banners with Retry, offline banner.
11. Remove the "DEMO DATA" badge only where data is real. Keep honest limit cards for platforms that cannot be connected.
12. PWA: manifest, icons, theme-color, service worker that caches only the app shell (never API responses).
13. Do not add any API keys to frontend code.

Deliver: full source, and a list of every endpoint used, what is real, and what is still not connected.
```
