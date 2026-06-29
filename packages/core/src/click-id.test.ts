// SPDX-License-Identifier: MIT
import { describe, expect, test } from "bun:test";
import {
  coerceClickId,
  isBlockedDistinctId,
  isSafeDistinctId,
  isValidClickId,
  mintClickId,
} from "./click-id";

describe("click_id", () => {
  test("mintClickId returns a valid UUID", () => {
    const id = mintClickId();
    expect(isValidClickId(id)).toBe(true);
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });

  test("mintClickId is collision-free across 5000 mints", () => {
    const ids = new Set(Array.from({ length: 5000 }, () => mintClickId()));
    expect(ids.size).toBe(5000);
  });

  test("isValidClickId rejects non-UUIDs", () => {
    expect(isValidClickId("abc")).toBe(false);
    expect(isValidClickId("")).toBe(false);
    expect(isValidClickId(null)).toBe(false);
    expect(isValidClickId(123)).toBe(false);
    expect(isValidClickId("guest")).toBe(false);
  });

  test("PostHog-blocked distinct_ids are rejected", () => {
    for (const blocked of [
      "anonymous",
      "guest",
      "null",
      "undefined",
      "0",
      "email",
      "user_id",
      "distinct_id",
    ]) {
      expect(isBlockedDistinctId(blocked)).toBe(true);
      expect(isSafeDistinctId(blocked)).toBe(false);
    }
  });

  test("blocklist is case- and whitespace-insensitive", () => {
    expect(isBlockedDistinctId("  ANONYMOUS  ")).toBe(true);
    expect(isBlockedDistinctId("Guest")).toBe(true);
  });

  test("isSafeDistinctId requires a UUID not on the blocklist", () => {
    expect(isSafeDistinctId(mintClickId())).toBe(true);
    expect(isSafeDistinctId("guest")).toBe(false);
    expect(isSafeDistinctId("not-a-uuid")).toBe(false);
  });

  test("coerceClickId normalizes a valid id, else null", () => {
    const id = mintClickId();
    expect(coerceClickId(` ${id} `)).toBe(id);
    expect(coerceClickId("guest")).toBeNull();
    expect(coerceClickId(undefined)).toBeNull();
    expect(coerceClickId("")).toBeNull();
  });
});
