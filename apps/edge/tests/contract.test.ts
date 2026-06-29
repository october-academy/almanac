// SPDX-License-Identifier: MIT
/**
 * Contract conformance — the edge Worker's responses MUST satisfy the shared
 * `@almanac/contract` zod schemas (the SSOT Folio + the dashboard consume). This
 * test is what keeps the zero-dep Worker (which validates inbound by hand) honest:
 * if a response shape drifts from the contract, this fails.
 */
import { describe, expect, test } from "bun:test";
import {
  breakdownResponseSchema,
  campaignReportSchema,
  linkCreateResponseSchema,
  linksResponseSchema,
  receiptSchema,
  timeseriesResponseSchema,
} from "@almanac/contract";
import { base64Decode, hmacSha256Base64 } from "../src/connectors/hmac";
import worker from "../src/index";
import { captureFetch, makeCtx, makeEnv } from "./helpers";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const KEY = "test-secret-key";
const POLAR_SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";

function authed(path: string): Request {
  return new Request(`https://go.example.com${path}`, {
    headers: { "x-api-key": KEY },
  });
}

async function call(env: ReturnType<typeof makeEnv>, req: Request) {
  const { ctx, settle } = makeCtx();
  const res = await worker.fetch(req, env as never, ctx as never);
  await settle();
  return res;
}

describe("edge ⇄ @almanac/contract conformance", () => {
  test("POST /api/links → linkCreateResponse; duplicate → 409 (Folio idempotency)", async () => {
    const env = makeEnv();
    const { ctx } = makeCtx();
    const body = JSON.stringify({
      shortCode: "foliolink",
      targetUrl: "https://example.com/pricing",
      channel: "folio",
    });
    const create = await worker.fetch(
      new Request("https://go.example.com/api/links", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": KEY },
        body,
      }),
      env as never,
      ctx as never,
    );
    expect(create.status).toBe(201);
    expect(
      linkCreateResponseSchema.safeParse(await create.json()).success,
    ).toBe(true);

    const dup = await worker.fetch(
      new Request("https://go.example.com/api/links", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": KEY },
        body,
      }),
      env as never,
      ctx as never,
    );
    expect(dup.status).toBe(409); // Folio relies on this
  });

  test("GET /api/links rows carry the full rollup (the Folio per-link contract)", async () => {
    const env = makeEnv({ POLAR_WEBHOOK_SECRET: POLAR_SECRET });
    // Register a link, generate a click, identify, and pay — so a row has non-zero rollup.
    await call(
      env,
      new Request("https://go.example.com/api/links", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": KEY },
        body: JSON.stringify({
          shortCode: "launch",
          targetUrl: "https://example.com/pricing",
          channel: "folio",
        }),
      }),
    );
    const cap = captureFetch();
    const redirect = await call(
      env,
      new Request("https://go.example.com/launch?utm_campaign=spring", {
        headers: { "user-agent": CHROME },
      }),
    );
    const clickId = new URL(
      redirect.headers.get("location") as string,
    ).searchParams.get("almanac_cid") as string;
    cap.restore();

    // A paid Polar conversion → joins to the click → rollup revenue/conversions.
    const payload = JSON.stringify({
      type: "order.paid",
      data: {
        id: "order_c",
        total_amount: 2500,
        currency: "USD",
        metadata: { click_id: clickId },
        customer: { external_id: "user_c", email: "b@example.com" },
      },
    });
    const id = "msg_c";
    const ts = Math.floor(Date.now() / 1000);
    const sig = await hmacSha256Base64(
      base64Decode(POLAR_SECRET.replace(/^whsec_/, "")),
      `${id}.${ts}.${payload}`,
    );
    const cap2 = captureFetch();
    await call(
      env,
      new Request("https://go.example.com/api/webhooks/polar", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": id,
          "webhook-timestamp": String(ts),
          "webhook-signature": `v1,${sig}`,
        },
        body: payload,
      }),
    );
    cap2.restore();

    const res = await call(env, authed("/api/links?range=90d&limit=100"));
    expect(res.status).toBe(200);
    const parsed = linksResponseSchema.safeParse(await res.json());
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      const row = parsed.data.links.find((l) => l.short_code === "launch");
      expect(row?.total_clicks).toBeGreaterThanOrEqual(1);
      expect(row?.conversions).toBe(1);
      expect(row?.revenue).toBe(2500);
      expect(row?.first_revenue_at).not.toBeNull();
    }
  });

  test("stats + campaigns + receipt responses conform to the contract", async () => {
    const env = makeEnv();
    const cap = captureFetch();
    const redirect = await call(
      env,
      new Request("https://go.example.com/launch", {
        headers: { "user-agent": CHROME },
      }),
    );
    // (no link → 404 redirect path won't mint; create one first instead)
    cap.restore();
    await call(
      env,
      new Request("https://go.example.com/api/links", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": KEY },
        body: JSON.stringify({
          shortCode: "launch",
          targetUrl: "https://example.com/pricing",
        }),
      }),
    );
    const cap2 = captureFetch();
    const r2 = await call(
      env,
      new Request("https://go.example.com/launch", {
        headers: { "user-agent": CHROME },
      }),
    );
    const clickId = new URL(
      r2.headers.get("location") as string,
    ).searchParams.get("almanac_cid") as string;
    cap2.restore();

    const ts = await call(env, authed("/api/stats/timeseries?range=7d"));
    expect(timeseriesResponseSchema.safeParse(await ts.json()).success).toBe(
      true,
    );

    const bd = await call(
      env,
      authed("/api/stats/breakdown?dimension=country&range=7d"),
    );
    expect(breakdownResponseSchema.safeParse(await bd.json()).success).toBe(
      true,
    );

    const camp = await call(env, authed("/api/campaigns"));
    expect(campaignReportSchema.safeParse(await camp.json()).success).toBe(
      true,
    );

    const receipt = await call(env, authed(`/api/receipt/${clickId}`));
    expect(receiptSchema.safeParse(await receipt.json()).success).toBe(true);

    // Avoid an unused-var lint on the first (pre-link) redirect probe.
    expect(redirect.status).toBe(404);
  });
});
