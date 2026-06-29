// SPDX-License-Identifier: MIT
/**
 * First-Harvest receipt — the observed click → identify → first-payment path,
 * reconstructed from the D1 ledger. Unit tests cover pure assembly; the e2e proves
 * a real click + signed Polar payment yields an attributed receipt, reachable by
 * both click_id and user_id, and that it is API-key gated + PII-safe.
 */
import { describe, expect, test } from "bun:test";
import type {
  ClickRow,
  ConversionRow,
  IdentityRow,
} from "@almanac/core/runtime";
import { base64Decode, hmacSha256Base64 } from "../src/connectors/hmac";
import worker from "../src/index";
import { createLink, type LinkStore } from "../src/links";
import { assembleReceipt } from "../src/receipt";
import { captureFetch, makeCtx, makeEnv } from "./helpers";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";

function clickRow(over: Partial<ClickRow> = {}): ClickRow {
  return {
    click_id: "cid-1",
    short_code: "launch",
    target_url: "https://example.com/pricing?secret=1",
    surface: "web",
    utm_source: "newsletter",
    utm_medium: "email",
    utm_campaign: "spring",
    utm_content: null,
    utm_term: null,
    gclid: "g123",
    fbclid: null,
    ttclid: null,
    msclkid: null,
    referrer: null,
    ip_hash: "deadbeef",
    country: "KR",
    browser: "Chrome",
    os: "macOS",
    device_type: "desktop",
    created_at: 1_000_000,
    ...over,
  };
}

function conv(over: Partial<ConversionRow> = {}): ConversionRow {
  return {
    id: "polar:o1:paid",
    click_id: "cid-1",
    user_id: "user_1",
    provider: "polar",
    provider_txn_id: "o1",
    kind: "one_time",
    amount: 1500,
    currency: "usd",
    status: "paid",
    created_at: 1_000_000 + 3 * 86_400_000,
    ...over,
  };
}

const identity = (over: Partial<IdentityRow> = {}): IdentityRow => ({
  click_id: "cid-1",
  user_id: "user_1",
  surface: "macos",
  identified_at: 1_000_000 + 86_400_000,
  ...over,
});

describe("assembleReceipt (pure)", () => {
  test("full path click → identify → payment, attributed with first_harvest", () => {
    const r = assembleReceipt("cid-1", clickRow(), [identity()], [conv()]);
    expect(r.found).toBe(true);
    expect(r.attributed).toBe(true);
    expect(r.path).toEqual(["click", "identify", "payment"]);
    expect(r.user_ids).toEqual(["user_1"]);
    expect(r.first_harvest?.amount).toBe(1500);
    expect(r.first_harvest?.days_from_click).toBe(3);
    // PII-safe: target host only (no query string), gclid as a boolean.
    expect(r.click?.target_host).toBe("example.com");
    expect(r.click?.has_gclid).toBe(true);
    expect(r.click?.has_fbclid).toBe(false);
    expect(JSON.stringify(r)).not.toContain("deadbeef"); // no ip_hash leak
    expect(JSON.stringify(r)).not.toContain("secret=1"); // no full target URL
  });

  test("the earliest paid conversion is the First Harvest", () => {
    const later = conv({
      id: "polar:o2:paid",
      provider_txn_id: "o2",
      amount: 9000,
      created_at: 1_000_000 + 5 * 86_400_000,
    });
    const earlier = conv({
      amount: 1500,
      created_at: 1_000_000 + 2 * 86_400_000,
    });
    const r = assembleReceipt(
      "cid-1",
      clickRow(),
      [identity()],
      [later, earlier],
    );
    expect(r.first_harvest?.amount).toBe(1500);
    expect(r.first_harvest?.days_from_click).toBe(2);
  });

  test("a refund appends to the path but does not count as attribution-paid", () => {
    const refund = conv({
      id: "polar:o1:refunded",
      status: "refunded",
      created_at: 1_000_000 + 4 * 86_400_000,
    });
    const r = assembleReceipt(
      "cid-1",
      clickRow(),
      [identity()],
      [conv(), refund],
    );
    expect(r.path).toEqual(["click", "identify", "payment", "refund"]);
    expect(r.attributed).toBe(true); // still has the paid row
  });

  test("an unattributed click has no first_harvest", () => {
    const r = assembleReceipt("cid-1", clickRow(), [], []);
    expect(r.path).toEqual(["click"]);
    expect(r.attributed).toBe(false);
    expect(r.first_harvest).toBeNull();
  });

  test("nothing found → found:false", () => {
    const r = assembleReceipt("nope", null, [], []);
    expect(r.found).toBe(false);
  });
});

