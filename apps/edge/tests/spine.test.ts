// SPDX-License-Identifier: MIT
/**
 * The v0.1 spine, end-to-end:
 *   click → 302 redirect → D1 click row → personless PostHog `click` → signup
 *   `$identify` merges the click_id into the user.
 *
 * Proves "attribution integrity" from the Definition of Done: a click with
 * click_id = X produces a D1 row + a PostHog event keyed on X, and a later
 * `$identify { $anon_distinct_id: X }` resolves to that same X.
 */
import { describe, expect, test } from "bun:test";
import { buildIdentifyEvent, readClickIdFromUrl } from "@almanac/core/runtime";
import worker from "../src/index";
import { createLink, type LinkStore } from "../src/links";
import { captureFetch, makeCtx, makeEnv } from "./helpers";

const CHROME =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

async function seed(env: ReturnType<typeof makeEnv>) {
  const store: LinkStore = {
    DB: env.DB as never,
    ALMANAC_KV: env.ALMANAC_KV as never,
  };
  await createLink(store, {
    shortCode: "launch",
    targetUrl: "https://example.com/pricing",
  });
}

describe("attribution spine", () => {
  test("click → redirect carries click_id + forwards utm, sets cookie", async () => {
    const env = makeEnv();
    await seed(env);
    const fetchCap = captureFetch();
    const { ctx, settle } = makeCtx();

    const res = await worker.fetch(
      new Request(
        "https://go.example.com/launch?utm_source=newsletter&utm_campaign=spring&gclid=abc123",
        {
          headers: {
            "user-agent": CHROME,
            "cf-connecting-ip": "1.2.3.4",
            "cf-ipcountry": "KR",
          },
        },
      ),
      env as never,
      ctx as never,
    );

    expect(res.status).toBe(302);
    const location = res.headers.get("location");
    expect(location).toBeTruthy();
    const dest = new URL(location as string);
    expect(`${dest.origin}${dest.pathname}`).toBe(
      "https://example.com/pricing",
    );
    expect(dest.searchParams.get("utm_source")).toBe("newsletter");
    expect(dest.searchParams.get("gclid")).toBe("abc123");

    const clickId = dest.searchParams.get("almanac_cid");
    expect(clickId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(readClickIdFromUrl(location as string)).toBe(clickId);

    const cookie = res.headers.get("set-cookie");
    expect(cookie).toContain(`almanac_cid=${clickId}`);
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Secure");

    fetchCap.restore();
    await settle();
  });

  test("background: D1 click row written, PostHog click is personless + consent-safe", async () => {
    const env = makeEnv();
    await seed(env);
    const fetchCap = captureFetch();
    const { ctx, settle } = makeCtx();

    const res = await worker.fetch(
      new Request(
        "https://go.example.com/launch?utm_source=newsletter&gclid=abc123",
        {
          headers: {
            "user-agent": CHROME,
            "cf-connecting-ip": "1.2.3.4",
            "cf-ipcountry": "KR",
          },
        },
      ),
      env as never,
      ctx as never,
    );
    const clickId = new URL(
      res.headers.get("location") as string,
    ).searchParams.get("almanac_cid") as string;

    await settle();

    // D1 ledger row (first-party storage keeps gclid + hashed IP).
    const row = env.DB._db
      .query("SELECT * FROM clicks WHERE click_id = ?")
      .get(clickId) as Record<string, unknown>;
    expect(row).toBeTruthy();
    expect(row.short_code).toBe("launch");
    expect(row.surface).toBe("web");
    expect(row.utm_source).toBe("newsletter");
    expect(row.gclid).toBe("abc123");
    expect(row.country).toBe("KR");
    expect(row.browser).toBe("Chrome");
    expect(row.os).toBe("macOS");
    expect(row.ip_hash).toBeTruthy();
    expect(row.ip_hash).not.toBe("1.2.3.4"); // hashed, never raw

    // PostHog click: personless, keyed on click_id, NO gclid/IP (consent-safe).
    const events = fetchCap.posthogEvents();
    const click = events.find((e) => e.event === "click");
    expect(click).toBeTruthy();
    expect(click.distinct_id).toBe(clickId);
    expect(click.properties.$process_person_profile).toBe(false);
    expect(click.properties.utm_source).toBe("newsletter");
    expect(click.properties.gclid).toBeUndefined();
    expect(click.properties.$ip).toBeUndefined();

    fetchCap.restore();
  });

  test("signup $identify merges the click_id into the user (the join closes)", async () => {
    const env = makeEnv();
    await seed(env);
    const fetchCap = captureFetch();
    const { ctx, settle } = makeCtx();

    const res = await worker.fetch(
      new Request("https://go.example.com/launch", {
        headers: { "user-agent": CHROME },
      }),
      env as never,
      ctx as never,
    );
    const clickId = new URL(
      res.headers.get("location") as string,
    ).searchParams.get("almanac_cid") as string;
    fetchCap.restore();
    await settle();

    // The browser SDK recovers click_id from the destination URL, then identifies.
    const identify = buildIdentifyEvent({
      apiKey: "phc_test",
      userId: "user_42",
      clickId,
    });
    expect(identify.event).toBe("$identify");
    expect(identify.distinct_id).toBe("user_42");
    expect(identify.properties.$anon_distinct_id).toBe(clickId);

    // And the same click_id is the D1 join key, so a conversion can join back.
    const row = env.DB._db
      .query("SELECT click_id FROM clicks WHERE click_id = ?")
      .get(clickId) as { click_id: string };
    expect(row.click_id).toBe(clickId);
  });

  test("an existing click_id cookie is reused, not re-minted", async () => {
    const env = makeEnv();
    await seed(env);
    const fetchCap = captureFetch();
    const { ctx, settle } = makeCtx();
    const existing = "55555555-5555-4555-8555-555555555555";

    const res = await worker.fetch(
      new Request("https://go.example.com/launch", {
        headers: { "user-agent": CHROME, cookie: `almanac_cid=${existing}` },
      }),
      env as never,
      ctx as never,
    );
    const clickId = new URL(
      res.headers.get("location") as string,
    ).searchParams.get("almanac_cid");
    expect(clickId).toBe(existing);
    fetchCap.restore();
    await settle();
  });

  test("bots get OG/redirect with NO tracking", async () => {
    const env = makeEnv();
    const store: LinkStore = {
      DB: env.DB as never,
      ALMANAC_KV: env.ALMANAC_KV as never,
    };
    await createLink(store, {
      shortCode: "social",
      targetUrl: "https://example.com/post",
      ogTitle: "Shared post",
    });
    const fetchCap = captureFetch();
    const { ctx, settle } = makeCtx();

    const res = await worker.fetch(
      new Request("https://go.example.com/social", {
        headers: { "user-agent": "Twitterbot/1.0" },
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");

    await settle();
    expect(fetchCap.posthogEvents().length).toBe(0);
    const count = env.DB._db
      .query("SELECT COUNT(*) as n FROM clicks")
      .get() as {
      n: number;
    };
    expect(count.n).toBe(0);
    fetchCap.restore();
  });

  test("unknown short code → 404", async () => {
    const env = makeEnv();
    const { ctx } = makeCtx();
    const res = await worker.fetch(
      new Request("https://go.example.com/nope", {
        headers: { "user-agent": CHROME },
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(404);
  });

  test("link CRUD requires a valid API key", async () => {
    const env = makeEnv();
    const { ctx } = makeCtx();
    const unauth = await worker.fetch(
      new Request("https://go.example.com/api/links", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          shortCode: "x",
          targetUrl: "https://example.com",
        }),
      }),
      env as never,
      ctx as never,
    );
    expect(unauth.status).toBe(401);

    const ok = await worker.fetch(
      new Request("https://go.example.com/api/links", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": "test-secret-key",
        },
        body: JSON.stringify({
          shortCode: "newlink",
          targetUrl: "https://example.com/x",
        }),
      }),
      env as never,
      ctx as never,
    );
    expect(ok.status).toBe(201);
  });

  test("a poisoned/blocked cookie is discarded and a fresh click_id is minted", async () => {
    const env = makeEnv();
    await seed(env);
    const fetchCap = captureFetch();
    const { ctx, settle } = makeCtx();

    const res = await worker.fetch(
      new Request("https://go.example.com/launch", {
        headers: { "user-agent": CHROME, cookie: "almanac_cid=guest" },
      }),
      env as never,
      ctx as never,
    );
    const clickId = new URL(
      res.headers.get("location") as string,
    ).searchParams.get("almanac_cid") as string;
    // The PostHog-blocked value "guest" must never become the id.
    expect(clickId).not.toBe("guest");
    expect(clickId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    await settle();
    const row = env.DB._db.query("SELECT click_id FROM clicks").get() as {
      click_id: string;
    };
    expect(row.click_id).toBe(clickId);
    const click = fetchCap.posthogEvents().find((e) => e.event === "click");
    expect(click?.distinct_id).toBe(clickId);
    expect(click?.distinct_id).not.toBe("guest");
    fetchCap.restore();
  });

  test("redirect re-enforces the host allowlist after it is tightened", async () => {
    const env = makeEnv({ LINK_HOST_ALLOWLIST: "trusted.com" });
    // Link to example.com was created earlier (allowed); operator later tightened
    // the allowlist to exclude it — the redirect must now 404.
    const store: LinkStore = {
      DB: env.DB as never,
      ALMANAC_KV: env.ALMANAC_KV as never,
    };
    await createLink(store, {
      shortCode: "old",
      targetUrl: "https://example.com/pricing",
    });
    const { ctx } = makeCtx();
    const res = await worker.fetch(
      new Request("https://go.example.com/old", {
        headers: { "user-agent": CHROME },
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(404);
  });

  test("ip_hash is null when IP_HASH_SALT is unset (fail-closed)", async () => {
    const env = makeEnv({ IP_HASH_SALT: undefined });
    await seed(env);
    const fetchCap = captureFetch();
    const { ctx, settle } = makeCtx();
    const res = await worker.fetch(
      new Request("https://go.example.com/launch", {
        headers: { "user-agent": CHROME, "cf-connecting-ip": "1.2.3.4" },
      }),
      env as never,
      ctx as never,
    );
    const clickId = new URL(
      res.headers.get("location") as string,
    ).searchParams.get("almanac_cid") as string;
    await settle();
    fetchCap.restore();
    const row = env.DB._db
      .query("SELECT ip_hash FROM clicks WHERE click_id = ?")
      .get(clickId) as { ip_hash: string | null };
    expect(row.ip_hash).toBeNull();
  });

  test("a D1 write failure still returns the 302 and is reported, not swallowed", async () => {
    const env = makeEnv();
    await seed(env); // warms the KV cache so getLink won't touch D1
    const fetchCap = captureFetch();
    const { ctx, settle } = makeCtx();

    // Swap in a DB whose batch (the click insert) always throws.
    const realDb = env.DB._db;
    env.DB = {
      prepare() {
        return {
          bind() {
            return this;
          },
          first: async () => null,
          all: async () => ({ results: [] }),
          run: async () => {
            throw new Error("d1 down");
          },
        };
      },
      batch: async () => {
        throw new Error("d1 down");
      },
      _db: realDb,
    } as never;

    const res = await worker.fetch(
      new Request("https://go.example.com/launch", {
        headers: { "user-agent": CHROME },
      }),
      env as never,
      ctx as never,
    );
    // The user's redirect is unaffected by the background write failure.
    expect(res.status).toBe(302);

    await settle();
    // The D1 failure is surfaced to error-tracking ($exception), not swallowed.
    const events = fetchCap.posthogEvents();
    expect(events.some((e) => e.event === "$exception")).toBe(true);
    fetchCap.restore();
  });
});
