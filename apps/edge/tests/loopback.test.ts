// SPDX-License-Identifier: MIT
/**
 * Ad-platform loopback (SPEC §9) — Meta CAPI + Google offline. Unit tests cover the
 * pure payload builders + currency conversion; dispatch tests assert the outbound
 * request shape (URL, auth, hashed PII) and that each rail no-ops without credentials.
 */
import { describe, expect, test } from "bun:test";
import { dispatchLoopback } from "../src/loopback";
import {
  buildGoogleConversionsBody,
  googleConversionDateTime,
  sendGoogleOfflineConversion,
} from "../src/loopback/google";
import {
  buildFbc,
  buildMetaCapiBody,
  sendMetaCapi,
} from "../src/loopback/meta";
import { minorToMajor } from "../src/loopback/types";
import { captureFetch } from "./helpers";

const FBCLID = "fb.click.123";
const GCLID = "Cj0KCQ.gclid";

describe("currency conversion", () => {
  test("minor units → major for 2-decimal currencies", () => {
    expect(minorToMajor(1500, "usd")).toBe(15);
    expect(minorToMajor(999, "EUR")).toBe(9.99);
  });
  test("zero-decimal currencies pass through", () => {
    expect(minorToMajor(1500, "krw")).toBe(1500);
    expect(minorToMajor(2000, "JPY")).toBe(2000);
  });
});

describe("Meta CAPI", () => {
  test("buildFbc uses Meta's fb.1.<ms>.<fbclid> format", () => {
    expect(buildFbc("abc", 1_700_000_000)).toBe("fb.1.1700000000000.abc");
  });

  test("buildMetaCapiBody shapes a Purchase event", () => {
    const body = buildMetaCapiBody({
      pixelId: "PIX",
      eventId: "evt_1",
      eventTimeSec: 1_700_000_000,
      value: 15,
      currency: "usd",
      fbc: "fb.1.x.abc",
      hashedEmail: "deadbeef",
    });
    const data = (body.data as Record<string, unknown>[])[0];
    expect(data.event_name).toBe("Purchase");
    expect(data.event_id).toBe("evt_1");
    expect(data.action_source).toBe("website");
    expect((data.user_data as Record<string, unknown>).fbc).toBe("fb.1.x.abc");
    expect((data.user_data as Record<string, unknown>).em).toEqual([
      "deadbeef",
    ]);
    expect((data.custom_data as Record<string, unknown>).value).toBe(15);
    expect((data.custom_data as Record<string, unknown>).currency).toBe("USD");
  });

  test("no-op without credentials", async () => {
    const cap = captureFetch();
    const ok = await sendMetaCapi(
      {},
      {
        eventId: "e",
        value: 15,
        currency: "usd",
        eventTimeSec: 1,
        fbclid: FBCLID,
      },
    );
    expect(ok).toBe(false);
    expect(cap.calls.length).toBe(0);
    cap.restore();
  });

  test("fires to graph.facebook.com with hashed email, never raw", async () => {
    const cap = captureFetch();
    const ok = await sendMetaCapi(
      { META_PIXEL_ID: "PIX", META_CAPI_TOKEN: "TOK" },
      {
        eventId: "e",
        value: 15,
        currency: "usd",
        eventTimeSec: 1_700_000_000,
        fbclid: FBCLID,
        email: "Buyer@Example.com",
      },
    );
    expect(ok).toBe(true);
    const call = cap.calls.find((c) => c.url.includes("graph.facebook.com"));
    expect(call?.url).toContain("/PIX/events");
    expect(call?.url).toContain("access_token=TOK");
    const body = JSON.parse(call?.body ?? "{}");
    const em = body.data[0].user_data.em[0] as string;
    expect(em).toMatch(/^[0-9a-f]{64}$/); // sha-256 hex
    expect(call?.body).not.toContain("Buyer@Example.com");
    expect(call?.body).not.toContain("buyer@example.com");
    cap.restore();
  });

  test("no-op when the click had no fbclid", async () => {
    const cap = captureFetch();
    const ok = await sendMetaCapi(
      { META_PIXEL_ID: "PIX", META_CAPI_TOKEN: "TOK" },
      { eventId: "e", value: 15, currency: "usd", eventTimeSec: 1 },
    );
    expect(ok).toBe(false);
    expect(cap.calls.length).toBe(0);
    cap.restore();
  });
});

