// SPDX-License-Identifier: MIT
/**
 * Dashboard analytics endpoints (the Dub-benchmarked views). Each is a pure SQL
 * builder + a thin handler. Two backends, same JSON shape:
 *   - Analytics Engine (when CF_ACCOUNT_ID + CF_AE_API_TOKEN are set) — the Tinybird
 *     analog; counts via SUM(double1 * _sample_interval) to undo sampling.
 *   - D1 fallback (always available) — exact COUNT(*) over the clicks ledger, so the
 *     dashboard works zero-config (just D1) and AE is an optional scale upgrade.
 *
 * Injection: AE SQL takes a raw string (no bind params), so range/interval/dimension
 * are enum-mapped to fixed constants and short_code is regex-validated before quoting.
 * D1 uses bound params. Zero third-party deps (vendored into the worker template).
 */
import {
  type AEQueryEnv,
  CLICKS_DATASET,
  DIMENSION_BLOB,
  isAEQueryConfigured,
  queryAE,
} from "./ae";

export interface StatsEnv extends AEQueryEnv {
  DB: D1Database;
}

const RANGES = {
  "24h": { aeN: 1, aeUnit: "DAY", ms: 86_400_000 },
  "7d": { aeN: 7, aeUnit: "DAY", ms: 7 * 86_400_000 },
  "30d": { aeN: 30, aeUnit: "DAY", ms: 30 * 86_400_000 },
  "90d": { aeN: 90, aeUnit: "DAY", ms: 90 * 86_400_000 },
} as const;
export type Range = keyof typeof RANGES;

const INTERVAL_SECONDS = { hour: 3600, day: 86_400 } as const;
export type Interval = keyof typeof INTERVAL_SECONDS;

/** D1 column per breakdown dimension (fixed map — safe to interpolate). */
const DIMENSION_D1: Record<string, string> = {
  country: "country",
  device: "device_type",
  browser: "browser",
  os: "os",
  referrer: "referrer",
  dest: "target_url",
  utm_source: "utm_source",
  utm_medium: "utm_medium",
  utm_campaign: "utm_campaign",
  utm_content: "utm_content",
  utm_term: "utm_term",
};

const SHORT_CODE_RE = /^[a-zA-Z0-9_-]+$/;

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function parseRange(value: string | null): Range {
  return value && value in RANGES ? (value as Range) : "7d";
}

function parseInterval(value: string | null, range: Range): Interval {
  if (value === "hour" || value === "day") return value;
  return range === "24h" ? "hour" : "day"; // sensible default per range
}

function parseLimit(value: string | null, fallback = 20): number {
  if (value === null || value === "") return fallback; // Number(null/"") is 0, not NaN
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(100, Math.max(1, Math.floor(n)));
}

/** Validate a short_code filter: null (absent) is fine; invalid → throws. */
function parseShortCode(value: string | null): string | null {
  if (value === null || value === "") return null;
  if (!SHORT_CODE_RE.test(value)) throw new Error("invalid short_code");
  return value;
}

function num(value: string | number | null | undefined): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
}

// --- SQL builders (exported for unit tests) ---------------------------------

export function buildTimeseriesAESQL(opts: {
  range: Range;
  interval: Interval;
  shortCode: string | null;
}): string {
  const { aeN, aeUnit } = RANGES[opts.range];
  const bucket = INTERVAL_SECONDS[opts.interval];
  const scFilter = opts.shortCode ? ` AND blob1 = '${opts.shortCode}'` : "";
  return (
    `SELECT intDiv(toUInt32(timestamp), ${bucket}) * ${bucket} AS t, ` +
    `SUM(double1 * _sample_interval) AS clicks ` +
    `FROM ${CLICKS_DATASET} ` +
    `WHERE timestamp >= NOW() - INTERVAL '${aeN}' ${aeUnit}${scFilter} ` +
    `GROUP BY t ORDER BY t`
  );
}

export function buildBreakdownAESQL(opts: {
  dimension: string;
  range: Range;
  shortCode: string | null;
  limit: number;
}): string {
  const blob = DIMENSION_BLOB[opts.dimension];
  if (!blob) throw new Error("invalid dimension");
  const { aeN, aeUnit } = RANGES[opts.range];
  const scFilter = opts.shortCode ? ` AND blob1 = '${opts.shortCode}'` : "";
  return (
    `SELECT ${blob} AS label, SUM(double1 * _sample_interval) AS clicks ` +
    `FROM ${CLICKS_DATASET} ` +
    `WHERE timestamp >= NOW() - INTERVAL '${aeN}' ${aeUnit} AND ${blob} != ''${scFilter} ` +
    `GROUP BY label ORDER BY clicks DESC LIMIT ${opts.limit}`
  );
}

