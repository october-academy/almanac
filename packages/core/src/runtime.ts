// SPDX-License-Identifier: MIT
/**
 * Zero-dependency runtime surface of @almanac/core.
 *
 * Everything re-exported here is pure and zod-free, so the Cloudflare Worker can
 * `import ... from "@almanac/core/runtime"` and bundle with NO third-party runtime
 * dependencies. The zod event taxonomy lives behind the main `@almanac/core` entry
 * and must never be reachable from this module.
 */
export * from "./click-id";
export * from "./posthog";
export * from "./schema";
