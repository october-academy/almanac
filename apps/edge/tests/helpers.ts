// SPDX-License-Identifier: MIT
/**
 * Test doubles for the Worker runtime: a bun:sqlite-backed D1, an in-memory KV, an
 * ExecutionContext that lets tests await `waitUntil` work, and a fetch capture for
 * asserting PostHog payloads. The D1 fake runs REAL SQL so ledger behavior is tested
 * for real, not mocked.
 */
import { Database } from "bun:sqlite";
import { SCHEMA_SQL } from "@almanac/core/runtime";

function applySchema(db: Database, sql: string): void {
  const cleaned = sql
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n");
  for (const stmt of cleaned.split(";")) {
    const trimmed = stmt.trim();
    if (trimmed) db.run(trimmed);
  }
}

export interface FakeD1 {
  prepare(sql: string): FakeStatement;
  batch(stmts: FakeStatement[]): Promise<unknown[]>;
  _db: Database;
}

interface FakeStatement {
  bind(...args: unknown[]): FakeStatement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean; meta: { changes: number } }>;
}

export function makeFakeD1(): FakeD1 {
  const db = new Database(":memory:");
  applySchema(db, SCHEMA_SQL);

  function prepare(sql: string): FakeStatement {
    let params: unknown[] = [];
    const stmt: FakeStatement = {
      bind(...args: unknown[]) {
        params = args;
        return stmt;
      },
      async first<T>() {
        return (db.query(sql).get(...(params as never[])) as T) ?? null;
      },
      async all<T>() {
        return { results: db.query(sql).all(...(params as never[])) as T[] };
      },
      async run() {
        const res = db.run(sql, ...(params as never[]));
        return { success: true, meta: { changes: res.changes } };
      },
    };
    return stmt;
  }

  return {
    prepare,
    async batch(stmts: FakeStatement[]) {
      const out: unknown[] = [];
      for (const s of stmts) out.push(await s.run());
      return out;
    },
    _db: db,
  };
}

export interface FakeKV {
  get(key: string, type?: "json" | "text"): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  _store: Map<string, string>;
}

export function makeFakeKV(): FakeKV {
  const store = new Map<string, string>();
  return {
    async get(key: string, type?: "json" | "text") {
      const value = store.get(key);
      if (value === undefined) return null;
      return type === "json" ? JSON.parse(value) : value;
    },
    async put(key: string, value: string) {
      store.set(key, value);
    },
    async delete(key: string) {
      store.delete(key);
    },
    _store: store,
  };
}

export function makeCtx() {
  const tasks: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(promise: Promise<unknown>) {
      tasks.push(promise);
    },
    passThroughOnException() {},
  };
  return {
    ctx,
    async settle() {
      await Promise.all(tasks);
    },
  };
}

export interface CapturedCall {
  url: string;
  body: string;
}

export function captureFetch() {
  const calls: CapturedCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: unknown, init?: { body?: unknown }) => {
    const url =
      typeof input === "string"
        ? input
        : ((input as { url?: string })?.url ?? String(input));
    calls.push({
      url,
      body: typeof init?.body === "string" ? init.body : "",
    });
    return new Response("{}", {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof globalThis.fetch;
  return {
    calls,
    posthogEvents() {
      return calls
        .filter((c) => c.url.includes("/i/v0/e/"))
        .map((c) => JSON.parse(c.body));
    },
    restore() {
      globalThis.fetch = original;
    },
  };
}

/** Build a fake Worker Env with sane defaults; override any field. */
export function makeEnv(overrides: Record<string, unknown> = {}) {
  return {
    DB: makeFakeD1(),
    ALMANAC_KV: makeFakeKV(),
    POSTHOG_API_KEY: "phc_test",
    POSTHOG_REGION: "us",
    API_KEY: "test-secret-key",
    IP_HASH_SALT: "test-salt",
    ...overrides,
  };
}
