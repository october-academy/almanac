// SPDX-License-Identifier: MIT
/**
 * Payment connector contract (SPEC §8). Each rail (Polar, Stripe, Paddle, …)
 * normalizes its own webhook into one canonical `Conversion`, so the rail-agnostic
 * handler (`./index.ts`) can join → record → fire PostHog exactly once, regardless
 * of which provider sent the event.
 *
 * Pure module: no third-party imports, bundle-safe for the zero-dep Worker.
 */

/** The rails Almanac normalizes. Build order per SPEC §8: Polar first. */
export type ConnectorId =
  | "polar"
  | "stripe"
  | "paddle"
  | "toss"
  | "revenuecat"
  | "lemonsqueezy";

/** A revenue event, normalized from any rail's webhook. */
export interface Conversion {
  /** click_id extracted from the rail's custom field — the D1 join key. */
  joinKey: string | null;
  /** external_customer_id / customerKey / app_user_id — the app's user_id. */
  externalUserId?: string;
  amount: number;
  currency: string;
  kind: "one_time" | "subscription";
  /** The rail's transaction/order id — used for idempotent inserts. */
  providerTxnId: string;
  status: "paid" | "refunded";
  email?: string;
}

/**
 * One rail's adapter. `verify` authenticates the raw webhook (per-rail HMAC) using
 * the raw body bytes; `parse` turns an already-verified body into a `Conversion`,
 * or null when the event is not a revenue event we care about (e.g. `checkout.created`).
 */
export interface PaymentConnector {
  id: ConnectorId;
  /** Authenticate a webhook from its raw text body + headers. */
  verify(req: {
    body: string;
    headers: Headers;
    secret: string;
  }): Promise<boolean>;
  /** Normalize a verified webhook body to a Conversion, or null to ignore it. */
  parse(body: unknown): Conversion | null;
}

/**
 * The custom-field keys a checkout may carry the click_id under, in priority order.
 * Almanac sets `click_id`; `almanac_cid` mirrors the cookie/URL param name; some
 * rails expose a generic `reference_id`. First non-empty wins.
 */
export const CLICK_ID_METADATA_KEYS = [
  "click_id",
  "almanac_cid",
  "reference_id",
] as const;

/** Pull the click_id out of a rail's metadata/custom-data bag (or null). */
export function extractClickId(
  metadata: Record<string, unknown> | null | undefined,
): string | null {
  if (!metadata || typeof metadata !== "object") return null;
  for (const key of CLICK_ID_METADATA_KEYS) {
    const value = metadata[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}
