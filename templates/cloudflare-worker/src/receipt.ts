// SPDX-License-Identifier: MIT
/**
 * First-Harvest receipt (SPEC §0 worldview) — the observed path from a click to
 * first revenue, reconstructed from the D1 ledger. NOT a statistical model: it
 * reports what actually happened (ad → click → identify → first payment), which is
 * the pre-PMF deliverable. PII-safe: exposes target host (not the full URL), and
 * gclid/fbclid only as presence booleans — never raw values or the ip_hash.
 */
import type {
  ClickRow,
  ConversionRow,
  IdentityRow,
} from "./almanac-core/runtime";
import {
  clickIdForUser,
  getClickRow,
  getConversions,
  getIdentities,
} from "./ledger";

export interface ReceiptClick {
  click_id: string;
  surface: string | null;
  short_code: string | null;
  target_host: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  has_gclid: boolean;
  has_fbclid: boolean;
  country: string | null;
  created_at: number;
}

export interface ReceiptConversion {
  provider: string | null;
  provider_txn_id: string | null;
  kind: string | null;
  amount: number | null;
  currency: string | null;
  status: string | null;
  created_at: number;
}

export interface FirstHarvest {
  provider: string | null;
  amount: number | null;
  currency: string | null;
  kind: string | null;
  at: number;
  /** Whole days from the originating click to first paid revenue, or null. */
  days_from_click: number | null;
}

export interface FirstHarvestReceipt {
  click_id: string;
  found: boolean;
  /** True once a paid conversion is joined to the click. */
  attributed: boolean;
  click: ReceiptClick | null;
  user_ids: string[];
  /** Human-readable observed path, e.g. ["click", "identify", "payment"]. */
  path: string[];
  conversions: ReceiptConversion[];
  first_harvest: FirstHarvest | null;
}

const DAY_MS = 86_400_000;

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

function toReceiptClick(row: ClickRow): ReceiptClick {
  return {
    click_id: row.click_id,
    surface: row.surface,
    short_code: row.short_code,
    target_host: hostOf(row.target_url),
    utm_source: row.utm_source,
    utm_medium: row.utm_medium,
    utm_campaign: row.utm_campaign,
    has_gclid: Boolean(row.gclid),
    has_fbclid: Boolean(row.fbclid),
    country: row.country,
    created_at: row.created_at,
  };
}

function toReceiptConversion(row: ConversionRow): ReceiptConversion {
  return {
    provider: row.provider,
    provider_txn_id: row.provider_txn_id,
    kind: row.kind,
    amount: row.amount,
    currency: row.currency,
    status: row.status,
    created_at: row.created_at,
  };
}

/**
 * Pure assembly of the receipt from already-fetched ledger rows. The observed
 * `path` records the steps that actually fired; `first_harvest` is the earliest
 * paid conversion (the "First Harvest").
 */
export function assembleReceipt(
  clickId: string,
  click: ClickRow | null,
  identities: IdentityRow[],
  conversions: ConversionRow[],
): FirstHarvestReceipt {
  const path: string[] = [];
  if (click) path.push("click");
  if (identities.length > 0) path.push("identify");

  const paid = conversions
    .filter((c) => c.status === "paid")
    .sort((a, b) => a.created_at - b.created_at);
  const refunded = conversions.some((c) => c.status === "refunded");
  if (paid.length > 0) path.push("payment");
  if (refunded) path.push("refund");

  const firstPaid = paid[0] ?? null;
  const first_harvest: FirstHarvest | null = firstPaid
    ? {
        provider: firstPaid.provider,
        amount: firstPaid.amount,
        currency: firstPaid.currency,
        kind: firstPaid.kind,
        at: firstPaid.created_at,
        days_from_click: click
          ? Math.max(
              0,
              Math.floor((firstPaid.created_at - click.created_at) / DAY_MS),
            )
          : null,
      }
    : null;

  // Preserve first-seen order of user_ids across stitches.
  const user_ids = [...new Set(identities.map((i) => i.user_id))];

  return {
    click_id: clickId,
    found: click !== null || identities.length > 0 || conversions.length > 0,
    attributed: firstPaid !== null,
    click: click ? toReceiptClick(click) : null,
    user_ids,
    path,
    conversions: conversions.map(toReceiptConversion),
    first_harvest,
  };
}

/**
 * Build a receipt for an id that may be a click_id OR a user_id. If no click rows
 * resolve directly, the id is treated as a user_id and resolved via the identity
 * stitch. Returns a not-found receipt when nothing resolves.
 */
export async function buildReceipt(
  db: D1Database,
  id: string,
): Promise<FirstHarvestReceipt> {
  let clickId = id;
  let click = await getClickRow(db, clickId);
  let identities = await getIdentities(db, clickId);
  let conversions = await getConversions(db, clickId);

  if (!click && identities.length === 0 && conversions.length === 0) {
    // Try interpreting the id as a user_id.
    const resolved = await clickIdForUser(db, id);
    if (resolved) {
      clickId = resolved;
      click = await getClickRow(db, clickId);
      identities = await getIdentities(db, clickId);
      conversions = await getConversions(db, clickId);
    }
  }

  return assembleReceipt(clickId, click, identities, conversions);
}
