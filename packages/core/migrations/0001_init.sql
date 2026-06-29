-- Almanac D1 Ledger — source of truth for click → user → conversion joins.
-- Generated from packages/core/src/schema.ts (SCHEMA_SQL). A unit test asserts
-- this file stays byte-identical with that constant; edit schema.ts, not this.

CREATE TABLE IF NOT EXISTS clicks (
  click_id TEXT PRIMARY KEY,
  short_code TEXT,
  target_url TEXT,
  surface TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  utm_content TEXT,
  utm_term TEXT,
  gclid TEXT,
  fbclid TEXT,
  ttclid TEXT,
  msclkid TEXT,
  referrer TEXT,
  ip_hash TEXT,
  country TEXT,
  browser TEXT,
  os TEXT,
  device_type TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS links (
  short_code TEXT PRIMARY KEY,
  target_url TEXT NOT NULL,
  campaign TEXT,
  channel TEXT,
  owner_id TEXT,
  og_title TEXT,
  og_description TEXT,
  og_image_url TEXT,
  created_at INTEGER NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS identities (
  click_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  surface TEXT,
  identified_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS conversions (
  id TEXT PRIMARY KEY,
  click_id TEXT,
  user_id TEXT,
  provider TEXT,
  provider_txn_id TEXT,
  kind TEXT,
  amount INTEGER,
  currency TEXT,
  status TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS handoff_tokens (
  token TEXT PRIMARY KEY,
  click_id TEXT,
  user_id TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  consumed_at INTEGER
);

CREATE TABLE IF NOT EXISTS consent_logs (
  id TEXT PRIMARY KEY,
  subject_id TEXT,
  purpose TEXT,
  granted INTEGER NOT NULL DEFAULT 0,
  region TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_clicks_created_at ON clicks (created_at);
CREATE INDEX IF NOT EXISTS idx_conversions_click_id ON conversions (click_id);
CREATE INDEX IF NOT EXISTS idx_conversions_user_id ON conversions (user_id);
CREATE INDEX IF NOT EXISTS idx_identities_click_id ON identities (click_id);
CREATE INDEX IF NOT EXISTS idx_identities_user_id ON identities (user_id);
CREATE INDEX IF NOT EXISTS idx_handoff_tokens_click_id ON handoff_tokens (click_id);