async function postPolarPaid(
  env: ReturnType<typeof makeEnv>,
  clickId: string,
  userId: string,
): Promise<void> {
  const body = JSON.stringify({
    type: "order.paid",
    data: {
      id: "order_r1",
      total_amount: 2500,
      currency: "USD",
      metadata: { click_id: clickId },
      customer: { external_id: userId, email: "b@example.com" },
    },
  });
  const id = "msg_r1";
  const ts = Math.floor(Date.now() / 1000);
  const key = base64Decode(SECRET.replace(/^whsec_/, ""));
  const sig = await hmacSha256Base64(key, `${id}.${ts}.${body}`);
  const cap = captureFetch();
  const { ctx, settle } = makeCtx();
  await worker.fetch(
    new Request("https://go.example.com/api/webhooks/polar", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": id,
        "webhook-timestamp": String(ts),
        "webhook-signature": `v1,${sig}`,
      },
      body,
    }),
    env as never,
    ctx as never,
  );
  await settle();
  cap.restore();
}

describe("GET /api/receipt", () => {
  test("e2e: click + payment → attributed receipt, by click_id and user_id", async () => {
    const env = makeEnv({ POLAR_WEBHOOK_SECRET: SECRET });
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
      new Request("https://go.example.com/launch?utm_source=newsletter", {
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

    await postPolarPaid(env, clickId, "user_77");

    // By click_id.
    const { ctx: ctx2 } = makeCtx();
    const byClick = await worker.fetch(
      new Request(`https://go.example.com/api/receipt/${clickId}`, {
        headers: { "x-api-key": "test-secret-key" },
      }),
      env as never,
      ctx2 as never,
    );
    expect(byClick.status).toBe(200);
    const r = (await byClick.json()) as Record<string, unknown>;
    expect(r.attributed).toBe(true);
    expect(r.path).toEqual(["click", "identify", "payment"]);
    expect((r.first_harvest as Record<string, unknown>).amount).toBe(2500);
    expect(r.user_ids).toEqual(["user_77"]);

    // By user_id (resolved via the identity stitch).
    const { ctx: ctx3 } = makeCtx();
    const byUser = await worker.fetch(
      new Request("https://go.example.com/api/receipt/user_77", {
        headers: { "x-api-key": "test-secret-key" },
      }),
      env as never,
      ctx3 as never,
    );
    expect(byUser.status).toBe(200);
    const ru = (await byUser.json()) as Record<string, unknown>;
    expect(ru.click_id).toBe(clickId);
    expect(ru.attributed).toBe(true);
  });

  test("requires an API key", async () => {
    const env = makeEnv();
    const { ctx } = makeCtx();
    const res = await worker.fetch(
      new Request("https://go.example.com/api/receipt/whatever", {}),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(401);
  });

  test("unknown id → 404 not-found receipt", async () => {
    const env = makeEnv();
    const { ctx } = makeCtx();
    const res = await worker.fetch(
      new Request("https://go.example.com/api/receipt/does-not-exist", {
        headers: { "x-api-key": "test-secret-key" },
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(404);
    const r = (await res.json()) as Record<string, unknown>;
    expect(r.found).toBe(false);
  });
});