export function buildTopLinksAESQL(range: Range, limit: number): string {
  const { aeN, aeUnit } = RANGES[range];
  return (
    `SELECT blob1 AS short_code, SUM(double1 * _sample_interval) AS clicks ` +
    `FROM ${CLICKS_DATASET} ` +
    `WHERE timestamp >= NOW() - INTERVAL '${aeN}' ${aeUnit} ` +
    `GROUP BY short_code ORDER BY clicks DESC LIMIT ${limit}`
  );
}

// --- Shared helpers ---------------------------------------------------------

/** Fill empty time buckets with 0 so the area chart is continuous. */
function gapFill(
  rows: { t: number; clicks: number }[],
  range: Range,
  interval: Interval,
  nowMs: number,
): { t: number; clicks: number }[] {
  const bucket = INTERVAL_SECONDS[interval];
  const nowSec = Math.floor(nowMs / 1000);
  const start =
    Math.floor((nowSec - RANGES[range].ms / 1000) / bucket) * bucket;
  const end = Math.floor(nowSec / bucket) * bucket;
  const byBucket = new Map(rows.map((r) => [r.t, r.clicks]));
  const series: { t: number; clicks: number }[] = [];
  for (let t = start; t <= end; t += bucket) {
    series.push({ t, clicks: byBucket.get(t) ?? 0 });
  }
  return series;
}

// --- Handlers ---------------------------------------------------------------

/** GET /api/stats/timeseries?range=&interval=&short_code= */
export async function handleTimeseries(
  request: Request,
  env: StatsEnv,
  nowMs: number = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  const range = parseRange(url.searchParams.get("range"));
  const interval = parseInterval(url.searchParams.get("interval"), range);
  let shortCode: string | null;
  try {
    shortCode = parseShortCode(url.searchParams.get("short_code"));
  } catch {
    return json({ error: "invalid short_code" }, 400);
  }

  let raw: { t: number; clicks: number }[];
  if (isAEQueryConfigured(env)) {
    const rows = await queryAE(
      env,
      buildTimeseriesAESQL({ range, interval, shortCode }),
    );
    raw = rows.map((r) => ({ t: num(r.t), clicks: Math.round(num(r.clicks)) }));
  } else {
    raw = await d1Timeseries(env.DB, range, interval, shortCode, nowMs);
  }

  const series = gapFill(raw, range, interval, nowMs);
  const total = series.reduce((sum, p) => sum + p.clicks, 0);
  return json({ range, interval, series, total });
}

/** GET /api/stats/breakdown?dimension=&range=&short_code=&limit= */
export async function handleBreakdown(
  request: Request,
  env: StatsEnv,
  nowMs: number = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  const dimension = url.searchParams.get("dimension") ?? "";
  if (!(dimension in DIMENSION_BLOB)) {
    return json({ error: "invalid dimension" }, 400);
  }
  const range = parseRange(url.searchParams.get("range"));
  const limit = parseLimit(url.searchParams.get("limit"));
  let shortCode: string | null;
  try {
    shortCode = parseShortCode(url.searchParams.get("short_code"));
  } catch {
    return json({ error: "invalid short_code" }, 400);
  }

  let items: { label: string; clicks: number }[];
  if (isAEQueryConfigured(env)) {
    const rows = await queryAE(
      env,
      buildBreakdownAESQL({ dimension, range, shortCode, limit }),
    );
    items = rows.map((r) => ({
      label: String(r.label ?? ""),
      clicks: Math.round(num(r.clicks)),
    }));
  } else {
    items = await d1Breakdown(
      env.DB,
      dimension,
      range,
      shortCode,
      limit,
      nowMs,
    );
  }

  const total = items.reduce((sum, i) => sum + i.clicks, 0);
  const withShare = items.map((i) => ({
    ...i,
    share: total > 0 ? i.clicks / total : 0,
  }));
  return json({ dimension, range, total, items: withShare });
}

interface LinkRowLite {
  short_code: string;
  target_url: string;
  campaign: string | null;
  channel: string | null;
  created_at: number;
  archived: number;
}

