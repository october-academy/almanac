// SPDX-License-Identifier: MIT
/**
 * Paddle (Billing v2) connector (SPEC §8). Signature: `Paddle-Signature: ts=…;h1=…`,
 * where `h1` is the hex HMAC-SHA256 of `${ts}:${rawBody}` keyed by the notification
 * secret. Events use `event_type`; amounts are STRINGS in minor units; the click_id
 * rides in `custom_data` (Billing v2, NOT Classic `passthrough`).
 */
import { constantTimeEqual, hmacSha256Hex } from "./hmac";
import type { Conversion, PaymentConnector } from "./types";
import { extractClickId } from "./types";

interface PaddleTotals {
  grand_total?: string;
  total?: string;
}
interface PaddleObject {
  id?: string;
  currency_code?: string;
  custom_data?: Record<string, unknown> | null;
  customer_id?: string | null;
  subscription_id?: string | null;
  action?: string;
  details?: { totals?: PaddleTotals };
  totals?: PaddleTotals;
}
interface PaddleEvent {
  event_type?: string;
  data?: PaddleObject;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null;
}

/** Verify a `Paddle-Signature` header (`ts=…;h1=hex`, ±tolerance). */
export async function verifyPaddleSignature(opts: {
  secret: string;
  payload: string;
  header: string | null;
  toleranceSec?: number;
  nowSec?: number;
}): Promise<boolean> {
  if (!opts.header) return false;
  let ts = "";
  let h1 = "";
  for (const part of opts.header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === "ts") ts = value;
    else if (key === "h1") h1 = value;
  }
  if (!ts || !h1) return false;

  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) return false;
  const tolerance = opts.toleranceSec ?? 300;
  if (tolerance > 0) {
    const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
    if (Math.abs(now - tsNum) > tolerance) return false;
  }

  const expected = await hmacSha256Hex(opts.secret, `${ts}:${opts.payload}`);
  return constantTimeEqual(h1, expected);
}

const PAID_EVENTS = new Set(["transaction.completed", "transaction.paid"]);

function parseAmount(value: string | undefined): number {
  const n = Number(value ?? "");
  return Number.isFinite(n) ? n : 0;
}

export const paddleConnector: PaymentConnector = {
  id: "paddle",

  async verify(req) {
    return verifyPaddleSignature({
      secret: req.secret,
      payload: req.body,
      header: req.headers.get("paddle-signature"),
    });
  },

  parse(body: unknown): Conversion | null {
    if (!isObject(body)) return null;
    const event = body as PaddleEvent;
    const type = typeof event.event_type === "string" ? event.event_type : "";
    const data = isObject(event.data) ? (event.data as PaddleObject) : null;
    if (!data) return null;

    const isPaid = PAID_EVENTS.has(type);
    // Refunds arrive as a refund adjustment.
    const isRefund = type === "adjustment.created" && data.action === "refund";
    if (!isPaid && !isRefund) return null;

    const providerTxnId = data.id ?? "";
    if (!providerTxnId) return null;

    const totals = data.details?.totals ?? data.totals;
    const amount = parseAmount(totals?.grand_total ?? totals?.total);
    const currency =
      typeof data.currency_code === "string"
        ? data.currency_code.toLowerCase()
        : "usd";

    const metaUser = isObject(data.custom_data)
      ? data.custom_data.user_id
      : undefined;
    const externalUserId =
      typeof metaUser === "string" && metaUser
        ? metaUser
        : typeof data.customer_id === "string" && data.customer_id
          ? data.customer_id
          : undefined;

    return {
      joinKey: extractClickId(data.custom_data),
      externalUserId,
      amount,
      currency,
      kind: data.subscription_id ? "subscription" : "one_time",
      providerTxnId,
      status: isRefund ? "refunded" : "paid",
    };
  },
};
