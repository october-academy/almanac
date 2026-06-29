// SPDX-License-Identifier: MIT
/**
 * Cloudflare Analytics Engine — the Tinybird analog (SPEC §4/§12, "rolling click
 * telemetry"). One binding, queried server-side via the SQL API. AE owns the cheap,
 * high-volume, anonymous click aggregates (time-series + breakdowns); D1 stays the
 * source of truth for links + the conversion ledger; PostHog keeps identity/funnel.
 *
 * Zero third-party deps (Web/CF APIs only) so the Worker bundle + vendored template
 * stay self-contained. The data-point schema here is the SSOT shared with stats.ts.
 */

/** The AE dataset name (wrangler `dataset`, used in SQL FROM). */
export const CLICKS_DATASET = "almanac_clicks";

/**
 * Positional click data-point schema. AE columns are positional (blob1..blob20,
 * double1..double20, index1) — keep this order STABLE forever; append only.
 * `dimension → blobN` (1-indexed) for the breakdown queries lives in DIMENSION_BLOB.
 */
export const CLICK_BLOBS = [
  "short_code", // blob1 (also the index, for sampling accuracy + GROUP BY parity)
  "country", // blob2
  "device_type", // blob3
  "browser", // blob4
  "os", // blob5
  "referrer", // blob6 (referring host only — never a full URL)
  "dest", // blob7 (destination host)
  "utm_source", // blob8
  "utm_medium", // blob9
  "utm_campaign", // blob10
  "utm_content", // blob11
  "utm_term", // blob12
  "surface", // blob13
] as const;

export type ClickBlob = (typeof CLICK_BLOBS)[number];

/** Breakdown dimension → 1-indexed AE blob column name. */
export const DIMENSION_BLOB: Record<string, string> = {
  country: "blob2",
  device: "blob3",
  browser: "blob4",
  os: "blob5",
  referrer: "blob6",
  dest: "blob7",
  utm_source: "blob8",
  utm_medium: "blob9",
  utm_campaign: "blob10",
  utm_content: "blob11",
  utm_term: "blob12",
};

/** Fields written per human click (already computed in handleRedirect). */
export interface ClickDataPoint {
  shortCode: string;
  country: string | null;
  deviceType: string | null;
  browser: string | null;
  os: string | null;
  referrer: string | null;
  dest: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  utmTerm: string | null;
  surface: string;
}

/** Minimal shape of the AE write binding (avoids depending on the global type). */
interface WritableDataset {
  writeDataPoint(event: {
    blobs?: (string | null)[];
    doubles?: number[];
    indexes?: string[];
  }): void;
}

/**
 * Write one click data point (fire-and-forget). Empty string (never null) for absent
 * dimensions so blobN is never NULL in SQL. index1 = short_code (the sampling key →
 * per-link counts stay accurate even when high-traffic links are sampled).
 */
export function writeClickDataPoint(
  ae: WritableDataset,
  point: ClickDataPoint,
): void {
  const s = (v: string | null | undefined): string => v ?? "";
  ae.writeDataPoint({
    blobs: [
      s(point.shortCode),
      s(point.country),
      s(point.deviceType),
      s(point.browser),
      s(point.os),
      s(point.referrer),
      s(point.dest),
      s(point.utmSource),
      s(point.utmMedium),
      s(point.utmCampaign),
      s(point.utmContent),
      s(point.utmTerm),
      s(point.surface),
    ],
    doubles: [1], // click counter — aggregate with SUM(double1 * _sample_interval)
    indexes: [s(point.shortCode)], // exactly ONE index (≤96 bytes)
  });
}

export interface AEQueryEnv {
  CF_ACCOUNT_ID?: string;
  CF_AE_API_TOKEN?: string;
}

/** True when the SQL query API is configured (read side; the write binding is separate). */
export function isAEQueryConfigured(env: AEQueryEnv): boolean {
  return Boolean(env.CF_ACCOUNT_ID && env.CF_AE_API_TOKEN);
}

/** A single row from the AE SQL API (column name → value). */
export type AERow = Record<string, string | number | null>;

interface AEResponse {
  meta?: { name: string; type: string }[];
  data?: AERow[];
  rows?: number;
}

/**
 * Run a SQL query against the Analytics Engine SQL API. The raw SQL is the POST body
 * (not JSON-wrapped); auth is a Bearer token scoped to "Account Analytics Read".
 * Returns the `data` rows. Throws on a non-2xx response.
 */
export async function queryAE(env: AEQueryEnv, sql: string): Promise<AERow[]> {
  const url = `https://api.cloudflare.com/client/v4/accounts/${env.CF_ACCOUNT_ID}/analytics_engine/sql`;
  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.CF_AE_API_TOKEN}` },
    body: sql,
  });
  if (!res.ok) {
    throw new Error(`analytics engine query failed (${res.status})`);
  }
  const json = (await res.json()) as AEResponse;
  return json.data ?? [];
}