/** GET /api/links?range=&limit=&channel= — link inventory + per-link rollups. */
export async function handleLinksList(
  request: Request,
  env: StatsEnv,
  nowMs: number = Date.now(),
): Promise<Response> {
  const url = new URL(request.url);
  const range = parseRange(url.searchParams.get("range"));
  const limit = parseLimit(url.searchParams.get("limit"), 100);
  // Optional channel scope: a consumer (e.g. Folio, channel="folio") asks for only
  // its own links, so the LIMIT window covers its links rather than the whole shared
  // instance — otherwise its older links fall outside the newest-N cutoff and silently
  // lose stats. Bound param → injection-safe.
  const channel = url.searchParams.get("channel");

  const { results: links } = await (channel
    ? env.DB.prepare(
        "SELECT short_code, target_url, campaign, channel, created_at, archived FROM links WHERE archived = 0 AND channel = ? ORDER BY created_at DESC LIMIT ?",
      ).bind(channel, limit)
    : env.DB.prepare(
        "SELECT short_code, target_url, campaign, channel, created_at, archived FROM links WHERE archived = 0 ORDER BY created_at DESC LIMIT ?",
      ).bind(limit)
  ).all<LinkRowLite>();

  // Per-link click counts for the window (AE preferred, else D1).
  const counts = new Map<string, number>();
  if (isAEQueryConfigured(env)) {
    const rows = await queryAE(env, buildTopLinksAESQL(range, 1000));
    for (const r of rows) {
      counts.set(String(r.short_code ?? ""), Math.round(num(r.clicks)));
    }
  } else {
    const sinceMs = nowMs - RANGES[range].ms;
    const { results } = await env.DB.prepare(
      "SELECT short_code, COUNT(*) AS clicks FROM clicks WHERE created_at >= ? GROUP BY short_code",
    )
      .bind(sinceMs)
      .all<{ short_code: string; clicks: number }>();
    for (const r of results) counts.set(r.short_code, num(r.clicks));
  }

  // All-time per-link rollups for the attribution moat (the click→signup→revenue
  // join, grouped by short_code). Always D1 — signups/conversions live only in the
  // ledger, never in Analytics Engine. Lets a downstream surface (e.g. Folio) show
  // *which link earned a paying customer*, not just clicks.
  const totals = await perLinkRollups(env.DB);

  const origin = url.origin;
  const out = links.map((l) => {
    const roll = totals.get(l.short_code);
    return {
      short_code: l.short_code,
      short_url: `${origin}/${l.short_code}`,
      target_url: l.target_url,
      target_host: hostOf(l.target_url),
      campaign: l.campaign,
      channel: l.channel,
      created_at: l.created_at,
      archived: l.archived,
      clicks: counts.get(l.short_code) ?? 0,
      total_clicks: roll?.total_clicks ?? 0,
      signups: roll?.signups ?? 0,
      conversions: roll?.conversions ?? 0,
      revenue: roll?.revenue ?? 0,
      first_revenue_at: roll?.first_revenue_at ?? null,
    };
  });
  return json({ range, links: out });
}

/** Per-link lifetime rollup row (the click→signup→revenue join). */
export interface LinkRollup {
  total_clicks: number;
  signups: number;
  conversions: number;
  /** Sum of paid conversion amounts, in the stored minor units (matches campaigns). */
  revenue: number;
  first_revenue_at: number | null;
}

/**
 * All-time signups + paid conversions + revenue per short_code, joined through the
 * clicks ledger. One pass each over identities⋈clicks and conversions⋈clicks.
 */
