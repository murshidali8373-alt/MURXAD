# INBOXY — Feature & Connector Status Matrix

Last updated: 12 Dec 2026
Verification key: `✔` Verified against official docs on 12 Dec 2026 · `K` Prior knowledge (re-verify before live connector build).

## Platform Connectors (Capability-Driven + Mock Twins)

| Platform | Own Posts / Comments | Followed Feed | DMs Read + Send | Stories / Status | Webhooks | Status in Sandbox | Verification |
|---|---|---|---|---|---|---|---|
| Instagram (Business/Creator) | A (App Review) | E (Not offered) | A (App Review) | B (Own only) | A | Mock Twin (`mock:instagram`) | ✔ |
| WhatsApp Cloud API | — | — | A (24h window / Templates) | E (No Status API) | A | Mock Twin (`mock:whatsapp`) | K |
| Facebook Pages / Messenger | A (App Review) | E (No personal feed) | A (24h window) | B | A | Mock Twin (`mock:messenger`) | K |
| Gmail | — | — | A (Restricted scopes audit) | — | A (Push) | Mock Twin (`mock:gmail`) | K |
| Telegram (Bot / Biz-link) | A (Admin channels) | B | A (Bots) | E | A | Mock Twin (`mock:telegram`) | K |
| Bluesky | A | A (Home / Custom feeds) | A (Chat API) | E | A (Jetstream) | Mock Twin (`mock:bluesky`) | K |
| Mastodon | A | A (Streaming home) | A (Direct visibility) | E | A (Streaming) | Ready in Registry | K |
| X (Pay-per-use metered) | A (Paid $0.005/read) | A (Paid) | A (Paid $0.010-$0.015) | E | A (Paid) | Mock Twin (`mock:x`) + Cost Meter | ✔ |
| YouTube | A (Data API v3) | B (Subscriptions) | E | E (Shorts embed C) | B | Ready in Registry | K |
| TikTok | B (Own videos/comments) | E (No For You API) | E (Export API only) | E (Embed C) | B | Honest Deep-Link Tier | ✔ |
| Snapchat | E | E | E | B (Public Profile only) | E | Honest Deep-Link Tier | K |
| LinkedIn | B (Pages partner only) | E | E (Partner only) | E | B | Honest Deep-Link Tier | K |

## Core Features

| Area | Feature | Status | Implementation Notes |
|---|---|---|---|
| Architecture | Multi-tenant Isolation | **Ship** | Enforced per-request in store (`assertTenantScope`) + `db/schema.sql` RLS policies |
| Ingestion | Idempotent Webhook Ingest | **Ship** | `POST /api/webhooks/:platform` dedupes on `(platform, externalEventId)` + SSE broadcast |
| Inbox | Three-Pane Unified Inbox | **Ship** | Pin, star, archive, unread, labels, notes, capability-gated composer |
| Activity | Chronological Timeline | **Ship** | Sorted on `(occurredAt UTC, id)`, INBOXY-local read state |
| Reels & Stories | Vertical Viewer | **Limited** | Own-account stories + embeds only; others' stories explicitly marked unavailable with deep link |
| AI Layer | Multilingual Drafts & Summaries | **Ship** | Server-side Gemini (`gemini-4-hydrogen`); strict human-approval gate before send |
| Audit & Security | Append-only Audit Logs | **Ship** | Every approved send records `actorId`, `draftHash`, `approvedBy`, and timestamp |
| Pricing | Unit Economics & Plans | **Ship** | Interactive comparison of ₹10/20/50 vs sustainable Free/Starter/Business/Agency tiers |
