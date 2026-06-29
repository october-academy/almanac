// SPDX-License-Identifier: MIT
import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SCHEMA_SQL } from "./schema";

/** Apply the multi-statement DDL to an in-memory DB (split on `;`, drop comments). */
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

describe("D1 ledger schema", () => {
  test("migration file stays in sync with SCHEMA_SQL (no drift)", () => {
    const migration = readFileSync(
      join(import.meta.dir, "../migrations/0001_init.sql"),
      "utf8",
    );
    expect(migration.trim()).toBe(SCHEMA_SQL.trim());
  });

  test("schema applies cleanly and a click row round-trips", () => {
    const db = new Database(":memory:");
    applySchema(db, SCHEMA_SQL);

    const id = "11111111-1111-4111-8111-111111111111";
    db.run(
      "INSERT INTO clicks (click_id, short_code, target_url, surface, created_at) VALUES (?, ?, ?, ?, ?)",
      [id, "abc", "https://example.com/pricing", "web", 1_700_000_000_000],
    );

    const row = db
      .query(
        "SELECT click_id, surface, target_url FROM clicks WHERE click_id = ?",
      )
      .get(id) as { click_id: string; surface: string; target_url: string };

    expect(row.click_id).toBe(id);
    expect(row.surface).toBe("web");
    expect(row.target_url).toBe("https://example.com/pricing");
    db.close();
  });

  test("clicks.click_id is a PRIMARY KEY (duplicate inserts rejected)", () => {
    const db = new Database(":memory:");
    applySchema(db, SCHEMA_SQL);
    const id = "22222222-2222-4222-8222-222222222222";
    db.run("INSERT INTO clicks (click_id, created_at) VALUES (?, ?)", [id, 1]);
    expect(() =>
      db.run("INSERT INTO clicks (click_id, created_at) VALUES (?, ?)", [
        id,
        2,
      ]),
    ).toThrow();
    db.close();
  });

  test("a payment conversion joins back to a click_id", () => {
    const db = new Database(":memory:");
    applySchema(db, SCHEMA_SQL);
    const clickId = "44444444-4444-4444-8444-444444444444";
    db.run("INSERT INTO clicks (click_id, created_at) VALUES (?, ?)", [
      clickId,
      1,
    ]);
    db.run(
      "INSERT INTO identities (click_id, user_id, identified_at) VALUES (?, ?, ?)",
      [clickId, "user_9", 2],
    );
    db.run(
      "INSERT INTO conversions (id, click_id, user_id, provider, kind, amount, currency, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [
        "conv_1",
        clickId,
        "user_9",
        "polar",
        "subscription",
        9900,
        "USD",
        "paid",
        3,
      ],
    );

    const joined = db
      .query(
        `SELECT c.click_id, c.amount, c.currency
         FROM conversions c
         JOIN clicks k ON k.click_id = c.click_id
         WHERE c.click_id = ?`,
      )
      .get(clickId) as { click_id: string; amount: number; currency: string };

    expect(joined.click_id).toBe(clickId);
    expect(joined.amount).toBe(9900);
    expect(joined.currency).toBe("USD");
    db.close();
  });
});
