// SPDX-License-Identifier: MIT
/**
 * Campaign view (SPEC §16 v1.0) — per-campaign rollups over the ledger. Unit tests
 * cover the pure merge/attribution math; the e2e proves real clicks + a signed
 * payment roll up into the right campaign with the right attribution rate.
 */
import { describe, expect, test } from "bun:test";
import { assembleCampaignReport } from "../src/campaigns";
import { base64Decode, hmacSha256Base64 } from "../src/connectors/hmac";
import worker from "../src/index";
import { createLink, type LinkStore } from "../src/links";
import { captureFetch, makeCtx, makeEnv } from "./helpers";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";

describe("assembleCampaignReport (pure)", () => {
  test("merges clicks + conversions, computes attribution rate", () => {
    const report = assembleCampaignReport(
      [
        { campaign: "spring", clicks: 4 },
        { campaign: "(none)", clicks: 1 },
      ],
      [
        {
          campaign: "spring",
          currency: "usd",
          paid: 2,
          refunds: 1,
          revenue: 3000,
        },
      ],
    );
    const spring = report.campaigns.find((c) => c.campaign === "spring");
    expect(spring?.clicks).toBe(4);
    expect(spring?.paid_conversions).toBe(2);
    expect(spring?.attribution_rate).toBe(0.5);
    expect(spring?.revenue).toEqual([
      { currency: "usd", paid: 2, refunds: 1, revenue: 3000 },
    ]);
    expect(report.totals).toEqual({
      campaigns: 2,
      clicks: 5,
      paid_conversions: 2,
    });
  });

  test("revenue is split by currency and sorted; sorts campaigns by clicks", () => {
    const report = assembleCampaignReport(
      [
        { campaign: "small", clicks: 1 },
        { campaign: "big", clicks: 10 },
      ],
      [
        { campaign: "big", currency: "usd", paid: 1, refunds: 0, revenue: 100 },
        { campaign: "big", currency: "eur", paid: 1, refunds: 0, revenue: 200 },
      ],
    );
    expect(report.campaigns[0]?.campaign).toBe("big"); // most clicks first
    expect(report.campaigns[0]?.revenue.map((r) => r.currency)).toEqual([
      "eur",
      "usd",
    ]);
  });

  test("a campaign with zero clicks has attribution_rate 0 (no divide-by-zero)", () => {
    const report = assembleCampaignReport(
      [],
      [
        {
          campaign: "ghost",
          currency: "usd",
          paid: 1,
          refunds: 0,
          revenue: 50,
        },
      ],
    );
    expect(report.campaigns[0]?.attribution_rate).toBe(0);
  });
});

async function clickOnCampaign(
  env: ReturnType<typeof makeEnv>,
  campaign: string,
): Promise<string> {
  const cap = captureFetch();
  const { ctx, settle } = makeCtx();
  const res = await worker.fetch(
    new Request(`https://go.example.com/launch?utm_campaign=${campaign}`, {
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

async function payViaPolar(env: ReturnType<typeof makeEnv>, clickId: string) {
  const body = JSON.stringify({
    type: "order.paid",
    data: {
      id: `order_${clickId.slice(0, 8)}`,
      total_amount: 2000,
      currency: "USD",
      metadata: { click_id: clickId },
      customer: { external_id: `u_${clickId.slice(0, 6)}` },
    },
  });
  const id = `msg_${clickId.slice(0, 6)}`;
  const ts = Math.floor(Date.now() / 1000);
  const sig = await hmacSha256Base64(
    base64Decode(SECRET.replace(/^whsec_/, "")),
    `${id}.${ts}.${body}`,
  );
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

describe("GET /api/campaigns", () => {
  test("requires an API key", async () => {
    const env = makeEnv();
    const { ctx } = makeCtx();
    const res = await worker.fetch(
      new Request("https://go.example.com/api/campaigns"),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(401);
  });

  test("e2e: rolls clicks + a payment into the right campaign", async () => {
    const env = makeEnv({ POLAR_WEBHOOK_SECRET: SECRET });
    const store: LinkStore = {
      DB: env.DB as never,
      ALMANAC_KV: env.ALMANAC_KV as never,
    };
    await createLink(store, {
      shortCode: "launch",
      targetUrl: "https://example.com/pricing",
    });

    const c1 = await clickOnCampaign(env, "spring");
    await clickOnCampaign(env, "spring");
    await payViaPolar(env, c1); // 1 of 2 spring clicks converts

    const { ctx } = makeCtx();
    const res = await worker.fetch(
      new Request("https://go.example.com/api/campaigns", {
        headers: { "x-api-key": "test-secret-key" },
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(200);
    const report = (await res.json()) as {
      campaigns: Array<Record<string, unknown>>;
    };
    const spring = report.campaigns.find((c) => c.campaign === "spring");
    expect(spring?.clicks).toBe(2);
    expect(spring?.paid_conversions).toBe(1);
    expect(spring?.attribution_rate).toBe(0.5);
    expect((spring?.revenue as Array<Record<string, unknown>>)[0]).toEqual({
      currency: "usd",
      paid: 1,
      refunds: 0,
      revenue: 2000,
    });
  });
});
