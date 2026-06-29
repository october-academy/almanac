// SPDX-License-Identifier: MIT
/**
 * Stripe connector (SPEC §8) — the second rail, proving the PaymentConnector
 * interface generalizes. Stripe's signature scheme differs from Standard Webhooks:
 * `Stripe-Signature: t=<ts>,v1=<hex>`; the signed payload is `${t}.${rawBody}` and
 * the secret (whsec_...) is the UTF-8 HMAC key directly (NOT base64-decoded). The
 * click_id rides in `client_reference_id` (Dub's trick) or `metadata`.
 */
import { constantTimeEqual, hmacSha256Hex } from "./hmac";
import type { Conversion, PaymentConnector } from "./types";
import { extractClickId } from "./types";

interface StripeObject {
  id?: string;
  amount_total?: number;
  amount?: number;
  amount_refunded?: number;
  currency?: string;
  client_reference_id?: string | null;
  metadata?: Record<string, unknown>;
  customer?: string | null;
  customer_details?: { email?: string | null };
  mode?: string;
  subscription?: string | null;
}

interface StripeEvent {
  type?: string;
  data?: { object?: StripeObject };
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** Verify a `Stripe-Signature` header (any `v1` entry passes, ±tolerance). */
export async function verifyStripeSignature(opts: {
  secret: string;
  payload: string;
  header: string | null;
  toleranceSec?: number;
  nowSec?: number;
}): Promise<boolean> {
  if (!opts.header) return false;
  let timestamp = "";
  const v1: string[] = [];
  for (const part of opts.header.split(",")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === "t") timestamp = value;
    else if (key === "v1") v1.push(value);
  }
  if (!timestamp || v1.length === 0) return false;

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  const tolerance = opts.toleranceSec ?? 300;
  if (tolerance > 0) {
    const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
    if (Math.abs(now - ts) > tolerance) return false;
  }

  const expected = await hmacSha256Hex(
    opts.secret,
    `${timestamp}.${opts.payload}`,
  );
  return v1.some((sig) => constantTimeEqual(sig, expected));
}

const PAID_EVENTS = new Set(["checkout.session.completed", "invoice.paid"]);
const REFUND_EVENTS = new Set(["charge.refunded"]);

export const stripeConnector: PaymentConnector = {
  id: "stripe",

  async verify(req) {
    return verifyStripeSignature({
      secret: req.secret,
      payload: req.body,
      header: req.headers.get("stripe-signature"),
    });
  },

  parse(body: unknown): Conversion | null {
    if (!isObject(body)) return null;
    const event = body as StripeEvent;
    const type = typeof event.type === "string" ? event.type : "";
    const obj = isObject(event.data?.object)
      ? (event.data?.object as StripeObject)
      : null;
    if (!obj) return null;

    const isPaid = PAID_EVENTS.has(type);
    const isRefund = REFUND_EVENTS.has(type);
    if (!isPaid && !isRefund) return null;

    const providerTxnId = obj.id ?? "";
    if (!providerTxnId) return null;

    // click_id: explicit metadata wins, then Stripe's client_reference_id.
    const joinKey =
      extractClickId(obj.metadata) ??
      (typeof obj.client_reference_id === "string" && obj.client_reference_id
        ? obj.client_reference_id
        : null);

    const amount = isRefund
      ? (obj.amount_refunded ?? 0)
      : (obj.amount_total ?? obj.amount ?? 0);
    const currency =
      typeof obj.currency === "string" ? obj.currency.toLowerCase() : "usd";

    const metaUser = isObject(obj.metadata) ? obj.metadata.user_id : undefined;
    const externalUserId =
      typeof metaUser === "string" && metaUser
        ? metaUser
        : typeof obj.customer === "string" && obj.customer
          ? obj.customer
          : undefined;

    const kind: "one_time" | "subscription" =
      obj.mode === "subscription" || obj.subscription || type === "invoice.paid"
        ? "subscription"
        : "one_time";

    return {
      joinKey,
      externalUserId,
      amount,
      currency,
      kind,
      providerTxnId,
      status: isRefund ? "refunded" : "paid",
      email: obj.customer_details?.email ?? undefined,
    };
  },
};
