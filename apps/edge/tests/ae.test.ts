// SPDX-License-Identifier: MIT
/**
 * Analytics Engine client + data-point schema (the Tinybird analog). Covers the
 * positional blob/double/index layout (the SSOT writers and SQL column maps share)
 * and the SQL-API request/parse shape + the unconfigured guard.
 */
import { describe, expect, test } from "bun:test";
import {
  type ClickDataPoint,
  isAEQueryConfigured,
  queryAE,
  writeClickDataPoint,
} from "../src/ae";

const POINT: ClickDataPoint = {
  shortCode: "launch",
  country: "KR",
  deviceType: "desktop",
  browser: "Chrome",
  os: "macOS",
  referrer: "twitter.com",
  dest: "example.com",
  utmSource: "newsletter",
  utmMedium: "email",
  utmCampaign: "spring",
  utmContent: null,
  utmTerm: null,
  surface: "web",
};

describe("writeClickDataPoint", () => {
  test("builds the exact positional schema, empty string for nulls", () => {
    const events: unknown[] = [];
    const ae = { writeDataPoint: (e: unknown) => events.push(e) };
    writeClickDataPoint(ae, POINT);

    expect(events).toHaveLength(1);
    const e = events[0] as {
      blobs: string[];
      doubles: number[];
      indexes: string[];
    };
    expect(e.blobs).toEqual([
      "launch", // blob1 short_code
      "KR", // blob2 country
      "desktop", // blob3 device_type
      "Chrome", // blob4 browser
      "macOS", // blob5 os
      "twitter.com", // blob6 referrer
      "example.com", // blob7 dest
      "newsletter", // blob8 utm_source
      "email", // blob9 utm_medium
      "spring", // blob10 utm_campaign
      "", // blob11 utm_content (null → "")
      "", // blob12 utm_term (null → "")
      "web", // blob13 surface
    ]);
    expect(e.doubles).toEqual([1]);
    expect(e.indexes).toEqual(["launch"]); // exactly one index = short_code
  });
});

describe("isAEQueryConfigured", () => {
  test("needs both account id and token", () => {
    expect(isAEQueryConfigured({})).toBe(false);
    expect(isAEQueryConfigured({ CF_ACCOUNT_ID: "a" })).toBe(false);
    expect(isAEQueryConfigured({ CF_AE_API_TOKEN: "t" })).toBe(false);
    expect(
      isAEQueryConfigured({ CF_ACCOUNT_ID: "a", CF_AE_API_TOKEN: "t" }),
    ).toBe(true);
  });
});

describe("queryAE", () => {
  test("POSTs raw SQL to the account SQL API with a Bearer token; returns data[]", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(
        JSON.stringify({
          meta: [{ name: "label", type: "String" }],
          data: [{ label: "KR", clicks: 12 }],
          rows: 1,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as typeof globalThis.fetch;

    try {
      const rows = await queryAE(
        { CF_ACCOUNT_ID: "acc123", CF_AE_API_TOKEN: "tok456" },
        "SELECT blob2 AS label, SUM(_sample_interval) AS clicks FROM almanac_clicks",
      );
      expect(rows).toEqual([{ label: "KR", clicks: 12 }]);
      expect(calls[0]?.url).toBe(
        "https://api.cloudflare.com/client/v4/accounts/acc123/analytics_engine/sql",
      );
      const headers = calls[0]?.init.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer tok456");
      expect(calls[0]?.init.body).toContain("FROM almanac_clicks");
      expect(calls[0]?.init.method).toBe("POST");
    } finally {
      globalThis.fetch = original;
    }
  });

  test("throws on a non-2xx response", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response("nope", { status: 403 })) as typeof globalThis.fetch;
    try {
      await expect(
        queryAE({ CF_ACCOUNT_ID: "a", CF_AE_API_TOKEN: "t" }, "SELECT 1"),
      ).rejects.toThrow();
    } finally {
      globalThis.fetch = original;
    }
  });
});