export async function perLinkRollups(
  db: D1Database,
): Promise<Map<string, LinkRollup>> {
  const [clickTotals, signups, conversions] = await Promise.all([
    db
      .prepare(
        "SELECT short_code, COUNT(*) AS n FROM clicks GROUP BY short_code",
      )
      .all<{ short_code: string; n: number }>(),
    db
      .prepare(
        `SELECT c.short_code AS short_code, COUNT(DISTINCT idn.user_id) AS n
         FROM identities idn JOIN clicks c ON idn.click_id = c.click_id
         WHERE c.short_code IS NOT NULL
         GROUP BY c.short_code`,
      )
      .all<{ short_code: string; n: number }>(),
    db
      .prepare(
        `SELECT c.short_code AS short_code,
           SUM(CASE WHEN conv.status = 'paid' THEN 1 ELSE 0 END) AS conversions,
           SUM(CASE WHEN conv.status = 'paid' THEN conv.amount ELSE 0 END) AS revenue,
           MIN(CASE WHEN conv.status = 'paid' THEN conv.created_at ELSE NULL END) AS first_revenue_at
         FROM conversions conv JOIN clicks c ON conv.click_id = c.click_id
         WHERE c.short_code IS NOT NULL
         GROUP BY c.short_code`,
      )
      .all<{
        short_code: string;
        conversions: number;
        revenue: number;
        first_revenue_at: number | null;
      }>(),
  ]);

  const map = new Map<string, LinkRollup>();
  const ensure = (code: string): LinkRollup => {
    let row = map.get(code);
    if (!row) {
      row = {
        total_clicks: 0,
        signups: 0,
        conversions: 0,
        revenue: 0,
        first_revenue_at: null,
      };
      map.set(code, row);
    }
    return row;
  };
  for (const r of clickTotals.results)
    ensure(r.short_code).total_clicks = num(r.n);
  for (const r of signups.results) ensure(r.short_code).signups = num(r.n);
  for (const r of conversions.results) {
    const row = ensure(r.short_code);
    row.conversions = num(r.conversions);
    row.revenue = num(r.revenue);
    row.first_revenue_at =
      typeof r.first_revenue_at === "number" ? r.first_revenue_at : null;
  }
  return map;
}

function hostOf(value: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

// --- D1 fallback queries ----------------------------------------------------

async function d1Timeseries(
  db: D1Database,
  range: Range,
  interval: Interval,
  shortCode: string | null,
  nowMs: number,
): Promise<{ t: number; clicks: number }[]> {
  const bucketMs = INTERVAL_SECONDS[interval] * 1000;
  const sinceMs = nowMs - RANGES[range].ms;
  const scFilter = shortCode ? " AND short_code = ?" : "";
  const stmt = db
    .prepare(
      `SELECT (created_at / ${bucketMs}) * ${bucketMs} AS t_ms, COUNT(*) AS clicks ` +
        `FROM clicks WHERE created_at >= ?${scFilter} ` +
        `GROUP BY t_ms ORDER BY t_ms`,
    )
    .bind(...(shortCode ? [sinceMs, shortCode] : [sinceMs]));
  const { results } = await stmt.all<{ t_ms: number; clicks: number }>();
  return results.map((r) => ({
    t: Math.floor(num(r.t_ms) / 1000),
    clicks: num(r.clicks),
  }));
}

async function d1Breakdown(
  db: D1Database,
  dimension: string,
  range: Range,
  shortCode: string | null,
  limit: number,
  nowMs: number,
): Promise<{ label: string; clicks: number }[]> {
  const col = DIMENSION_D1[dimension];
  if (!col) return [];
  const sinceMs = nowMs - RANGES[range].ms;
  const scFilter = shortCode ? " AND short_code = ?" : "";
  const binds = shortCode ? [sinceMs, shortCode] : [sinceMs];

  // `dest` is stored as the full target_url in D1, but the AE path groups by host
  // (blob7 = destination host). Collapse URLs → host in JS so both backends return
  // the same host-granular labels (and the favicon lookups resolve).
  if (dimension === "dest") {
    const { results } = await db
      .prepare(
        "SELECT target_url AS url, COUNT(*) AS clicks FROM clicks " +
          `WHERE created_at >= ? AND target_url IS NOT NULL AND target_url != ''${scFilter} ` +
          "GROUP BY url",
      )
      .bind(...binds)
      .all<{ url: string; clicks: number }>();
    const byHost = new Map<string, number>();
    for (const r of results) {
      const host = hostOf(r.url) ?? r.url;
      byHost.set(host, (byHost.get(host) ?? 0) + num(r.clicks));
    }
    return [...byHost.entries()]
      .map(([label, clicks]) => ({ label, clicks }))
      .sort((a, b) => b.clicks - a.clicks)
      .slice(0, limit);
  }

  const stmt = db
    .prepare(
      `SELECT ${col} AS label, COUNT(*) AS clicks FROM clicks ` +
        `WHERE created_at >= ? AND ${col} IS NOT NULL AND ${col} != ''${scFilter} ` +
        `GROUP BY label ORDER BY clicks DESC LIMIT ${limit}`,
    )
    .bind(...binds);
  const { results } = await stmt.all<{ label: string; clicks: number }>();
  return results.map((r) => ({
    label: String(r.label),
    clicks: num(r.clicks),
  }));
}
