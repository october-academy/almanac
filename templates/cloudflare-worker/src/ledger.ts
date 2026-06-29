// SPDX-License-Identifier: MIT
/**
 * D1 Ledger writes. The click row is the anchor every later join hangs off of, so
 * it is inserted on every human redirect. `INSERT OR IGNORE` makes the UNIQUE
 * click_id idempotent; `db.batch()` is used even for a single row so future
 * batching (high-traffic buffering) is a drop-in change, per SPEC §7.
 */
import type {
  ClickRow,
  ConsentLogRow,
  ConversionRow,
  IdentityRow,
  Surface,
} from "./almanac-core/runtime";

export interface ClickRowInput {
  clickId: string;
  shortCode: string | null;
  targetUrl: string | null;
  surface?: Surface;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  utmContent?: string | null;
  utmTerm?: string | null;
  gclid?: string | null;
  fbclid?: string | null;
  ttclid?: string | null;
  msclkid?: string | null;
  referrer?: string | null;
  ipHash?: string | null;
  country?: string | null;
  browser?: string | null;
  os?: string | null;
  deviceType?: string | null;
  createdAt?: number;
}

/** Build a fully-populated ClickRow (nulls for absent fields) from edge inputs. */
export function toClickRow(input: ClickRowInput): ClickRow {
  return {
    click_id: input.clickId,
    short_code: input.shortCode ?? null,
    target_url: input.targetUrl ?? null,
    surface: input.surface ?? "web",
    utm_source: input.utmSource ?? null,
    utm_medium: input.utmMedium ?? null,
    utm_campaign: input.utmCampaign ?? null,
    utm_content: input.utmContent ?? null,
    utm_term: input.utmTerm ?? null,
    gclid: input.gclid ?? null,
    fbclid: input.fbclid ?? null,
    ttclid: input.ttclid ?? null,
    msclkid: input.msclkid ?? null,
    referrer: input.referrer ?? null,
    ip_hash: input.ipHash ?? null,
    country: input.country ?? null,
    browser: input.browser ?? null,
    os: input.os ?? null,
    device_type: input.deviceType ?? null,
    created_at: input.createdAt ?? Date.now(),
  };
}

