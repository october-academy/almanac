// SPDX-License-Identifier: MIT
/**
 * Stripe connector — the second rail (SPEC §8), proving the PaymentConnector
 * interface generalizes. Covers the Stripe-specific signature scheme (`t=…,v1=hex`)
 * and parse of checkout/refund events with the click_id in client_reference_id or
 * metadata.
 */
import { describe, expect, test } from "bun:test";
import { hmacSha256Hex } from "../src/connectors/hmac";
import {
  stripeConnector,
  verifyStripeSignature,
} from "../src/connectors/stripe";
import worker from "../src/index";
import { createLink, type LinkStore } from "../src/links";
import { captureFetch, makeCtx, makeEnv } from "./helpers";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const STRIPE_SECRET = "whsec_stripe_test_secret";

async function stripeHeader(
  payload: string,
  ts = Math.floor(Date.now() / 1000),
) {
  const sig = await hmacSha256Hex(STRIPE_SECRET, `${ts}.${payload}`);
  return `t=${ts},v1=${sig}`;
}

describe("Stripe signature", () => {
  test("verifies a correctly signed payload", async () => {
    const payload = '{"hello":"world"}';
    const ok = await verifyStripeSignature({
      secret: STRIPE_SECRET,
      payload,
      header: await stripeHeader(payload),
    });
    expect(ok).toBe(true);
  });

  test("rejects a tampered body", async () => {
    const header = await stripeHeader('{"hello":"world"}');
    const ok = await verifyStripeSignature({
      secret: STRIPE_SECRET,
      payload: '{"hello":"tampered"}',
      header,
    });
    expect(ok).toBe(false);
  });

  test("rejects a stale timestamp", async () => {
    const payload = "{}";
    const sig = await hmacSha256Hex(STRIPE_SECRET, `1000.${payload}`);
    const ok = await verifyStripeSignature({
      secret: STRIPE_SECRET,
      payload,
      header: `t=1000,v1=${sig}`,
      nowSec: 1_000_000,
    });
    expect(ok).toBe(false);
  });
});

describe("Stripe parse", () => {
  test("checkout.session.completed → paid, click_id from client_reference_id", () => {
    const c = stripeConnector.parse({
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_1",
          amount_total: 2000,
          currency: "USD",
          client_reference_id: "cid-x",
          customer: "cus_9",
          mode: "payment",
          customer_details: { email: "a@b.com" },
        },
      },
    });
    expect(c).toEqual({
      joinKey: "cid-x",
      externalUserId: "cus_9",
      amount: 2000,
      currency: "usd",
      kind: "one_time",
      providerTxnId: "cs_1",
      status: "paid",
      email: "a@b.com",
    });
  });

  test("metadata.click_id wins over client_reference_id; metadata.user_id is the user", () => {
    const c = stripeConnector.parse({
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_2",
          amount_total: 500,
          currency: "usd",
          client_reference_id: "ignored",
          metadata: { click_id: "cid-meta", user_id: "user_7" },
          mode: "subscription",
        },
      },
    });
    expect(c?.joinKey).toBe("cid-meta");
    expect(c?.externalUserId).toBe("user_7");
    expect(c?.kind).toBe("subscription");
  });

  test("charge.refunded → refunded with amount_refunded", () => {
    const c = stripeConnector.parse({
      type: "charge.refunded",
      data: {
        object: {
          id: "ch_1",
          amount_refunded: 2000,
          currency: "usd",
          metadata: { click_id: "cid" },
        },
      },
    });
    expect(c?.status).toBe("refunded");
    expect(c?.amount).toBe(2000);
  });

  test("ignores unrelated events", () => {
    expect(
      stripeConnector.parse({ type: "customer.created", data: { object: {} } }),
    ).toBeNull();
  });
});

describe("Stripe webhook e2e", () => {
  test("a signed checkout.session.completed joins back to the click", async () => {
    const env = makeEnv({ STRIPE_WEBHOOK_SECRET: STRIPE_SECRET });
    const store: LinkStore = {
      DB: env.DB as never,
      ALMANAC_KV: env.ALMANAC_KV as never,
    };
    await createLink(store, {
      shortCode: "launch",
      targetUrl: "https://example.com/pricing",
    });
    const cap = captureFetch();
    const { ctx, settle } = makeCtx();
    const redirect = await worker.fetch(
      new Request("https://go.example.com/launch", {
        headers: { "user-agent": CHROME },
      }),
      env as never,
      ctx as never,
    );
    const clickId = new URL(
      redirect.headers.get("location") as string,
    ).searchParams.get("almanac_cid") as string;
    await settle();
    cap.restore();

    const payload = JSON.stringify({
      type: "checkout.session.completed",
      data: {
        object: {
          id: "cs_e2e",
          amount_total: 3000,
          currency: "usd",
          client_reference_id: clickId,
          metadata: { user_id: "user_55" },
          mode: "payment",
        },
      },
    });
    const cap2 = captureFetch();
    const { ctx: ctx2, settle: settle2 } = makeCtx();
    const res = await worker.fetch(
      new Request("https://go.example.com/api/webhooks/stripe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "stripe-signature": await stripeHeader(payload),
        },
        body: payload,
      }),
      env as never,
      ctx2 as never,
    );
    expect(res.status).toBe(200);
    await settle2();
    cap2.restore();

    const conv = env.DB._db
      .query("SELECT * FROM conversions WHERE click_id = ?")
      .get(clickId) as Record<string, unknown>;
    expect(conv.provider).toBe("stripe");
    expect(conv.amount).toBe(3000);
    expect(conv.user_id).toBe("user_55");
  });
});
