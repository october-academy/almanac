// SPDX-License-Identifier: MIT
/**
 * @almanac/core — event taxonomy + click_id helpers + D1 ledger schema (SSOT).
 *
 * Main entry: includes the zod event taxonomy. Consumers that must stay zero-dep
 * (the Worker) should import from "@almanac/core/runtime" instead.
 */

export * from "./events";
export * from "./runtime";
