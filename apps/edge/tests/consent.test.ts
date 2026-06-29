// SPDX-License-Identifier: MIT
/**
 * Consent gate (SPEC §11). POST /api/consent appends a decision; the loopback gate
 * reads the latest one (withdrawal wins) with an ad_tracking → all fallback, denied
 * by default (fail-closed).
 */
import { describe, expect, test } from "bun:test";
import worker from "../src/index";
import {
  hasAdTrackingConsent,
  hasConsent,
  insertConsent,
  latestConsent,
} from "../src/ledger";
import { makeCtx, makeEnv } from "./helpers";

const CID = "550e8400-e29b-41d4-a716-446655440000";

async function postConsent(
  env: ReturnType<typeof makeEnv>,
  body: unknown,
): Promise<Response> {
  const { ctx } = makeCtx();
  return worker.fetch(
    new Request("https://go.example.com/api/consent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    env as never,
    ctx as never,
  );
}

describe("POST /api/consent", () => {
  test("records a valid decision", async () => {
    const env = makeEnv();
    const res = await postConsent(env, {
      subject_id: CID,
      purpose: "ad_tracking",
      granted: true,
    });
    expect(res.status).toBe(200);
    const row = env.DB._db
      .query("SELECT * FROM consent_logs WHERE subject_id = ?")
      .get(CID) as Record<string, unknown>;
    expect(row.granted).toBe(1);
    expect(row.purpose).toBe("ad_tracking");
  });

  test("rejects a non-click_id subject", async () => {
    const env = makeEnv();
    const res = await postConsent(env, { subject_id: "guest", granted: true });
    expect(res.status).toBe(400);
  });

  test("rejects a non-boolean granted", async () => {
    const env = makeEnv();
    const res = await postConsent(env, { subject_id: CID, granted: "yes" });
    expect(res.status).toBe(400);
  });

  test("defaults purpose to ad_tracking", async () => {
    const env = makeEnv();
    await postConsent(env, { subject_id: CID, granted: true });
    expect(await hasAdTrackingConsent(env.DB as never, CID)).toBe(true);
  });
});

describe("consent ledger semantics", () => {
  test("no decision → null / not granted (fail-closed)", async () => {
    const env = makeEnv();
    expect(await latestConsent(env.DB as never, CID, "ad_tracking")).toBeNull();
    expect(await hasConsent(env.DB as never, CID, "ad_tracking")).toBe(false);
    expect(await hasAdTrackingConsent(env.DB as never, CID)).toBe(false);
  });

  test("the latest decision wins (withdrawal overrides grant)", async () => {
    const env = makeEnv();
    await insertConsent(env.DB as never, {
      id: "1",
      subject_id: CID,
      purpose: "ad_tracking",
      granted: 1,
      region: "KR",
      created_at: 1000,
    });
    await insertConsent(env.DB as never, {
      id: "2",
      subject_id: CID,
      purpose: "ad_tracking",
      granted: 0,
      region: "KR",
      created_at: 2000,
    });
    expect(await hasAdTrackingConsent(env.DB as never, CID)).toBe(false);
  });

  test("ad_tracking withdrawal beats an earlier broad 'all' grant", async () => {
    const env = makeEnv();
    await insertConsent(env.DB as never, {
      id: "1",
      subject_id: CID,
      purpose: "all",
      granted: 1,
      region: "KR",
      created_at: 1000,
    });
    await insertConsent(env.DB as never, {
      id: "2",
      subject_id: CID,
      purpose: "ad_tracking",
      granted: 0,
      region: "KR",
      created_at: 2000,
    });
    // An explicit ad_tracking decision wins over the broad grant.
    expect(await hasAdTrackingConsent(env.DB as never, CID)).toBe(false);
  });

  test("'all' grant covers ad_tracking when no specific decision exists", async () => {
    const env = makeEnv();
    await insertConsent(env.DB as never, {
      id: "1",
      subject_id: CID,
      purpose: "all",
      granted: 1,
      region: "KR",
      created_at: 1000,
    });
    expect(await hasAdTrackingConsent(env.DB as never, CID)).toBe(true);
  });
});
