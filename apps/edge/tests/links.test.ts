// SPDX-License-Identifier: MIT
import { describe, expect, test } from "bun:test";
import {
  createLink,
  deleteLink,
  getLink,
  isAllowedHost,
  type LinkStore,
  parseAllowlist,
  validateTargetUrl,
} from "../src/links";
import { makeFakeD1, makeFakeKV } from "./helpers";

function makeStore(): LinkStore {
  return { DB: makeFakeD1() as never, ALMANAC_KV: makeFakeKV() as never };
}

describe("validateTargetUrl", () => {
  test("accepts a normal https URL", () => {
    expect(validateTargetUrl("https://example.com/pricing").ok).toBe(true);
    expect(validateTargetUrl("http://example.com").ok).toBe(true);
  });

  test("rejects non-http(s), raw IP, private host, credentials, abusive TLD", () => {
    expect(validateTargetUrl("ftp://example.com").ok).toBe(false);
    expect(validateTargetUrl("javascript:alert(1)").ok).toBe(false);
    expect(validateTargetUrl("https://1.2.3.4/x").ok).toBe(false);
    expect(validateTargetUrl("https://localhost/x").ok).toBe(false);
    expect(validateTargetUrl("https://user:pass@example.com").ok).toBe(false);
    expect(validateTargetUrl("https://phishing.tk").ok).toBe(false);
    expect(validateTargetUrl("not-a-url").ok).toBe(false);
    expect(validateTargetUrl("").ok).toBe(false);
    expect(
      validateTargetUrl(`https://example.com/${"a".repeat(2100)}`).ok,
    ).toBe(false);
  });

  test("enforces the host allowlist when configured", () => {
    const allow = ["example.com"];
    expect(validateTargetUrl("https://example.com/a", allow).ok).toBe(true);
    expect(validateTargetUrl("https://sub.example.com/a", allow).ok).toBe(true);
    expect(validateTargetUrl("https://evil.com/a", allow).ok).toBe(false);
    // dot-guard: lookalike must not match
    expect(validateTargetUrl("https://evilexample.com/a", allow).ok).toBe(
      false,
    );
  });
});

describe("allowlist parsing", () => {
  test("parseAllowlist splits, trims, lowercases, strips dots", () => {
    expect(parseAllowlist(" Example.com , .go.example.com. ")).toEqual([
      "example.com",
      "go.example.com",
    ]);
    expect(parseAllowlist(undefined)).toEqual([]);
    expect(parseAllowlist("")).toEqual([]);
  });

  test("empty allowlist allows any host", () => {
    expect(isAllowedHost("anything.com", [])).toBe(true);
  });
});

describe("link store CRUD", () => {
  test("create → get (KV cache) → delete", async () => {
    const store = makeStore();
    const created = await createLink(store, {
      shortCode: "launch",
      targetUrl: "https://example.com/pricing",
      ogTitle: "Pricing",
    });
    expect(created.ok).toBe(true);

    const link = await getLink(store, "launch");
    expect(link?.target_url).toBe("https://example.com/pricing");
    expect(link?.og_title).toBe("Pricing");

    const deleted = await deleteLink(store, "launch");
    expect(deleted).toBe(true);
    expect(await getLink(store, "launch")).toBeNull();
  });

  test("get falls back to D1 on a cold cache and re-warms it", async () => {
    const store = makeStore();
    await createLink(store, {
      shortCode: "cold",
      targetUrl: "https://example.com/cold",
    });
    // Evict the KV cache, forcing a D1 read.
    (
      store.ALMANAC_KV as unknown as { _store: Map<string, string> }
    )._store.clear();

    const link = await getLink(store, "cold");
    expect(link?.target_url).toBe("https://example.com/cold");
    // Cache should be re-warmed.
    const cached = (
      store.ALMANAC_KV as unknown as { _store: Map<string, string> }
    )._store.get("link:cold");
    expect(cached).toBeTruthy();
  });

  test("duplicate shortCode is rejected with 409", async () => {
    const store = makeStore();
    await createLink(store, {
      shortCode: "dup",
      targetUrl: "https://example.com/a",
    });
    const again = await createLink(store, {
      shortCode: "dup",
      targetUrl: "https://example.com/b",
    });
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.status).toBe(409);
  });

  test("invalid shortCode format is rejected", async () => {
    const store = makeStore();
    const result = await createLink(store, {
      shortCode: "no",
      targetUrl: "https://example.com",
    });
    expect(result.ok).toBe(false);
  });
});
