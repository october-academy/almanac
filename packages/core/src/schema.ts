// SPDX-License-Identifier: MIT
/**
 * D1 Ledger schema (SSOT) — the source of truth for click → user → conversion joins.
 *
 * `SCHEMA_SQL` is the canonical DDL; `packages/core/migrations/0001_init.sql` is a
 * byte-identical copy that Wrangler applies to D1 (a unit test asserts they match).
 * Pure module: no third-party imports, safe to bundle into the zero-dep Worker.
 */

/** Attribution surfaces. `unknown` is the safe default before detection. */
export const SURFACES = [
  "web",
  "macos",
  "windows",
  "android",
  "ios",
  "unknown",
] as const;

export type Surface = (typeof SURFACES)[number];

export function isSurface(value: unknown): value is Surface {
  return (
    typeof value === "string" && (SURFACES as readonly string[]).includes(value)
  );
}

/** A click row in the D1 ledger. `click_id` is the UUID join key. */
export interface ClickRow {
  click_id: string;
  short_code: string | null;
  target_url: string | null;
  surface: Surface | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  gclid: string | null;
  fbclid: string | null;
  ttclid: string | null;
  msclkid: string | null;
  referrer: string | null;
  ip_hash: string | null;
  country: string | null;
  browser: string | null;
  os: string | null;
  device_type: string | null;
  created_at: number;
}

/** A managed short link (organic/owned channels only — never an ad destination). */
export interface LinkRow {
  short_code: string;
  target_url: string;
  campaign: string | null;
  channel: string | null;
  owner_id: string | null;
  og_title: string | null;
  og_description: string | null;
  og_image_url: string | null;
  created_at: number;
  archived: number;
}

/** The stitch record: a click_id resolved to a user_id on a given surface. */
export interface IdentityRow {
  click_id: string;
  user_id: string;
  surface: Surface | null;
  identified_at: number;
}

/** A normalized payment/refund joined back to a click. */
export interface ConversionRow {
  id: string;
  click_id: string | null;
  user_id: string | null;
  provider: string | null;
  provider_txn_id: string | null;
  kind: "one_time" | "subscription" | null;
  amount: number | null;
  currency: string | null;
  status: "paid" | "refunded" | null;
  created_at: number;
}

/** Web→native handoff token (carries click_id across the download boundary). */
export interface HandoffTokenRow {
  token: string;
  click_id: string | null;
  user_id: string | null;
  created_at: number;
  expires_at: number | null;
  consumed_at: number | null;
}

/** Consent ledger (GDPR / Korea PIPA) for enriched/ad-tracking events. */
export interface ConsentLogRow {
  id: string;
  subject_id: string | null;
  purpose: string | null;
  granted: number;
  region: string | null;
  created_at: number;
}

/**
 * Canonical D1 schema. Keep byte-identical with migrations/0001_init.sql.
 * SQLite/D1 compatible: single-statement-per-line, IF NOT EXISTS for idempotency.
 */
export const SCHEMA_SQL = `-- Almanac D1 Ledger — source of truth for click → user → conversion joins.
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
`;
