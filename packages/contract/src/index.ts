// SPDX-License-Identifier: MIT
/**
 * `@almanac/contract` — the explicit Almanac HTTP API contract, in zod.
 *
 * This is the SSOT for the wire shapes Almanac's edge Worker serves and that its
 * consumers (the dashboard SPA, and especially **Folio**, the link-in-bio that uses
 * Almanac as its attribution backend) depend on. Both sides import these schemas so
 * the contract is explicit and drift is caught:
 *   - Almanac (server): a conformance test validates every endpoint's response here;
 *     the zero-dep Worker still validates inbound manually but MUST match these shapes.
 *   - Folio (client): registers links + reads per-link rollups by parsing with these
 *     schemas (graceful-degrade on failure), instead of hand-rolled defensive parsing.
 *
 * Money is in MINOR units (cents). Timestamps are epoch milliseconds.
 */
import { z } from "zod";

// --- Shared enums -----------------------------------------------------------

export const rangeSchema = z.enum(["24h", "7d", "30d", "90d"]);
export type Range = z.infer<typeof rangeSchema>;

export const intervalSchema = z.enum(["hour", "day"]);
export type Interval = z.infer<typeof intervalSchema>;

export const breakdownDimensionSchema = z.enum([
  "country",
  "device",
  "browser",
  "os",
  "referrer",
  "dest",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
]);
export type BreakdownDimension = z.infer<typeof breakdownDimensionSchema>;

// --- Links: register + per-link rollups (the Folio contract) ----------------

/** `POST /api/links` body. The consumer mints `shortCode` (deterministic = idempotent;
 * a duplicate returns HTTP 409, which Folio treats as "already registered"). */
export const linkCreateRequestSchema = z.object({
  shortCode: z.string().min(3).max(30),
  targetUrl: z.string().url(),
  ogTitle: z.string().max(300).optional(),
  ogDescription: z.string().max(300).optional(),
  ogImageUrl: z.string().url().optional(),
  campaign: z.string().optional(),
  channel: z.string().optional(),
  ownerId: z.string().optional(),
});
export type LinkCreateRequest = z.infer<typeof linkCreateRequestSchema>;

/** `POST /api/links` 201 response. */
export const linkCreateResponseSchema = z.object({
  shortUrl: z.string().url(),
  shortCode: z.string(),
});
export type LinkCreateResponse = z.infer<typeof linkCreateResponseSchema>;

/**
 * One row of `GET /api/links` — a link plus its attribution rollup. `clicks` is the
 * windowed count (dashboard); `total_clicks` is lifetime (what Folio displays). The
 * rollup fields join clicks → identities (signups) → conversions (revenue) for the link.
 */
export const linkStatsRowSchema = z.object({
  short_code: z.string(),
  short_url: z.string(),
  target_url: z.string(),
  target_host: z.string().nullable(),
  campaign: z.string().nullable(),
  channel: z.string().nullable(),
  created_at: z.number(),
  archived: z.number(),
  /** Clicks within the requested range. */
  clicks: z.number(),
  /** Lifetime clicks (range-independent). */
  total_clicks: z.number(),
  /** Distinct users stitched to this link's clicks. */
  signups: z.number(),
  /** Paid conversions joined to this link's clicks. */
  conversions: z.number(),
  /** Summed paid revenue in MINOR units (cents). */
  revenue: z.number(),
  /** Epoch ms of the first attributed paid revenue, or null. */
  first_revenue_at: z.number().nullable(),
});
export type LinkStatsRow = z.infer<typeof linkStatsRowSchema>;

export const linksResponseSchema = z.object({
  range: rangeSchema,
  links: z.array(linkStatsRowSchema),
});
export type LinksResponse = z.infer<typeof linksResponseSchema>;

// --- Stats: timeseries + breakdown ------------------------------------------

export const timePointSchema = z.object({
  t: z.number(), // unix seconds (bucket start)
  clicks: z.number(),
});
export const timeseriesResponseSchema = z.object({
  range: rangeSchema,
  interval: intervalSchema,
  series: z.array(timePointSchema),
  total: z.number(),
});
export type TimeseriesResponse = z.infer<typeof timeseriesResponseSchema>;

export const breakdownItemSchema = z.object({
  label: z.string(),
  clicks: z.number(),
  share: z.number(),
});
export const breakdownResponseSchema = z.object({
  dimension: breakdownDimensionSchema,
  range: rangeSchema,
  total: z.number(),
  items: z.array(breakdownItemSchema),
});
export type BreakdownResponse = z.infer<typeof breakdownResponseSchema>;

// --- Campaigns + First-Harvest receipt --------------------------------------

export const campaignRevenueSchema = z.object({
  currency: z.string(),
  paid: z.number(),
  refunds: z.number(),
  revenue: z.number(),
});
export const campaignRollupSchema = z.object({
  campaign: z.string(),
  clicks: z.number(),
  paid_conversions: z.number(),
  attribution_rate: z.number(),
  revenue: z.array(campaignRevenueSchema),
});
export const campaignReportSchema = z.object({
  campaigns: z.array(campaignRollupSchema),
  totals: z.object({
    campaigns: z.number(),
    clicks: z.number(),
    paid_conversions: z.number(),
  }),
});
export type CampaignReport = z.infer<typeof campaignReportSchema>;

export const receiptConversionSchema = z.object({
  provider: z.string().nullable(),
  provider_txn_id: z.string().nullable(),
  kind: z.string().nullable(),
  amount: z.number().nullable(),
  currency: z.string().nullable(),
  status: z.string().nullable(),
  created_at: z.number(),
});
export const firstHarvestSchema = z.object({
  provider: z.string().nullable(),
  amount: z.number().nullable(),
  currency: z.string().nullable(),
  kind: z.string().nullable(),
  at: z.number(),
  days_from_click: z.number().nullable(),
});
export const receiptSchema = z.object({
  click_id: z.string(),
  found: z.boolean(),
  attributed: z.boolean(),
  click: z
    .object({
      short_code: z.string().nullable(),
      surface: z.string().nullable(),
      target_host: z.string().nullable(),
      utm_source: z.string().nullable(),
      utm_medium: z.string().nullable(),
      utm_campaign: z.string().nullable(),
      has_gclid: z.boolean(),
      has_fbclid: z.boolean(),
      country: z.string().nullable(),
      created_at: z.number(),
    })
    .nullable(),
  user_ids: z.array(z.string()),
  path: z.array(z.string()),
  conversions: z.array(receiptConversionSchema),
  first_harvest: firstHarvestSchema.nullable(),
});
export type Receipt = z.infer<typeof receiptSchema>;

// --- Consent ----------------------------------------------------------------

export const consentRequestSchema = z.object({
  subject_id: z.string(),
  purpose: z.enum(["ad_tracking", "analytics", "all"]).optional(),
  granted: z.boolean(),
  region: z.string().optional(),
});
export type ConsentRequest = z.infer<typeof consentRequestSchema>;
