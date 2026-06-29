// SPDX-License-Identifier: MIT
/**
 * v0.2 payment connectors — Polar + the rail-agnostic conversion handler.
 *
 * Proves the v0.2 gate ("first paid conversion joins back to the originating
 * click"): a signed Polar `order.paid` webhook carrying click_id X joins back to
 * the D1 click row for X, stitches click→user, and fires the PostHog payment +
 * $identify. Also covers Standard Webhooks signature correctness (official vector),
 * parse normalization, idempotency, and the auth/misconfig failure modes.
 */
import { describe, expect, test } from "bun:test";
import { recordConversion } from "../src/connectors";
import { base64Decode, hmacSha256Base64 } from "../src/connectors/hmac";
import { polarConnector } from "../src/connectors/polar";
import { verifyStandardWebhook } from "../src/connectors/standard-webhooks";
import { extractClickId } from "../src/connectors/types";
import worker from "../src/index";
import { createLink, type LinkStore } from "../src/links";
import { captureFetch, makeCtx, makeEnv } from "./helpers";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";

/** Sign a payload as Polar (Standard Webhooks) would, with a fresh timestamp. */
async function signPolar(
  secret: string,
  payload: string,
  opts: { id?: string; timestamp?: number } = {},
): Promise<Headers> {
  const id = opts.id ?? "msg_test_1";
  const timestamp = opts.timestamp ?? Math.floor(Date.now() / 1000);
  const key = base64Decode(secret.replace(/^whsec_/, ""));
  const sig = await hmacSha256Base64(key, `${id}.${timestamp}.${payload}`);
  return new Headers({
    "content-type": "application/json",
    "webhook-id": id,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": `v1,${sig}`,
  });
}

function orderPaid(clickId: string, userId = "user_42") {
  return JSON.stringify({
    type: "order.paid",
    data: {
      id: "order_abc",
      total_amount: 1500,
      currency: "USD",
      metadata: { click_id: clickId },
      customer: {
        id: "cus_1",
        email: "buyer@example.com",
        external_id: userId,
      },
      billing_reason: "purchase",
    },
  });
}

async function mintClick(env: ReturnType<typeof makeEnv>): Promise<string> {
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
  const res = await worker.fetch(
    new Request("https://go.example.com/launch", {
      headers: { "user-agent": CHROME },
    }),
    env as never,
    ctx as never,
  );
  const clickId = new URL(
    res.headers.get("location") as string,
  ).searchParams.get("almanac_cid") as string;
  await settle();
  cap.restore();
  return clickId;
}