const INSERT_CLICK_SQL = `INSERT OR IGNORE INTO clicks (
  click_id, short_code, target_url, surface,
  utm_source, utm_medium, utm_campaign, utm_content, utm_term,
  gclid, fbclid, ttclid, msclkid,
  referrer, ip_hash, country, browser, os, device_type, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Insert one click row into D1 (idempotent on click_id, batched). */
export async function insertClick(
  db: D1Database,
  row: ClickRow,
): Promise<void> {
  const stmt = db
    .prepare(INSERT_CLICK_SQL)
    .bind(
      row.click_id,
      row.short_code,
      row.target_url,
      row.surface,
      row.utm_source,
      row.utm_medium,
      row.utm_campaign,
      row.utm_content,
      row.utm_term,
      row.gclid,
      row.fbclid,
      row.ttclid,
      row.msclkid,
      row.referrer,
      row.ip_hash,
      row.country,
      row.browser,
      row.os,
      row.device_type,
      row.created_at,
    );
  await db.batch([stmt]);
}

// --- Conversions + identity stitching (v0.2 payment connectors) -------------

/** Deterministic conversion id so webhook retries are idempotent (INSERT OR IGNORE).
 * Includes `status` so a paid order and its later refund are distinct ledger rows. */
export function conversionId(
  provider: string,
  providerTxnId: string,
  status: string,
): string {
  return `${provider}:${providerTxnId}:${status}`;
}

const INSERT_CONVERSION_SQL = `INSERT OR IGNORE INTO conversions (
  id, click_id, user_id, provider, provider_txn_id, kind, amount, currency, status, created_at
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

/** Insert one conversion row (idempotent on the deterministic id). */
export async function insertConversion(
  db: D1Database,
  row: ConversionRow,
): Promise<void> {
  const stmt = db
    .prepare(INSERT_CONVERSION_SQL)
    .bind(
      row.id,
      row.click_id,
      row.user_id,
      row.provider,
      row.provider_txn_id,
      row.kind,
      row.amount,
      row.currency,
      row.status,
      row.created_at,
    );
  await db.batch([stmt]);
}

const INSERT_IDENTITY_SQL = `INSERT INTO identities (
  click_id, user_id, surface, identified_at
)
SELECT ?, ?, ?, ?
WHERE NOT EXISTS (
  SELECT 1 FROM identities WHERE click_id = ? AND user_id = ?
)`;

/** Record a click_id → user_id stitch, skipping an existing identical pair. */
export async function insertIdentity(
  db: D1Database,
  row: IdentityRow,
): Promise<void> {
  const stmt = db
    .prepare(INSERT_IDENTITY_SQL)
    .bind(
      row.click_id,
      row.user_id,
      row.surface,
      row.identified_at,
      row.click_id,
      row.user_id,
    );
  await db.batch([stmt]);
}

/** True when a click row exists for this click_id (confirms a real join key). */
export async function clickExists(
  db: D1Database,
  clickId: string,
): Promise<boolean> {
  const row = await db
    .prepare("SELECT 1 AS hit FROM clicks WHERE click_id = ? LIMIT 1")
    .bind(clickId)
    .first<{ hit: number }>();
  return row !== null;
}

/** Most recent user_id stitched to a click_id, or null. */
export async function userIdForClick(
  db: D1Database,
  clickId: string,
): Promise<string | null> {
  const row = await db
    .prepare(
      "SELECT user_id FROM identities WHERE click_id = ? ORDER BY identified_at DESC LIMIT 1",
    )
    .bind(clickId)
    .first<{ user_id: string }>();
  return row?.user_id ?? null;
}

/** Most recent click_id stitched to a user_id, or null. */
export async function clickIdForUser(
  db: D1Database,
  userId: string,
): Promise<string | null> {
  const row = await db
    .prepare(
      "SELECT click_id FROM identities WHERE user_id = ? ORDER BY identified_at DESC LIMIT 1",
    )
    .bind(userId)
    .first<{ click_id: string }>();
  return row?.click_id ?? null;
}

// --- Read helpers for the First-Harvest receipt (SPEC §0 worldview) ----------

/** Fetch a click row by id, or null. */
export async function getClickRow(
  db: D1Database,
  clickId: string,
): Promise<ClickRow | null> {
  return await db
    .prepare("SELECT * FROM clicks WHERE click_id = ?")
    .bind(clickId)
    .first<ClickRow>();
}

/** All identity stitches for a click_id, oldest first. */
export async function getIdentities(
  db: D1Database,
  clickId: string,
): Promise<IdentityRow[]> {
  const { results } = await db
    .prepare(
      "SELECT * FROM identities WHERE click_id = ? ORDER BY identified_at ASC",
    )
    .bind(clickId)
    .all<IdentityRow>();
  return results;
}

/** All conversions for a click_id, oldest first. */
export async function getConversions(
  db: D1Database,
  clickId: string,
): Promise<ConversionRow[]> {
  const { results } = await db
    .prepare(
      "SELECT * FROM conversions WHERE click_id = ? ORDER BY created_at ASC",
    )
    .bind(clickId)
    .all<ConversionRow>();
  return results;
}

// --- Consent ledger (GDPR / Korea PIPA, SPEC §11) ---------------------------

const INSERT_CONSENT_SQL = `INSERT INTO consent_logs (
  id, subject_id, purpose, granted, region, created_at
) VALUES (?, ?, ?, ?, ?, ?)`;

/** Append a consent decision (the ledger is append-only; latest wins on read). */
export async function insertConsent(
  db: D1Database,
  row: ConsentLogRow,
): Promise<void> {
  const stmt = db
    .prepare(INSERT_CONSENT_SQL)
    .bind(
      row.id,
      row.subject_id,
      row.purpose,
      row.granted,
      row.region,
      row.created_at,
    );
  await db.batch([stmt]);
}

/**
 * The latest consent decision for (subject, purpose): true/false, or null when no
 * decision exists. The most recent row wins so a withdrawal overrides an earlier grant.
 */
export async function latestConsent(
  db: D1Database,
  subjectId: string,
  purpose: string,
): Promise<boolean | null> {
  const row = await db
    .prepare(
      "SELECT granted FROM consent_logs WHERE subject_id = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1",
    )
    .bind(subjectId, purpose)
    .first<{ granted: number }>();
  return row ? row.granted === 1 : null;
}

/** True when the latest decision granted (purpose). No decision = not granted. */
export async function hasConsent(
  db: D1Database,
  subjectId: string,
  purpose: string,
): Promise<boolean> {
  return (await latestConsent(db, subjectId, purpose)) === true;
}

/**
 * Ad-tracking gate (SPEC §9/§11): an explicit `ad_tracking` decision wins; absent
 * that, fall back to a broad `all` decision; absent both, denied (fail-closed). This
 * respects an `ad_tracking` withdrawal even if a prior `all` grant exists.
 */
export async function hasAdTrackingConsent(
  db: D1Database,
  subjectId: string,
): Promise<boolean> {
  const ad = await latestConsent(db, subjectId, "ad_tracking");
  if (ad !== null) return ad;
  return (await latestConsent(db, subjectId, "all")) === true;
}