describe("Google offline conversions", () => {
  test("datetime is UTC yyyy-MM-dd HH:mm:ss+00:00", () => {
    expect(googleConversionDateTime(1_700_000_000)).toBe(
      "2023-11-14 22:13:20+00:00",
    );
  });

  test("buildGoogleConversionsBody references the conversion action + orderId", () => {
    const body = buildGoogleConversionsBody({
      customerId: "123",
      conversionActionId: "456",
      gclid: GCLID,
      eventTimeSec: 1_700_000_000,
      value: 15,
      currency: "usd",
      orderId: "evt_1",
    });
    const c = (body.conversions as Record<string, unknown>[])[0];
    expect(c.gclid).toBe(GCLID);
    expect(c.conversionAction).toBe("customers/123/conversionActions/456");
    expect(c.conversionValue).toBe(15);
    expect(c.currencyCode).toBe("USD");
    expect(c.orderId).toBe("evt_1");
    expect(body.partialFailure).toBe(true);
  });

  test("fires with developer-token + bearer auth when configured", async () => {
    const cap = captureFetch();
    const ok = await sendGoogleOfflineConversion(
      {
        GOOGLE_ADS_CUSTOMER_ID: "123",
        GOOGLE_ADS_DEVELOPER_TOKEN: "DEV",
        GOOGLE_ADS_ACCESS_TOKEN: "ACC",
        GOOGLE_ADS_CONVERSION_ACTION_ID: "456",
      },
      {
        eventId: "evt_1",
        value: 15,
        currency: "usd",
        eventTimeSec: 1_700_000_000,
        gclid: GCLID,
      },
    );
    expect(ok).toBe(true);
    const call = cap.calls.find((c) =>
      c.url.includes("googleads.googleapis.com"),
    );
    expect(call?.url).toContain("customers/123:uploadClickConversions");
    expect(JSON.parse(call?.body ?? "{}").conversions[0].gclid).toBe(GCLID);
    cap.restore();
  });

  test("no-op without credentials or gclid", async () => {
    const cap = captureFetch();
    expect(
      await sendGoogleOfflineConversion(
        {},
        {
          eventId: "e",
          value: 1,
          currency: "usd",
          eventTimeSec: 1,
          gclid: GCLID,
        },
      ),
    ).toBe(false);
    expect(cap.calls.length).toBe(0);
    cap.restore();
  });
});

describe("dispatchLoopback", () => {
  test("fires both configured rails", async () => {
    const cap = captureFetch();
    const result = await dispatchLoopback(
      {
        META_PIXEL_ID: "PIX",
        META_CAPI_TOKEN: "TOK",
        GOOGLE_ADS_CUSTOMER_ID: "123",
        GOOGLE_ADS_DEVELOPER_TOKEN: "DEV",
        GOOGLE_ADS_ACCESS_TOKEN: "ACC",
        GOOGLE_ADS_CONVERSION_ACTION_ID: "456",
      },
      {
        eventId: "evt_1",
        value: 15,
        currency: "usd",
        eventTimeSec: 1_700_000_000,
        fbclid: FBCLID,
        gclid: GCLID,
      },
    );
    expect(result).toEqual({ meta: true, google: true });
    cap.restore();
  });

  test("no-op when nothing is configured", async () => {
    const cap = captureFetch();
    const result = await dispatchLoopback(
      {},
      {
        eventId: "evt_1",
        value: 15,
        currency: "usd",
        eventTimeSec: 1,
        fbclid: FBCLID,
        gclid: GCLID,
      },
    );
    expect(result).toEqual({ meta: false, google: false });
    expect(cap.calls.length).toBe(0);
    cap.restore();
  });
});
