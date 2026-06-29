// SPDX-License-Identifier: MIT
/**
 * Dashboard analytics endpoints. Unit tests assert the AE SQL builders are
 * sampling-correct (SUM(_sample_interval), never COUNT) and injection-safe (enum
 * mapping + validated short_code), then exercise the handlers over the D1 fallback
 * (exact counts, gap-fill, share math, link stitch) and one AE-backed path.
 */
import { describe, expect, test } from "bun:test";
import {
  buildBreakdownAESQL,
  buildTimeseriesAESQL,
  buildTopLinksAESQL,
  handleBreakdown,
  handleLinksList,
  handleTimeseries,
} from "../src/stats";
import { makeEnv } from "./helpers";

const NOW = 1_700_000_000_000; // fixed ms for deterministic time windows
const DAY = 86_400_000;

let counter = 0;
async function addClick(
  env: ReturnType<typeof makeEnv>,
  over: Record<string, unknown> = {},
): Promise<void> {
  const c = {
    click_id: `click_${counter++}`,
    short_code: "launch",
    target_url: "https://example.com/pricing",
    surface: "web",
    country: "KR",
    browser: "Chrome",
    os: "macOS",
    device_type: "desktop",
    referrer: "twitter.com",
    created_at: NOW - DAY,
    ...over,
  };
  await env.DB.prepare(
    "INSERT INTO clicks (click_id, short_code, target_url, surface, country, browser, os, device_type, referrer, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      c.click_id,
      c.short_code,
      c.target_url,
      c.surface,
      c.country,
      c.browser,
      c.os,
      c.device_type,
      c.referrer,
      c.created_at,
    )
    .run();
}

describe("AE SQL builders", () => {
  test("timeseries is sampling-correct and time-bucketed", () => {
    const sql = buildTimeseriesAESQL({
      range: "7d",
      interval: "day",
      shortCode: null,
    });
    expect(sql).toContain("SUM(double1 * _sample_interval) AS clicks");
    expect(sql).not.toContain("COUNT(");
    expect(sql).toContain("intDiv(toUInt32(timestamp), 86400) * 86400 AS t");
    expect(sql).toContain("INTERVAL '7' DAY");
    expect(sql).toContain("FROM almanac_clicks");
  });

  test("timeseries with short_code adds a quoted blob1 filter; hour bucket", () => {
    const sql = buildTimeseriesAESQL({
      range: "24h",
      interval: "hour",
      shortCode: "launch",
    });
    expect(sql).toContain("intDiv(toUInt32(timestamp), 3600) * 3600");
    expect(sql).toContain("AND blob1 = 'launch'");
  });

  test("breakdown maps the dimension to the right blob and caps LIMIT", () => {
    expect(
      buildBreakdownAESQL({
        dimension: "country",
        range: "30d",
        shortCode: null,
        limit: 20,
      }),
    ).toContain("blob2 AS label");
    expect(
      buildBreakdownAESQL({
        dimension: "browser",
        range: "30d",
        shortCode: null,
        limit: 5,
      }),
    ).toContain("blob4 AS label");
    const utm = buildBreakdownAESQL({
      dimension: "utm_campaign",
      range: "30d",
      shortCode: null,
      limit: 10,
    });
    expect(utm).toContain("blob10 AS label");
    expect(utm).toContain("blob10 != ''");
    expect(utm).toContain("LIMIT 10");
  });

  test("an unknown dimension throws (rejected before any SQL runs)", () => {
    expect(() =>
      buildBreakdownAESQL({
        dimension: "evil; DROP TABLE",
        range: "7d",
        shortCode: null,
        limit: 10,
      }),
    ).toThrow();
  });

  test("top-links groups by blob1", () => {
    expect(buildTopLinksAESQL("90d", 50)).toContain("blob1 AS short_code");
  });
});

describe("handleTimeseries (D1 fallback)", () => {
  test("gap-fills empty buckets and totals the window", async () => {
    const env = makeEnv();
    await addClick(env, { created_at: NOW - DAY });
    await addClick(env, { created_at: NOW - DAY });
    await addClick(env, { created_at: NOW - 2 * DAY });

    const res = await handleTimeseries(
      new Request(
        "https://go.example.com/api/stats/timeseries?range=7d&interval=day",
      ),
      env as never,
      NOW,
    );
    const body = (await res.json()) as {
      total: number;
      series: { t: number; clicks: number }[];
    };
    expect(body.total).toBe(3);
    expect(body.series.length).toBeGreaterThanOrEqual(7); // continuous buckets
    expect(body.series.every((p) => typeof p.t === "number")).toBe(true);
  });

  test("rejects an invalid short_code with 400", async () => {
    const env = makeEnv();
    const res = await handleTimeseries(
      new Request(
        "https://go.example.com/api/stats/timeseries?short_code=bad%20code",
      ),
      env as never,
      NOW,
    );
    expect(res.status).toBe(400);
  });
});

describe("handleBreakdown (D1 fallback)", () => {
  test("aggregates by dimension with share, sorted desc", async () => {
    const env = makeEnv();
    await addClick(env, { country: "KR" });
    await addClick(env, { country: "KR" });
    await addClick(env, { country: "US" });

    const res = await handleBreakdown(
      new Request(
        "https://go.example.com/api/stats/breakdown?dimension=country&range=7d",
      ),
      env as never,
      NOW,
    );
    const body = (await res.json()) as {
      total: number;
      items: { label: string; clicks: number; share: number }[];
    };
    expect(body.total).toBe(3);
    expect(body.items[0]).toEqual({
      label: "KR",
      clicks: 2,
      share: 2 / 3,
    });
    expect(body.items[1]?.label).toBe("US");
  });

  test("invalid dimension → 400 before any query", async () => {
    const env = makeEnv();
    const res = await handleBreakdown(
      new Request(
        "https://go.example.com/api/stats/breakdown?dimension=ip&range=7d",
      ),
      env as never,
      NOW,
    );
    expect(res.status).toBe(400);
  });
});

