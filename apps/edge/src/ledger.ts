// SPDX-License-Identifier: MIT
/**
 * D1 Ledger writes. The click row is the anchor every later join hangs off of, so
 * it is inserted on every human redirect. `INSERT OR IGNORE` makes the UNIQUE
 * click_id idempotent; `db.batch()` is used even for a single row so future
 * batching (high-traffic buffering) is a drop-in change, per SPEC §7.
 */
import type { ClickRow, Surface } from "@almanac/core/runtime";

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
