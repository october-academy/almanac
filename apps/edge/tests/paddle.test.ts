// SPDX-License-Identifier: MIT
/**
 * Paddle (Billing v2) connector — a third rail. Covers the `ts=…;h1=hex` signature
 * over `${ts}:${body}` and parse of transaction/adjustment events with the click_id
 * in `custom_data` and string minor-unit amounts.
 */
import { describe, expect, test } from "bun:test";
import { hmacSha256Hex } from "../src/connectors/hmac";
import {
  paddleConnector,
  verifyPaddleSignature,
} from "../src/connectors/paddle";
import worker from "../src/index";
import { createLink, type LinkStore } from "../src/links";
import { captureFetch, makeCtx, makeEnv } from "./helpers";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const PADDLE_SECRET = "pdl_ntfset_test_secret";

async function paddleHeader(
  payload: string,
  ts = Math.floor(Date.now() / 1000),
) {
  const sig = await hmacSha256Hex(PADDLE_SECRET, `${ts}:${payload}`);
  return `ts=${ts};h1=${sig}`;
}

describe("Paddle signature", () => {
  test("verifies a correctly signed payload", async () => {
    const payload = '{"event_type":"transaction.completed"}';
    expect(
      await verifyPaddleSignature({
        secret: PADDLE_SECRET,
        payload,
        header: await paddleHeader(payload),
      }),
    ).toBe(true);
  });

  test("rejects a tampered body", async () => {
    const header = await paddleHeader("{}");
    expect(
      await verifyPaddleSignature({
        secret: PADDLE_SECRET,
        payload: '{"x":1}',
        header,
      }),
    ).toBe(false);
  });

  test("rejects a stale timestamp", async () => {
    const sig = await hmacSha256Hex(PADDLE_SECRET, `1000:{}`);
    expect(
      await verifyPaddleSignature({
        secret: PADDLE_SECRET,
        payload: "{}",
        header: `ts=1000;h1=${sig}`,
        nowSec: 1_000_000,
      }),
    ).toBe(false);
  });
});

describe("Paddle parse", () => {
  test("transaction.completed → paid; string minor-unit amount; custom_data click_id", () => {
    const c = paddleConnector.parse({
      event_type: "transaction.completed",
      data: {
        id: "txn_1",
        currency_code: "USD",
        custom_data: { click_id: "cid-x", user_id: "user_7" },
        customer_id: "ctm_9",
        details: { totals: { grand_total: "1500" } },
      },
    });
    expect(c).toEqual({
      joinKey: "cid-x",
      externalUserId: "user_7",
      amount: 1500,
      currency: "usd",
      kind: "one_time",
      providerTxnId: "txn_1",
      status: "paid",
    });
  });

  test("subscription_id makes it a subscription; falls back to customer_id", () => {
    const c = paddleConnector.parse({
      event_type: "transaction.paid",
      data: {
        id: "txn_2",
        currency_code: "eur",
        custom_data: { click_id: "cid" },
        customer_id: "ctm_42",
        subscription_id: "sub_1",
        details: { totals: { grand_total: "900" } },
      },
    });
    expect(c?.kind).toBe("subscription");
    expect(c?.externalUserId).toBe("ctm_42");
  });

  test("refund adjustment → refunded", () => {
    const c = paddleConnector.parse({
      event_type: "adjustment.created",
      data: {
        id: "adj_1",
        action: "refund",
        currency_code: "usd",
        totals: { total: "1500" },
      },
    });
    expect(c?.status).toBe("refunded");
    expect(c?.amount).toBe(1500);
  });

  test("ignores non-revenue events", () => {
    expect(
      paddleConnector.parse({ event_type: "subscription.created", data: {} }),
    ).toBeNull();
  });
});

describe("Paddle webhook e2e", () => {
  test("a signed transaction.completed joins back to the click", async () => {
    const env = makeEnv({ PADDLE_WEBHOOK_SECRET: PADDLE_SECRET });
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
      event_type: "transaction.completed",
      data: {
        id: "txn_e2e",
        currency_code: "USD",
        custom_data: { click_id: clickId, user_id: "user_88" },
        details: { totals: { grand_total: "4200" } },
      },
    });
    const { ctx: ctx2, settle: settle2 } = makeCtx();
    const cap2 = captureFetch();
    const res = await worker.fetch(
      new Request("https://go.example.com/api/webhooks/paddle", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "paddle-signature": await paddleHeader(payload),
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
    expect(conv.provider).toBe("paddle");
    expect(conv.amount).toBe(4200);
    expect(conv.user_id).toBe("user_88");
  });
});
