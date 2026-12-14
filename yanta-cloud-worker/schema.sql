CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  email_verified INTEGER NOT NULL DEFAULT 0,
  plan TEXT NOT NULL DEFAULT 'free',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  disabled_at INTEGER,
  deletion_scheduled_at INTEGER
);

CREATE TABLE IF NOT EXISTS login_challenges (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  magic_token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  used_at INTEGER,
  ip_hash TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_login_challenges_email
ON login_challenges(email);

CREATE INDEX IF NOT EXISTS idx_login_challenges_magic
ON login_challenges(magic_token_hash);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT,
  ip_hash TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_sessions_token_hash
ON sessions(token_hash);

CREATE TABLE IF NOT EXISTS vaults (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  name TEXT,
  created_at INTEGER NOT NULL,
  last_sync_at INTEGER,
  archived_at INTEGER,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_vaults_user
ON vaults(user_id);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  vault_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  name TEXT,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  revoked_at INTEGER,
  -- Written by ensureDevice(); a fresh database without these columns makes
  -- every storage write fail, so they have to be part of the base schema.
  user_agent TEXT,
  platform TEXT,
  browser TEXT,
  os TEXT,
  device_type TEXT,
  revoked_by_device_id TEXT,
  -- The session this device signs in with; removing the device ends it.
  session_id TEXT,
  UNIQUE(vault_id, device_id),
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(vault_id) REFERENCES vaults(id)
);

CREATE TABLE IF NOT EXISTS objects (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  vault_id TEXT NOT NULL,
  path TEXT NOT NULL,
  size INTEGER NOT NULL,
  etag TEXT,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(vault_id, path)
);

-- (vault_id, path) is covered by the UNIQUE constraint's index. A second
-- index on the same columns cost one extra D1 row write per object write;
-- dropped from production on 2026-10-08.
DROP INDEX IF EXISTS idx_objects_vault_path;

-- Per-vault (and per-space) index revision: bumped after every object
-- change so an unchanged index costs one row read (see handleStorageIndex).
CREATE TABLE IF NOT EXISTS vault_revs (
  vault_id TEXT PRIMARY KEY,
  rev INTEGER NOT NULL
);

-- Small operational state: the live model index, the cron heartbeat.
CREATE TABLE IF NOT EXISTS app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS usage_current (
  user_id TEXT PRIMARY KEY,
  storage_bytes INTEGER NOT NULL DEFAULT 0,
  object_count INTEGER NOT NULL DEFAULT 0,

  month_key TEXT NOT NULL,
  upload_bytes_month INTEGER NOT NULL DEFAULT 0,
  download_bytes_month INTEGER NOT NULL DEFAULT 0,

  day_key TEXT NOT NULL,
  upload_bytes_day INTEGER NOT NULL DEFAULT 0,
  writes_today INTEGER NOT NULL DEFAULT 0,

  ai_month_key TEXT NOT NULL,
  ai_spend_micros_month INTEGER NOT NULL DEFAULT 0,

  ai_day_key TEXT NOT NULL,
  ai_requests_day INTEGER NOT NULL DEFAULT 0,
  ai_spend_micros_day INTEGER NOT NULL DEFAULT 0,

  ai_credits_micros INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rate_limits_window
ON rate_limits(window_start);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  kind TEXT NOT NULL,
  ip_hash TEXT,
  meta_json TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_usage_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  total_tokens INTEGER,
  cost_micros INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- ============================================================
-- Public Shares
-- Zero-knowledge latest-only public note shares.
-- Server stores encrypted payload and grants to encrypted asset blobs.
-- ============================================================

CREATE TABLE IF NOT EXISTS public_shares (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  vault_id TEXT,
  source_type TEXT NOT NULL DEFAULT 'note',
  source_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at INTEGER,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_published_at INTEGER,
  payload_object_key TEXT,
  payload_etag TEXT,
  payload_size_bytes INTEGER,
  FOREIGN KEY(owner_user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_public_shares_owner
ON public_shares(owner_user_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_public_shares_source
ON public_shares(owner_user_id, vault_id, source_type, source_id);

CREATE TABLE IF NOT EXISTS public_share_assets (
  share_id TEXT NOT NULL,
  asset_object_id TEXT NOT NULL,
  object_path TEXT NOT NULL,
  size_bytes INTEGER,
  mime TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (share_id, asset_object_id),
  FOREIGN KEY(share_id) REFERENCES public_shares(id)
);

CREATE INDEX IF NOT EXISTS idx_public_share_assets_share
ON public_share_assets(share_id);

CREATE TABLE IF NOT EXISTS public_shares (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  vault_id TEXT,
  source_type TEXT NOT NULL DEFAULT 'note',
  source_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at INTEGER,
  revoked_at INTEGER,
  payload_object_key TEXT,
  payload_etag TEXT,
  payload_size_bytes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_published_at INTEGER,
  FOREIGN KEY(owner_user_id) REFERENCES users(id),
  FOREIGN KEY(vault_id) REFERENCES vaults(id)
);

CREATE INDEX IF NOT EXISTS idx_public_shares_owner
ON public_shares(owner_user_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_public_shares_source
ON public_shares(owner_user_id, source_type, source_id);

CREATE TABLE IF NOT EXISTS public_share_assets (
  share_id TEXT NOT NULL,
  asset_object_id TEXT NOT NULL,
  object_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL DEFAULT 0,
  mime TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (share_id, asset_object_id),
  FOREIGN KEY(share_id) REFERENCES public_shares(id)
);

CREATE INDEX IF NOT EXISTS idx_public_share_assets_share
ON public_share_assets(share_id);

-- ============================================================
-- Presentation Sessions
-- Ephemeral zero-knowledge meeting-room presentation sessions.
-- Display payload is encrypted client-side.
-- Edits are scoped to the session until owner applies them.
-- ============================================================

CREATE TABLE IF NOT EXISTS presentation_sessions (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  vault_id TEXT,
  source_type TEXT NOT NULL DEFAULT 'drawing',
  source_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  payload_object_key TEXT,
  payload_etag TEXT,
  payload_size_bytes INTEGER NOT NULL DEFAULT 0,
  signaling_topic TEXT NOT NULL,
  signaling_token TEXT NOT NULL,
  FOREIGN KEY(owner_user_id) REFERENCES users(id),
  FOREIGN KEY(vault_id) REFERENCES vaults(id)
);

CREATE INDEX IF NOT EXISTS idx_presentation_sessions_owner
ON presentation_sessions(owner_user_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_presentation_sessions_source
ON presentation_sessions(owner_user_id, source_type, source_id);

-- ============================================================
-- Billing / Paddle
-- ============================================================

CREATE TABLE IF NOT EXISTS billing_customers (
  user_id TEXT PRIMARY KEY,
  paddle_customer_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_billing_customers_paddle_customer
ON billing_customers(paddle_customer_id);

CREATE TABLE IF NOT EXISTS billing_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  paddle_subscription_id TEXT NOT NULL UNIQUE,
  paddle_customer_id TEXT,
  status TEXT NOT NULL,
  plan TEXT NOT NULL,
  price_id TEXT,
  current_period_starts_at INTEGER,
  current_period_ends_at INTEGER,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  raw_json TEXT,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_billing_subscriptions_user
ON billing_subscriptions(user_id, updated_at);

CREATE INDEX IF NOT EXISTS idx_billing_subscriptions_customer
ON billing_subscriptions(paddle_customer_id);

CREATE INDEX IF NOT EXISTS idx_billing_subscriptions_status
ON billing_subscriptions(status);

CREATE TABLE IF NOT EXISTS billing_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  paddle_transaction_id TEXT NOT NULL UNIQUE,
  paddle_subscription_id TEXT,
  paddle_customer_id TEXT,
  status TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  currency TEXT,
  created_at INTEGER NOT NULL,
  raw_json TEXT,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_billing_transactions_user
ON billing_transactions(user_id, created_at);

CREATE INDEX IF NOT EXISTS idx_billing_transactions_subscription
ON billing_transactions(paddle_subscription_id);

CREATE INDEX IF NOT EXISTS idx_billing_transactions_customer
ON billing_transactions(paddle_customer_id);

CREATE TABLE IF NOT EXISTS billing_events (
  id TEXT PRIMARY KEY,
  paddle_event_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  processed_at INTEGER NOT NULL,
  raw_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_billing_events_type
ON billing_events(event_type, processed_at);

-- ============================================================
-- Shared Spaces
-- Zero-knowledge live-sharing containers for a note or folder.
-- The server stores only encrypted Yjs snapshots/updates (in the
-- existing objects table + R2, keyed by vault_id = space id) and
-- enforces read/write access without ever seeing key material.
-- ============================================================

CREATE TABLE IF NOT EXISTS spaces (
  id TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  vault_id TEXT,
  source_type TEXT NOT NULL DEFAULT 'note',
  source_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  read_token_hash TEXT,
  write_token_hash TEXT,
  webrtc_epoch INTEGER NOT NULL DEFAULT 1,
  signaling_topic TEXT NOT NULL,
  storage_bytes INTEGER NOT NULL DEFAULT 0,
  object_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revoked_at INTEGER,
  superseded_by TEXT,
  FOREIGN KEY(owner_user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_spaces_owner
ON spaces(owner_user_id, updated_at);

CREATE TABLE IF NOT EXISTS space_members (
  space_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  matrix_user_id TEXT,
  role TEXT NOT NULL DEFAULT 'read',
  invited_by TEXT,
  created_at INTEGER NOT NULL,
  key_delivered_at INTEGER,
  revoked_at INTEGER,
  PRIMARY KEY (space_id, user_id),
  FOREIGN KEY(space_id) REFERENCES spaces(id)
);

CREATE INDEX IF NOT EXISTS idx_space_members_user
ON space_members(user_id, created_at);

-- Approximate, privacy-preserving link statistics per space: one row,
-- counters only — no IPs, no user agents, nothing per-visitor. Lets the
-- owner see "~N link opens" and get told when their link was throttled.
CREATE TABLE IF NOT EXISTS space_link_stats (
  space_id TEXT PRIMARY KEY,
  link_opens INTEGER NOT NULL DEFAULT 0,
  last_open_at INTEGER,
  throttled_at INTEGER,
  quota_hit_at INTEGER,
  FOREIGN KEY(space_id) REFERENCES spaces(id)
);

-- ============================================================
-- Chat / Matrix Provisioning
-- One YANTA Cloud user can claim exactly one Matrix account.
-- Localparts stay reserved after deprovisioning for future e-mail aliases.
-- ============================================================

CREATE TABLE IF NOT EXISTS chat_accounts (
  user_id TEXT PRIMARY KEY,              -- YANTA user
  matrix_localpart TEXT NOT NULL UNIQUE, -- 'rick'
  matrix_user_id TEXT NOT NULL UNIQUE,   -- '@rick:yanta.me'
  created_at INTEGER NOT NULL,
  disabled_at INTEGER,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS chat_reserved_names (
  localpart TEXT PRIMARY KEY,
  reason TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_accounts_localpart
ON chat_accounts(matrix_localpart);

CREATE INDEX IF NOT EXISTS idx_chat_accounts_matrix_user_id
ON chat_accounts(matrix_user_id);

INSERT OR IGNORE INTO chat_reserved_names (localpart, reason, created_at)
VALUES
  ('help', 'reserved', unixepoch() * 1000),
  ('contact', 'reserved', unixepoch() * 1000),
  ('hello', 'reserved', unixepoch() * 1000),
  ('team', 'reserved', unixepoch() * 1000),
  ('office', 'reserved', unixepoch() * 1000);
-- ============================================================
-- Web Push (desktop background notifications)
-- ============================================================

-- One Web Push subscription per user + device (browser/PWA).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  pushkey TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER,
  fail_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE(user_id, device_id),
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_pushkey
ON push_subscriptions(pushkey);

-- Client-scheduled calendar reminder pushes. enc_payload is opaque to the
-- Worker (client-side AES-GCM), so event titles never reach the server.
CREATE TABLE IF NOT EXISTS scheduled_pushes (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  fire_at INTEGER NOT NULL,
  enc_payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  sent_at INTEGER,
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_scheduled_pushes_due
ON scheduled_pushes(sent_at, fire_at);

CREATE INDEX IF NOT EXISTS idx_scheduled_pushes_expires
ON scheduled_pushes(expires_at);

CREATE INDEX IF NOT EXISTS idx_scheduled_pushes_device
ON scheduled_pushes(user_id, device_id);

-- Cancellation declarations submitted through the public § 312k BGB
-- cancellation page. Recorded verbatim: the declaration and its time of
-- receipt have to stay reproducible even if the Paddle side later changes.
-- user_id stays NULL when the address matches no account.
CREATE TABLE IF NOT EXISTS cancellation_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  email TEXT NOT NULL,
  name TEXT,
  contract_ref TEXT,
  kind TEXT NOT NULL,
  reason TEXT,
  requested_effective TEXT NOT NULL,
  paddle_subscription_id TEXT,
  effective_at INTEGER,
  status TEXT NOT NULL,
  error TEXT,
  ip_hash TEXT,
  created_at INTEGER NOT NULL,
  lang TEXT,
  resolved_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_cancellation_requests_email
ON cancellation_requests(email, created_at);

-- Remote wipe: a removed device asks with its secret whether to delete its local copy.
CREATE TABLE IF NOT EXISTS device_wipe_secrets (
  user_id TEXT NOT NULL,
  vault_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  secret_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  wipe_requested_at INTEGER,
  wiped_at INTEGER,
  PRIMARY KEY (vault_id, device_id)
);

-- § 356a BGB withdrawals. Processed by a person (refund through Paddle).
CREATE TABLE IF NOT EXISTS withdrawal_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  contract_ref TEXT,
  paddle_subscription_id TEXT,
  contract_started_at INTEGER,
  status TEXT NOT NULL,
  lang TEXT,
  ip_hash TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER
);

-- DSA Art. 16 notices about public shares. Kept for the statement-of-reasons
-- duty (Art. 17) and so repeat notices about one share are traceable.
CREATE TABLE IF NOT EXISTS content_notices (
  id TEXT PRIMARY KEY,
  share_id TEXT,
  share_url TEXT NOT NULL,
  category TEXT NOT NULL,
  explanation TEXT NOT NULL,
  reporter_email TEXT,
  reporter_name TEXT,
  good_faith INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  ip_hash TEXT,
  created_at INTEGER NOT NULL,
  resolved_at INTEGER,
  resolution TEXT
);

CREATE INDEX IF NOT EXISTS idx_content_notices_share
ON content_notices(share_id, created_at);

CREATE INDEX IF NOT EXISTS idx_content_notices_status
ON content_notices(status, created_at);

-- ============================================================
-- Aggregate funnel counters.
--
-- The ONLY thing YANTA collects that is not already a by-product of running
-- the service. Deliberately not an event log: there is no row per visit, no
-- identifier, no session, no IP, no user agent, no timestamp finer than a UTC
-- day. A row is a tally, so nothing here can be traced to a person and there
-- is nothing to expire.
--
-- `source` is the referring HOSTNAME only (never a path or query), so launch
-- channels can be compared without learning anything about the visitor.
-- ============================================================
CREATE TABLE IF NOT EXISTS metric_counters (
  day TEXT NOT NULL,                 -- YYYY-MM-DD, UTC
  name TEXT NOT NULL,                -- allowlisted event name
  variant TEXT NOT NULL DEFAULT '',  -- 'a' | 'b' | ''
  source TEXT NOT NULL DEFAULT '',   -- referrer hostname | 'direct' | 'other'
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, name, variant, source)
);

CREATE INDEX IF NOT EXISTS idx_metric_counters_day
ON metric_counters(day, name);

-- Two-factor sign-in (TOTP). The secret is AES-GCM sealed with a key
-- derived from SESSION_SECRET; backup codes are HMACs, each used once.
CREATE TABLE IF NOT EXISTS user_mfa (
  user_id TEXT PRIMARY KEY,
  secret_enc TEXT NOT NULL,
  enabled_at INTEGER,
  created_at INTEGER NOT NULL,
  last_step INTEGER NOT NULL DEFAULT 0,
  backup_hashes TEXT NOT NULL DEFAULT '[]'
);

-- A sign-in whose email code was right and that waits for the second factor.
CREATE TABLE IF NOT EXISTS mfa_pending_logins (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);

-- "Report this AI response" (Play policy for generative AI): what the user
-- chose to send, for review.
CREATE TABLE IF NOT EXISTS ai_reports (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  model TEXT,
  reason TEXT NOT NULL,
  comment TEXT,
  excerpt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'received',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS calendar_invites (
  id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payload TEXT NOT NULL, personal INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS calendar_guest_answers (
  invite TEXT NOT NULL REFERENCES calendar_invites(id) ON DELETE CASCADE,
  actor TEXT NOT NULL, payload TEXT NOT NULL, updated INTEGER NOT NULL,
  PRIMARY KEY(invite,actor)
);
CREATE TABLE IF NOT EXISTS calendar_responses (
  scope TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
  channel TEXT NOT NULL, actor TEXT NOT NULL, payload TEXT NOT NULL, updated INTEGER NOT NULL,
  PRIMARY KEY(scope,channel,actor)
);
CREATE INDEX IF NOT EXISTS calendar_response_changes ON calendar_responses(scope,updated);

CREATE TABLE IF NOT EXISTS calendar_devices (
  account TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pub TEXT NOT NULL,
  seen INTEGER NOT NULL,
  PRIMARY KEY(account,pub)
);
CREATE TABLE IF NOT EXISTS calendar_mail (
  channel TEXT PRIMARY KEY,
  sender TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipient TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  payload TEXT NOT NULL,
  revision INTEGER NOT NULL,
  answer TEXT,
  answered INTEGER,
  archived INTEGER DEFAULT 0,
  sender_archived INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS calendar_mail_recipient ON calendar_mail(recipient,revision);
CREATE INDEX IF NOT EXISTS calendar_mail_sender ON calendar_mail(sender,answered);
