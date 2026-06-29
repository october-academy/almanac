// SPDX-License-Identifier: MIT
/**
 * Ad-platform loopback (SPEC §9). On a confirmed conversion, push it back so the ad
 * platform learns which click converted: Meta CAPI (fbclid/fbc + hashed PII) and
 * Google offline (gclid). Gated on landing-page consent; deduped with a shared
 * `event_id` (Pixel + CAPI). Pure types here; dispatch in `./meta` / `./google`.
 */

/** ISO 4217 zero-decimal currencies — their minor unit IS the major unit. */
const ZERO_DECIMAL_CURRENCIES: ReadonlySet<string> = new Set([
  "bif",
  "clp",
  "djf",
  "gnf",
  "jpy",
  "kmf",
  "krw",
  "mga",
  "pyg",
  "rwf",
  "ugx",
  "vnd",
  "vuv",
  "xaf",
  "xof",
  "xpf",
]);

/** Convert a stored minor-unit amount (cents) to major units for ad-platform value. */
export function minorToMajor(amount: number, currency: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(currency.toLowerCase())
    ? amount
    : amount / 100;
}

export interface ConfirmedConversion {
  /** Shared dedup id minted at conversion (Pixel ↔ CAPI ↔ Google orderId). */
  eventId: string;
  /** Conversion value in MAJOR currency units (e.g. 15.00), already divided from cents. */
  value: number;
  currency: string;
  /** Unix seconds the conversion happened. */
  eventTimeSec: number;
  /** Click identifiers recovered from the D1 click row (first-party storage). */
  fbclid?: string | null;
  gclid?: string | null;
  /** Raw email (hashed before send); only hashed PII leaves the edge. */
  email?: string | null;
  /** The landing/source URL, if known (improves CAPI match quality). */
  sourceUrl?: string;
}
