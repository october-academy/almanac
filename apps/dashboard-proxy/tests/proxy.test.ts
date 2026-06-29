// SPDX-License-Identifier: MIT
/**
 * Proxy auth: the key is injected ONLY for an authenticated session, and never
 * forwarded from the client. Fail-closed (503) when no DASHBOARD_TOKEN is set.
 */
import { describe, expect, test } from "bun:test";
import worker, { type Env } from "../src/index";

const ASSETS = {
  fetch: async () => new Response("spa", { status: 200 }),
} as unknown as Fetcher;

function makeEnv(over: Partial<Env> = {}): Env {
  return {
    ASSETS,
    EDGE_ORIGIN: "https://edge.example.workers.dev",
    API_KEY: "edge-secret",
    DASHBOARD_TOKEN: "admin-tok",
    ...over,
  };
}

function req(path: string, init?: RequestInit): Request {
  return new Request(`https://dash.example.com${path}`, init);
}

function sessionCookie(token = "admin-tok"): string {
  return `alm_session=${token}`;
}

describe("POST /api/session", () => {
  test("right token → 200 + HttpOnly session cookie", async () => {
    const res = await worker.fetch(
      req("/api/session", {
        method: "POST",
        body: JSON.stringify({ token: "admin-tok" }),
      }),
      makeEnv(),
    );
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("alm_session=admin-tok");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("Secure");
    expect(cookie).toContain("SameSite=Strict");
  });

  test("wrong token → 401, no cookie", async () => {
    const res = await worker.fetch(
      req("/api/session", {
        method: "POST",
        body: JSON.stringify({ token: "nope" }),
      }),
      makeEnv(),
    );
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  test("503 when DASHBOARD_TOKEN is unset (fail-closed)", async () => {
    const res = await worker.fetch(
      req("/api/session", {
        method: "POST",
        body: JSON.stringify({ token: "x" }),
      }),
      makeEnv({ DASHBOARD_TOKEN: undefined }),
    );
    expect(res.status).toBe(503);
  });
});

describe("/api/* gate", () => {
  test("no session → 401 (never reaches the edge)", async () => {
    let edgeHit = false;
    const orig = globalThis.fetch;
    globalThis.fetch = (async () => {
      edgeHit = true;
      return new Response("{}");
    }) as unknown as typeof globalThis.fetch;
    try {
      const res = await worker.fetch(req("/api/links?range=7d"), makeEnv());
      expect(res.status).toBe(401);
      expect(edgeHit).toBe(false); // key never injected, edge never called
    } finally {
      globalThis.fetch = orig;
    }
  });

  test("fail-closed 503 for /api/* when DASHBOARD_TOKEN unset", async () => {
    const res = await worker.fetch(
      req("/api/links"),
      makeEnv({ DASHBOARD_TOKEN: undefined }),
    );
    expect(res.status).toBe(503);
  });

  test("valid session → forwards to edge with x-api-key, no client cookie leaked", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const orig = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof globalThis.fetch;
    try {
      const res = await worker.fetch(
        req("/api/links?range=7d", {
          headers: { cookie: sessionCookie() },
        }),
        makeEnv(),
      );
      expect(res.status).toBe(200);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe(
        "https://edge.example.workers.dev/api/links?range=7d",
      );
      const headers = calls[0]?.init.headers as Headers;
      expect(headers.get("x-api-key")).toBe("edge-secret");
      expect(headers.get("cookie")).toBeNull(); // client cookie not forwarded
    } finally {
      globalThis.fetch = orig;
    }
  });

  test("a forged/incorrect session cookie is rejected", async () => {
    const res = await worker.fetch(
      req("/api/links", { headers: { cookie: sessionCookie("forged") } }),
      makeEnv(),
    );
    expect(res.status).toBe(401);
  });
});

describe("static assets", () => {
  test("non-/api path is served by ASSETS", async () => {
    const res = await worker.fetch(req("/"), makeEnv());
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("spa");
  });
});
