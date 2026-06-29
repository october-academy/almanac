// SPDX-License-Identifier: MIT
import { describe, expect, test } from "bun:test";
import {
  breakdownResponseSchema,
  linkCreateRequestSchema,
  linkStatsRowSchema,
  linksResponseSchema,
  rangeSchema,
  receiptSchema,
} from "./index";

const ROW = {
  short_code: "launch",
  short_url: "https://go.example.com/launch",
  target_url: "https://example.com/pricing",
  target_host: "example.com",
  campaign: "spring",
  channel: "folio",
  created_at: 1_700_000_000_000,
  archived: 0,
  clicks: 12,
  total_clicks: 40,
  signups: 5,
  conversions: 2,
  revenue: 2500,
  first_revenue_at: 1_700_100_000_000,
};

describe("@almanac/contract", () => {
  test("linkStatsRow accepts the full Folio rollup shape", () => {
    expect(linkStatsRowSchema.safeParse(ROW).success).toBe(true);
  });

  test("linkStatsRow rejects a row missing the rollup fields", () => {
    const { revenue, ...partial } = ROW;
    void revenue;
    expect(linkStatsRowSchema.safeParse(partial).success).toBe(false);
  });

  test("nullable fields accept null", () => {
    const r = linkStatsRowSchema.safeParse({
      ...ROW,
      campaign: null,
      target_host: null,
      first_revenue_at: null,
    });
    expect(r.success).toBe(true);
  });

  test("linksResponse validates the envelope", () => {
    expect(
      linksResponseSchema.safeParse({ range: "90d", links: [ROW] }).success,
    ).toBe(true);
  });

  test("linkCreateRequest requires a valid URL + 3–30 char code", () => {
    expect(
      linkCreateRequestSchema.safeParse({
        shortCode: "ab",
        targetUrl: "https://x.com",
      }).success,
    ).toBe(false); // code too short
    expect(
      linkCreateRequestSchema.safeParse({
        shortCode: "launch",
        targetUrl: "not-a-url",
      }).success,
    ).toBe(false); // bad url
    expect(
      linkCreateRequestSchema.safeParse({
        shortCode: "launch",
        targetUrl: "https://example.com/x",
        channel: "folio",
      }).success,
    ).toBe(true);
  });

  test("range enum is closed", () => {
    expect(rangeSchema.safeParse("7d").success).toBe(true);
    expect(rangeSchema.safeParse("1y").success).toBe(false);
  });

  test("breakdown + receipt envelopes validate", () => {
    expect(
      breakdownResponseSchema.safeParse({
        dimension: "country",
        range: "7d",
        total: 3,
        items: [{ label: "KR", clicks: 2, share: 0.66 }],
      }).success,
    ).toBe(true);
    expect(
      receiptSchema.safeParse({
        click_id: "x",
        found: false,
        attributed: false,
        click: null,
        user_ids: [],
        path: [],
        conversions: [],
        first_harvest: null,
      }).success,
    ).toBe(true);
  });
});
