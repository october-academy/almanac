// SPDX-License-Identifier: MIT
/**
 * The consent gate in front of the ad-platform loopback (SPEC §9/§11), end-to-end:
 * a paid conversion only pushes to Meta/Google when the landing page recorded
 * ad-tracking consent for the originating click — and uses the first-party
 * fbclid/gclid from the D1 click row (never re-sent to PostHog).
 */
import { describe, expect, test } from "bun:test";
import { base64Decode, hmacSha256Base64 } from "../src/connectors/hmac";
import worker from "../src/index";
import { createLink, type LinkStore } from "../src/links";
import { captureFetch, makeCtx, makeEnv } from "./helpers";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const SECRET = "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw";

const AD_ENV = {
  POLAR_WEBHOOK_SECRET: SECRET,
  META_PIXEL_ID: "PIX",
  META_CAPI_TOKEN: "TOK",
  GOOGLE_ADS_CUSTOMER_ID: "123",
  GOOGLE_ADS_DEVELOPER_TOKEN: "DEV",
  GOOGLE_ADS_ACCESS_TOKEN: "ACC",
  GOOGLE_ADS_CONVERSION_ACTION_ID: "456",
};

async function signPolar(body: string): Promise<Record<string, string>> {
  const id = "msg_lb";
  const ts = Math.floor(Date.now() / 1000);
  const sig = await hmacSha256Base64(
    base64Decode(SECRET.replace(/^whsec_/, "")),
    `${id}.${ts}.${body}`,
  );
  return {
    "content-type": "application/json",
    "webhook-id": id,
    "webhook-timestamp": String(ts),
    "webhook-signature": `v1,${sig}`,
  };
}

async function mintClickWithAdIds(
  env: ReturnType<typeof makeEnv>,
): Promise<string> {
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
    new Request("https://go.example.com/launch?fbclid=fbc123&gclid=gcl456", {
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

async function grantConsent(
  env: ReturnType<typeof makeEnv>,
  clickId: string,
): Promise<void> {
  const { ctx } = makeCtx();
  await worker.fetch(
    new Request("https://go.example.com/api/consent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        subject_id: clickId,
        purpose: "ad_tracking",
        granted: true,
      }),
    }),
    env as never,
    ctx as never,
  );
}

async function payViaPolar(
  env: ReturnType<typeof makeEnv>,
  clickId: string,
): Promise<{ meta: boolean; google: boolean }> {
  const body = JSON.stringify({
    type: "order.paid",
    data: {
      id: "order_lb",
      total_amount: 1500,
      currency: "USD",
      metadata: { click_id: clickId },
      customer: { external_id: "user_lb", email: "buyer@example.com" },
    },
  });
  const cap = captureFetch();
  const { ctx, settle } = makeCtx();
  await worker.fetch(
    new Request("https://go.example.com/api/webhooks/polar", {
      method: "POST",
      headers: await signPolar(body),
      body,
    }),
    env as never,
    ctx as never,
  );
  await settle();
  const meta = cap.calls.some((c) => c.url.includes("graph.facebook.com"));
  const google = cap.calls.some((c) =>
    c.url.includes("googleads.googleapis.com"),
  );
  cap.restore();
  return { meta, google };
}

describe("consent-gated ad loopback", () => {
  test("WITHOUT consent, a paid conversion does NOT push to ad platforms", async () => {
    const env = makeEnv(AD_ENV);
    const clickId = await mintClickWithAdIds(env);
    const fired = await payViaPolar(env, clickId);
    expect(fired).toEqual({ meta: false, google: false });
  });

  test("WITH consent, the paid conversion pushes to Meta + Google", async () => {
    const env = makeEnv(AD_ENV);
    const clickId = await mintClickWithAdIds(env);
    await grantConsent(env, clickId);
    const fired = await payViaPolar(env, clickId);
    expect(fired).toEqual({ meta: true, google: true });
  });

  test("consent alone is not enough — needs configured ad credentials", async () => {
    const env = makeEnv({ POLAR_WEBHOOK_SECRET: SECRET }); // no META/GOOGLE creds
    const clickId = await mintClickWithAdIds(env);
    await grantConsent(env, clickId);
    const fired = await payViaPolar(env, clickId);
    expect(fired).toEqual({ meta: false, google: false });
  });
});
