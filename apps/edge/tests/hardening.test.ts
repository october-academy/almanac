// SPDX-License-Identifier: MIT
/**
 * Production hardening (SPEC §16 v1.0) — mutation endpoints reject oversized bodies
 * before reading them (a cheap DoS guard; webhook/consent/link payloads are small).
 */
import { describe, expect, test } from "bun:test";
import worker from "../src/index";
import { makeCtx, makeEnv } from "./helpers";

const CID = "550e8400-e29b-41d4-a716-446655440000";

describe("request body size guard", () => {
  test("a POST declaring an oversized Content-Length → 413", async () => {
    const env = makeEnv();
    const { ctx } = makeCtx();
    const res = await worker.fetch(
      new Request("https://go.example.com/api/consent", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "content-length": String(70 * 1024), // > 64KB cap
        },
        body: JSON.stringify({ subject_id: CID, granted: true }),
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).toBe(413);
  });

  test("a normal-sized POST is not rejected by the guard", async () => {
    const env = makeEnv();
    const { ctx } = makeCtx();
    const res = await worker.fetch(
      new Request("https://go.example.com/api/consent", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ subject_id: CID, granted: true }),
      }),
      env as never,
      ctx as never,
    );
    expect(res.status).not.toBe(413);
    expect(res.status).toBe(200);
  });
});