describe("handleLinksList", () => {
  test("lists links with per-window click counts (D1 fallback) + short_url", async () => {
    const env = makeEnv();
    await env.DB.prepare(
      "INSERT INTO links (short_code, target_url, campaign, channel, created_at, archived) VALUES (?, ?, ?, ?, ?, 0)",
    )
      .bind(
        "launch",
        "https://example.com/pricing",
        "spring",
        "newsletter",
        NOW,
      )
      .run();
    await addClick(env, { short_code: "launch", created_at: NOW - DAY });
    await addClick(env, { short_code: "launch", created_at: NOW - DAY });

    const res = await handleLinksList(
      new Request("https://go.example.com/api/links?range=30d"),
      env as never,
      NOW,
    );
    const body = (await res.json()) as {
      links: {
        short_code: string;
        short_url: string;
        clicks: number;
        target_host: string;
        campaign: string;
      }[];
    };
    const launch = body.links.find((l) => l.short_code === "launch");
    expect(launch?.clicks).toBe(2);
    expect(launch?.short_url).toBe("https://go.example.com/launch");
    expect(launch?.target_host).toBe("example.com");
    expect(launch?.campaign).toBe("spring");
  });

  test("includes lifetime per-link signups + conversions + revenue (the moat join)", async () => {
    const env = makeEnv();
    await env.DB.prepare(
      "INSERT INTO links (short_code, target_url, campaign, channel, created_at, archived) VALUES (?, ?, ?, ?, ?, 0)",
    )
      .bind("earner", "https://shop.example.com/buy", null, "folio", NOW)
      .run();
    // One click that becomes a signup and a paid conversion.
    await addClick(env, {
      short_code: "earner",
      click_id: "ck_earn",
      created_at: NOW - 2 * DAY,
    });
    await addClick(env, {
      short_code: "earner",
      click_id: "ck_browse",
      created_at: NOW - DAY,
    });
    await env.DB.prepare(
      "INSERT INTO identities (click_id, user_id, surface, identified_at) VALUES (?, ?, ?, ?)",
    )
      .bind("ck_earn", "user_1", "web", NOW - DAY)
      .run();
    await env.DB.prepare(
      "INSERT INTO conversions (id, click_id, user_id, provider, kind, amount, currency, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(
        "conv_1",
        "ck_earn",
        "user_1",
        "stripe",
        "payment",
        4900,
        "usd",
        "paid",
        NOW - 3600_000,
      )
      .run();

    const res = await handleLinksList(
      new Request("https://go.example.com/api/links?range=7d"),
      env as never,
      NOW,
    );
    const body = (await res.json()) as {
      links: Array<{
        short_code: string;
        total_clicks: number;
        signups: number;
        conversions: number;
        revenue: number;
        first_revenue_at: number | null;
      }>;
    };
    const earner = body.links.find((l) => l.short_code === "earner");
    expect(earner?.total_clicks).toBe(2);
    expect(earner?.signups).toBe(1);
    expect(earner?.conversions).toBe(1);
    expect(earner?.revenue).toBe(4900);
    expect(earner?.first_revenue_at).toBe(NOW - 3600_000);
  });

  test("channel filter scopes the inventory to one consumer's links", async () => {
    const env = makeEnv();
    for (const [code, channel] of [
      ["fa", "folio"],
      ["fb", "folio"],
      ["nl", "newsletter"],
    ] as const) {
      await env.DB.prepare(
        "INSERT INTO links (short_code, target_url, channel, created_at, archived) VALUES (?, ?, ?, ?, 0)",
      )
        .bind(code, "https://example.com/x", channel, NOW)
        .run();
    }
    const res = await handleLinksList(
      new Request("https://go.example.com/api/links?range=7d&channel=folio"),
      env as never,
      NOW,
    );
    const body = (await res.json()) as {
      links: Array<{ short_code: string; channel: string }>;
    };
    expect(body.links.map((l) => l.short_code).sort()).toEqual(["fa", "fb"]);
    expect(body.links.every((l) => l.channel === "folio")).toBe(true);
  });
});

describe("handleBreakdown (Analytics Engine path)", () => {
  test("queries AE and shapes items with share when configured", async () => {
    const env = makeEnv({
      CF_ACCOUNT_ID: "acc",
      CF_AE_API_TOKEN: "tok",
    });
    const original = globalThis.fetch;
    let sentSql = "";
    globalThis.fetch = (async (_url: string, init: RequestInit) => {
      sentSql = String(init.body);
      return new Response(
        JSON.stringify({
          meta: [],
          data: [
            { label: "KR", clicks: 30 },
            { label: "US", clicks: 10 },
          ],
          rows: 2,
        }),
      );
    }) as typeof globalThis.fetch;
    try {
      const res = await handleBreakdown(
        new Request(
          "https://go.example.com/api/stats/breakdown?dimension=country&range=7d",
        ),
        env as never,
        NOW,
      );
      const body = (await res.json()) as {
        total: number;
        items: { label: string; clicks: number; share: number }[];
      };
      expect(sentSql).toContain("SUM(double1 * _sample_interval)");
      expect(body.total).toBe(40);
      expect(body.items[0]).toEqual({ label: "KR", clicks: 30, share: 0.75 });
    } finally {
      globalThis.fetch = original;
    }
  });
});
