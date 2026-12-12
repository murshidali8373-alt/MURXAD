# INBOXY backend (v0.1)

Real, working API. Real connectors: **Bluesky, Mastodon, Telegram**. Everything else (Instagram, WhatsApp, X, Gmail...) needs platform approvals and is NOT included.

## Run on your computer
```
npm install
cp .env.example .env     # then fill JWT_SECRET and ENC_KEY
npm start                # http://localhost:3000
npm test
```
Generate keys: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

## Test on your phone (deploy)
Render.com: push this folder to GitHub > New Web Service > use render.yaml. Set ENC_KEY (64 hex), PUBLIC_URL (your https URL).
Free plans sleep and may lose the SQLite file. For real use add a persistent disk (mounted at /var/data) or move to Postgres.
Open the URL on your phone > browser menu > "Add to Home screen".

## How to connect each platform (all official)
- **Bluesky**: Settings > Privacy and security > App passwords > create one (tick "Allow access to your direct messages" for DMs). POST /api/accounts/bluesky {identifier, appPassword}. Never use your main password. Revoke the app password anytime.
- **Mastodon**: your instance > Preferences > Development > New application (read scope). POST /api/accounts/mastodon {instance, token}
- **Telegram**: create a bot with @BotFather. POST /api/accounts/telegram {botToken}. Needs PUBLIC_URL https. Bots only see chats where people message the bot.

## Endpoints (Bearer token)
POST /api/auth/register|login · GET /api/accounts · POST /api/accounts/:platform · DELETE /api/accounts/:id · POST /api/sync
GET /api/feed?kind=post|notification&platform=&before= · GET /api/conversations · GET /api/conversations/:accountId/:convId
POST /api/messages/send {accountId, convId, text, confirm:true} · POST /api/ai/draft (draft only) · GET /api/events?token= (SSE)
GET /api/export · DELETE /api/me

## Known limits (be honest with users)
- No Google/phone-OTP login yet (needs Firebase or an SMS provider). Email+password for now.
- Mastodon is read-only here. Bluesky DMs depend on the app-password permission.
- Polling every 60s for Bluesky/Mastodon; Telegram is real-time via webhook.
- SQLite is fine for testing. Use Postgres before real customers.
- Frontend in /public is the demo UI with mock data. Wire it to the API using PROMPT_FRONTEND.md.
