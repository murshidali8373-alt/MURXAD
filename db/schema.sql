-- NOTE: This file is a FUTURE PostgreSQL blueprint only and is NOT used by the running application.
-- The active server (server.ts) uses Node's built-in SQLite (node:sqlite) with tables in .data/inboxy.db.
--
-- INBOXY Phase 1 PostgreSQL 16 Schema with Row-Level Security (RLS)
-- Conventions: UUID v7 PKs, UTC timestamptz, org_id on all tenant tables, keyset pagination indexes.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- Tenant context helper
-- Each request sets: SELECT set_config('app.org_id', '<uuid>', true);

CREATE TABLE users (
  id UUID PRIMARY KEY,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  mfa_secret_enc BYTEA,
  locale TEXT NOT NULL DEFAULT 'en-IN',
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'deleted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX users_email_lower_uq ON users (lower(email)) WHERE deleted_at IS NULL;

CREATE TABLE organizations (
  id UUID PRIMARY KEY,
  name TEXT NOT NULL,
  plan_id TEXT NOT NULL DEFAULT 'free',
  region TEXT NOT NULL DEFAULT 'ap-south-1',
  data_retention_days INTEGER NOT NULL DEFAULT 30,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE organization_members (
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'agent', 'viewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE social_platforms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  capabilities JSONB NOT NULL,
  docs_url TEXT NOT NULL,
  verified_on DATE,
  approval_notes TEXT
);

CREATE TABLE connected_accounts (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES social_platforms(id),
  external_account_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  status TEXT NOT NULL CHECK (status IN ('not_connected', 'connecting', 'connected', 'needs_reauth', 'limited', 'error')),
  scopes TEXT[] NOT NULL DEFAULT '{}',
  last_sync_at TIMESTAMPTZ,
  is_mock BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX connected_accounts_ext_uq ON connected_accounts (org_id, platform_id, external_account_id) WHERE deleted_at IS NULL;
CREATE INDEX connected_accounts_org_status_idx ON connected_accounts (org_id, status);

CREATE TABLE oauth_tokens (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  connected_account_id UUID NOT NULL REFERENCES connected_accounts(id) ON DELETE CASCADE,
  access_token_enc BYTEA NOT NULL,
  refresh_token_enc BYTEA,
  expires_at TIMESTAMPTZ,
  key_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX oauth_tokens_acct_uq ON oauth_tokens (connected_account_id);
CREATE INDEX oauth_tokens_expires_idx ON oauth_tokens (expires_at);

CREATE TABLE webhook_events (
  id UUID NOT NULL,
  org_id UUID REFERENCES organizations(id),
  platform_id TEXT NOT NULL REFERENCES social_platforms(id),
  external_event_id TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload_enc BYTEA NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'processed', 'duplicate', 'failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (id, received_at)
) PARTITION BY RANGE (received_at);
CREATE UNIQUE INDEX webhook_events_idempotency_uq ON webhook_events (platform_id, external_event_id, received_at);
CREATE INDEX webhook_events_status_idx ON webhook_events (status, received_at);

CREATE TABLE customer_profiles (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  lead_status TEXT NOT NULL DEFAULT 'new' CHECK (lead_status IN ('new', 'qualified', 'pending', 'won', 'closed')),
  category TEXT,
  important BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);

CREATE TABLE customer_identities (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customer_profiles(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES social_platforms(id),
  external_user_id TEXT NOT NULL,
  handle TEXT,
  confirmed_by_user_id UUID REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX customer_identities_ext_uq ON customer_identities (org_id, platform_id, external_user_id);

CREATE TABLE conversations (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  connected_account_id UUID NOT NULL REFERENCES connected_accounts(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customer_profiles(id),
  external_thread_id TEXT NOT NULL,
  last_message_at TIMESTAMPTZ NOT NULL,
  unread_count INTEGER NOT NULL DEFAULT 0,
  pinned BOOLEAN NOT NULL DEFAULT FALSE,
  starred BOOLEAN NOT NULL DEFAULT FALSE,
  archived BOOLEAN NOT NULL DEFAULT FALSE,
  labels TEXT[] NOT NULL DEFAULT '{}',
  is_mock BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX conversations_ext_uq ON conversations (connected_account_id, external_thread_id);
CREATE INDEX conversations_org_last_idx ON conversations (org_id, last_message_at DESC);

CREATE TABLE messages (
  id UUID NOT NULL,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  external_message_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound', 'outbound')),
  body_enc BYTEA NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  edited_at TIMESTAMPTZ,
  deleted_at TIMESTAMPTZ,
  PRIMARY KEY (id, occurred_at)
) PARTITION BY RANGE (occurred_at);
CREATE UNIQUE INDEX messages_ext_uq ON messages (conversation_id, external_message_id, occurred_at);
CREATE INDEX messages_convo_time_idx ON messages (conversation_id, occurred_at DESC);

CREATE TABLE posts (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  connected_account_id UUID NOT NULL REFERENCES connected_accounts(id) ON DELETE CASCADE,
  external_post_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('post', 'reel', 'video', 'thread', 'followed_post')),
  text TEXT NOT NULL,
  permalink TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1,
  metrics JSONB NOT NULL DEFAULT '{}',
  is_mock BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE UNIQUE INDEX posts_ext_uq ON posts (connected_account_id, external_post_id);
CREATE INDEX posts_org_time_idx ON posts (org_id, occurred_at DESC);

CREATE TABLE comments (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  post_id UUID NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  external_comment_id TEXT NOT NULL,
  author_ref TEXT NOT NULL,
  text TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  needs_attention BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE UNIQUE INDEX comments_ext_uq ON comments (post_id, external_comment_id);

CREATE TABLE notifications (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  connected_account_id UUID NOT NULL REFERENCES connected_accounts(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  actor_ref TEXT NOT NULL,
  target_ref TEXT,
  occurred_at TIMESTAMPTZ NOT NULL,
  read_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX notifications_ext_uq ON notifications (connected_account_id, external_event_id);

CREATE TABLE stories (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  connected_account_id UUID NOT NULL REFERENCES connected_accounts(id) ON DELETE CASCADE,
  external_story_id TEXT NOT NULL,
  media_id UUID,
  posted_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE UNIQUE INDEX stories_ext_uq ON stories (connected_account_id, external_story_id);

CREATE TABLE media (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  mime TEXT NOT NULL,
  bytes BIGINT NOT NULL,
  source_policy TEXT NOT NULL CHECK (source_policy IN ('user_owned', 'oembed_only')),
  checksum TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE activity_events (
  id UUID NOT NULL,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  connected_account_id UUID NOT NULL REFERENCES connected_accounts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  ref_table TEXT NOT NULL,
  ref_id UUID NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at TIMESTAMPTZ,
  PRIMARY KEY (id, occurred_at)
) PARTITION BY RANGE (occurred_at);
CREATE INDEX activity_events_timeline_idx ON activity_events (org_id, occurred_at DESC, id DESC);

CREATE TABLE customer_notes (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customer_profiles(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  remind_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_preferences (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  theme TEXT NOT NULL DEFAULT 'light' CHECK (theme IN ('light', 'dark', 'system')),
  notification_prefs JSONB NOT NULL DEFAULT '{}',
  language TEXT NOT NULL DEFAULT 'en'
);

CREATE TABLE subscriptions (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  plan_id TEXT NOT NULL,
  razorpay_subscription_id TEXT NOT NULL,
  status TEXT NOT NULL,
  current_period_end TIMESTAMPTZ NOT NULL,
  cancel_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX subscriptions_rp_uq ON subscriptions (razorpay_subscription_id);

CREATE TABLE payments (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  subscription_id UUID NOT NULL REFERENCES subscriptions(id),
  razorpay_payment_id TEXT NOT NULL,
  amount_paise INTEGER NOT NULL,
  gst_paise INTEGER NOT NULL,
  status TEXT NOT NULL,
  invoice_no TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payments_rp_uq ON payments (razorpay_payment_id);

CREATE TABLE usage_records (
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  metric TEXT NOT NULL CHECK (metric IN ('api_calls_x', 'ai_tokens', 'storage_bytes', 'sms')),
  period TEXT NOT NULL,
  quantity BIGINT NOT NULL DEFAULT 0,
  cost_paise BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (org_id, metric, period)
);

CREATE TABLE ad_campaigns (
  id UUID PRIMARY KEY,
  sponsor TEXT NOT NULL,
  creative JSONB NOT NULL,
  targeting JSONB NOT NULL,
  frequency_cap INTEGER NOT NULL DEFAULT 3,
  label_text TEXT NOT NULL DEFAULT 'Sponsored'
);

CREATE TABLE ad_impressions (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  campaign_id UUID NOT NULL REFERENCES ad_campaigns(id),
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE audit_logs (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_id UUID NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}',
  ip INET,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Enforce append-only on audit_logs
CREATE RULE audit_logs_no_update AS ON UPDATE TO audit_logs DO INSTEAD NOTHING;
CREATE RULE audit_logs_no_delete AS ON DELETE TO audit_logs DO INSTEAD NOTHING;

CREATE TABLE ai_drafts (
  id UUID PRIMARY KEY,
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  conversation_id UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  draft_enc BYTEA NOT NULL,
  draft_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'approved', 'sent', 'discarded')),
  approved_by UUID REFERENCES users(id),
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable Row-Level Security across all tenant tables
ALTER TABLE connected_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE oauth_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE stories ENABLE ROW LEVEL SECURITY;
ALTER TABLE media ENABLE ROW LEVEL SECURITY;
ALTER TABLE activity_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE usage_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE ai_drafts ENABLE ROW LEVEL SECURITY;

-- Enforce tenant isolation policy on every tenant table
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'connected_accounts', 'oauth_tokens', 'customer_profiles', 'customer_identities',
    'conversations', 'messages', 'posts', 'comments', 'notifications', 'stories',
    'media', 'activity_events', 'customer_notes', 'subscriptions', 'payments',
    'usage_records', 'audit_logs', 'ai_drafts'
  ]
  LOOP
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (org_id = current_setting(''app.org_id'', true)::uuid) WITH CHECK (org_id = current_setting(''app.org_id'', true)::uuid);',
      t
    );
  END LOOP;
END $$;