describe("Standard Webhooks signature", () => {
  test("verifies the official test vector", async () => {
    // From standardwebhooks.com — tolerance disabled (vector timestamp is 2021).
    const ok = await verifyStandardWebhook({
      secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
      payload: '{"test": 2432232314}',
      headers: {
        id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
        timestamp: "1614265330",
        signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
      },
      toleranceSec: 0,
    });
    expect(ok).toBe(true);
  });

  test("rejects a tampered signature", async () => {
    const ok = await verifyStandardWebhook({
      secret: "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
      payload: '{"test": 2432232314}',
      headers: {
        id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
        timestamp: "1614265330",
        signature: "v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      },
      toleranceSec: 0,
    });
    expect(ok).toBe(false);
  });

  test("rejects a stale timestamp (replay protection)", async () => {
    const payload = '{"test": 2432232314}';
    const key = base64Decode("MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw");
    const id = "msg_1";
    const stale = 1000;
    const sig = await hmacSha256Base64(key, `${id}.${stale}.${payload}`);
    const ok = await verifyStandardWebhook({
      secret: SECRET,
      payload,
      headers: { id, timestamp: String(stale), signature: `v1,${sig}` },
      nowSec: 1_000_000,
    });
    expect(ok).toBe(false);
  });

  test("rejects missing headers", async () => {
    const ok = await verifyStandardWebhook({
      secret: SECRET,
      payload: "{}",
      headers: { id: null, timestamp: null, signature: null },
    });
    expect(ok).toBe(false);
  });
});

describe("extractClickId", () => {
  test("prefers click_id, then almanac_cid, then reference_id", () => {
    expect(extractClickId({ click_id: "a", reference_id: "b" })).toBe("a");
    expect(extractClickId({ almanac_cid: "b", reference_id: "c" })).toBe("b");
    expect(extractClickId({ reference_id: "c" })).toBe("c");
    expect(extractClickId({})).toBeNull();
    expect(extractClickId(null)).toBeNull();
    expect(extractClickId({ click_id: "  " })).toBeNull();
  });
});

describe("polar connector parse", () => {
  test("order.paid → paid one_time conversion with join key + customer", () => {
    const c = polarConnector.parse(JSON.parse(orderPaid("cid-x", "user_7")));
    expect(c).toEqual({
      joinKey: "cid-x",
      externalUserId: "user_7",
      amount: 1500,
      currency: "usd",
      kind: "one_time",
      providerTxnId: "order_abc",
      status: "paid",
      email: "buyer@example.com",
    });
  });

  test("subscription_id makes it a subscription", () => {
    const body = {
      type: "order.paid",
      data: {
        id: "o1",
        total_amount: 900,
        currency: "eur",
        subscription_id: "sub_1",
        metadata: { click_id: "cid" },
      },
    };
    expect(polarConnector.parse(body)?.kind).toBe("subscription");
  });

  test("order.refunded → refunded conversion", () => {
    const body = {
      type: "order.refunded",
      data: {
        id: "order_abc",
        total_amount: 1500,
        currency: "usd",
        metadata: { click_id: "cid" },
      },
    };
    const c = polarConnector.parse(body);
    expect(c?.status).toBe("refunded");
    expect(c?.providerTxnId).toBe("order_abc");
  });

  test("non-revenue events (checkout.created) are ignored", () => {
    expect(
      polarConnector.parse({ type: "checkout.created", data: { id: "c1" } }),
    ).toBeNull();
    expect(
      polarConnector.parse({ type: "order.updated", data: {} }),
    ).toBeNull();
    expect(polarConnector.parse("nope")).toBeNull();
  });
});

describe("webhook handler (rail-agnostic)", () => {
  test("signed order.paid joins the conversion back to the click", async () => {
    const env = makeEnv({ POLAR_WEBHOOK_SECRET: SECRET });
    const clickId = await mintClick(env);

    const cap = captureFetch();
    const { ctx, settle } = makeCtx();
    const body = orderPaid(clickId, "user_42");
    const res = await worker.fetch(
      new Request("https://go.example.com/api/webhooks/polar", {
        method: "POST",
        headers: await signPolar(SECRET, body),
        body,
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.ok).toBe(true);
    expect(json.joined).toBe(true);
    expect(json.click_id).toBe(clickId);
    expect(json.user_id).toBe("user_42");

    await settle();

    // D1 conversion joined to the click + user (source of truth).
    const conv = env.DB._db
      .query("SELECT * FROM conversions WHERE click_id = ?")
      .get(clickId) as Record<string, unknown>;
    expect(conv).toBeTruthy();
    expect(conv.user_id).toBe("user_42");
    expect(conv.provider).toBe("polar");
    expect(conv.amount).toBe(1500);
    expect(conv.currency).toBe("usd");
    expect(conv.status).toBe("paid");
    expect(conv.kind).toBe("one_time");

    // The connector stitched click→user.
    const ident = env.DB._db
      .query("SELECT * FROM identities WHERE click_id = ? AND user_id = ?")
      .get(clickId, "user_42") as Record<string, unknown>;
    expect(ident).toBeTruthy();

    // PostHog: $identify safety-net (merge) + payment event keyed on the user.
    const events = cap.posthogEvents();
    const identify = events.find((e) => e.event === "$identify");
    expect(identify?.distinct_id).toBe("user_42");
    expect(identify?.properties.$anon_distinct_id).toBe(clickId);
    const payment = events.find((e) => e.event === "payment");
    expect(payment?.distinct_id).toBe("user_42");
    expect(payment?.properties.click_id).toBe(clickId);
    expect(payment?.properties.amount).toBe(1500);
    cap.restore();
  });

  test("an invalid signature is rejected (401), nothing recorded", async () => {
    const env = makeEnv({ POLAR_WEBHOOK_SECRET: SECRET });
    const { ctx } = makeCtx();
    const body = orderPaid("11111111-1111-4111-8111-111111111111");
    const res = await worker.fetch(
      new Request("https://go.example.com/api/webhooks/polar", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": "msg_1",
          "webhook-timestamp": String(Math.floor(Date.now() / 1000)),
          "webhook-signature":
            "v1,AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        },
        body,
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(401);
    const n = env.DB._db
      .query("SELECT COUNT(*) AS n FROM conversions")
      .get() as { n: number };
    expect(n.n).toBe(0);
  });

  test("unknown provider → 404", async () => {
    const env = makeEnv({ POLAR_WEBHOOK_SECRET: SECRET });
    const { ctx } = makeCtx();
    // `revenuecat` is not yet registered (SPEC §8 build order) → unknown provider.
    const res = await worker.fetch(
      new Request("https://go.example.com/api/webhooks/revenuecat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(404);
  });

  test("missing webhook secret → 500 misconfigured", async () => {
    const env = makeEnv({ POLAR_WEBHOOK_SECRET: undefined });
    const { ctx } = makeCtx();
    const body = "{}";
    const res = await worker.fetch(
      new Request("https://go.example.com/api/webhooks/polar", {
        method: "POST",
        headers: await signPolar(SECRET, body),
        body,
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(500);
  });

  test("a verified non-revenue event is acked (200) without recording", async () => {
    const env = makeEnv({ POLAR_WEBHOOK_SECRET: SECRET });
    const { ctx, settle } = makeCtx();
    const body = JSON.stringify({
      type: "checkout.created",
      data: { id: "c" },
    });
    const res = await worker.fetch(
      new Request("https://go.example.com/api/webhooks/polar", {
        method: "POST",
        headers: await signPolar(SECRET, body),
        body,
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json.ignored).toBe(true);
    await settle();
    const n = env.DB._db
      .query("SELECT COUNT(*) AS n FROM conversions")
      .get() as { n: number };
    expect(n.n).toBe(0);
  });

  test("webhook retries are idempotent (one conversion row)", async () => {
    const env = makeEnv({ POLAR_WEBHOOK_SECRET: SECRET });
    const clickId = await mintClick(env);
    const body = orderPaid(clickId, "user_42");

    for (let i = 0; i < 2; i++) {
      const cap = captureFetch();
      const { ctx, settle } = makeCtx();
      await worker.fetch(
        new Request("https://go.example.com/api/webhooks/polar", {
          method: "POST",
          headers: await signPolar(SECRET, body, { id: `msg_${i}` }),
          body,
        }),
        env as never,
        ctx as never,
      );
      await settle();
      cap.restore();
    }

    const n = env.DB._db
      .query("SELECT COUNT(*) AS n FROM conversions WHERE click_id = ?")
      .get(clickId) as { n: number };
    expect(n.n).toBe(1);
  });

  test("recordConversion resolves user_id from a prior stitch when absent", async () => {
    const env = makeEnv({ POLAR_WEBHOOK_SECRET: SECRET });
    const clickId = await mintClick(env);
    // Seed an identity stitch (as an in-app identify would have).
    await env.DB.prepare(
      "INSERT INTO identities (click_id, user_id, surface, identified_at) VALUES (?, ?, ?, ?)",
    )
      .bind(clickId, "user_99", "web", Date.now())
      .run();

    const { ctx, settle } = makeCtx();
    const cap = captureFetch();
    const result = await recordConversion(
      "polar",
      {
        joinKey: clickId,
        amount: 500,
        currency: "usd",
        kind: "one_time",
        providerTxnId: "o2",
        status: "paid",
      },
      env as never,
      ctx as never,
    );
    await settle();
    cap.restore();
    expect(result.user_id).toBe("user_99");
    expect(result.joined).toBe(true);
  });
});
