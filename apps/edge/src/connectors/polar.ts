// SPDX-License-Identifier: MIT
/**
 * Polar connector (SPEC §8) — the v0.2 reference rail. Polar is the MoR + OSS
 * (Apache-2.0) default. It signs webhooks with Standard Webhooks (`webhook-signature`
 * HMAC-256) and carries the click_id in checkout `metadata` (auto-promoted from the
 * checkout URL's `reference_id`/`metadata`). `external_customer_id` is the app user_id.
 */

import {
  readStandardWebhookHeaders,
  verifyStandardWebhook,
} from "./standard-webhooks";
import type { Conversion, PaymentConnector } from "./types";
import { extractClickId } from "./types";

/** Event types Polar emits that map to a paid/refunded revenue row. */
const PAID_EVENTS = new Set(["order.paid"]);
const REFUND_EVENTS = new Set(["order.refunded", "refund.created"]);

interface PolarCustomer {
  id?: string;
  email?: string;
  external_id?: string | null;
}

interface PolarObject {
  id?: string;
  order_id?: string;
  amount?: number;
  total_amount?: number;
  currency?: string;
  metadata?: Record<string, unknown>;
  customer?: PolarCustomer;
  customer_id?: string;
  subscription_id?: string | null;
  billing_reason?: string;
}

interface PolarWebhook {
  type?: string;
  data?: PolarObject;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Subscription if the object/event references a subscription; else one-time. */
function inferKind(
  type: string,
  obj: PolarObject,
): "one_time" | "subscription" {
  if (type.startsWith("subscription.")) return "subscription";
  if (obj.subscription_id) return "subscription";
  if (obj.billing_reason?.includes("subscription")) return "subscription";
  return "one_time";
}

export const polarConnector: PaymentConnector = {
  id: "polar",

  async verify(req) {
    return verifyStandardWebhook({
      secret: req.secret,
      payload: req.body,
      headers: readStandardWebhookHeaders(req.headers),
    });
  },

  parse(body: unknown): Conversion | null {
    if (!isObject(body)) return null;
    const webhook = body as PolarWebhook;
    const type = typeof webhook.type === "string" ? webhook.type : "";
    const data = isObject(webhook.data) ? (webhook.data as PolarObject) : null;
    if (!data) return null;

    const isPaid = PAID_EVENTS.has(type);
    const isRefund = REFUND_EVENTS.has(type);
    if (!isPaid && !isRefund) return null;

    const status = isRefund ? "refunded" : "paid";
    // `refund.created`'s txn is the refund id and points at order_id; everything
    // else keys on the object's own id.
    const providerTxnId =
      type === "refund.created"
        ? (data.id ?? data.order_id ?? "")
        : (data.id ?? "");
    if (!providerTxnId) return null;

    const amount =
      typeof data.total_amount === "number"
        ? data.total_amount
        : typeof data.amount === "number"
          ? data.amount
          : 0;
    const currency =
      typeof data.currency === "string" ? data.currency.toLowerCase() : "usd";

    const externalUserId =
      (typeof data.customer?.external_id === "string" &&
      data.customer.external_id
        ? data.customer.external_id
        : undefined) ?? undefined;
    const email =
      typeof data.customer?.email === "string"
        ? data.customer.email
        : undefined;

    return {
      joinKey: extractClickId(data.metadata),
      externalUserId,
      amount,
      currency,
      kind: inferKind(type, data),
      providerTxnId,
      status,
      email,
    };
  },
};
