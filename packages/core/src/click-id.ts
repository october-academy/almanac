// SPDX-License-Identifier: MIT
/**
 * click_id — the single decision that makes Almanac work.
 *
 * A `click_id` is a UUID used as BOTH:
 *   1. the D1 ledger join key (clicks.click_id), and
 *   2. the PostHog anonymous `distinct_id` for the personless `click` event.
 *
 * Later, signup fires `$identify { distinct_id: user_id, $anon_distinct_id: click_id }`,
 * which merges the anonymous click person into the identified user. For that merge
 * to be reliable the click_id must be a value PostHog never silently drops or treats
 * as anonymous — hence the UUID requirement + the blocklist guard below.
 *
 * Pure module: no third-party imports, safe to bundle into the zero-dep Worker.
 */

/**
 * distinct_id values PostHog ignores / treats as anonymous. Using any of these as
 * an identifier silently breaks attribution, so they are rejected before send.
 * Compared case-insensitively after trimming.
 */
export const BLOCKED_DISTINCT_IDS: ReadonlySet<string> = new Set([
  "",
  "0",
  "anonymous",
  "anon",
  "none",
  "null",
  "undefined",
  "nan",
  "guest",
  "distinct_id",
  "distinctid",
  "id",
  "uid",
  "user_id",
  "userid",
  "email",
  "[object object]",
  "true",
  "false",
]);

/** RFC-4122 UUID shape (any version/variant). We mint v4 but accept recovered ids. */
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Mint a fresh click_id (UUID v4) using the platform Web Crypto API. */
export function mintClickId(): string {
  return crypto.randomUUID();
}

/** True when `value` is a syntactically valid UUID string. */
export function isValidClickId(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** True when `value` is on the PostHog-blocked distinct_id list. */
export function isBlockedDistinctId(value: string): boolean {
  return BLOCKED_DISTINCT_IDS.has(value.trim().toLowerCase());
}

/**
 * A distinct_id is safe to send to PostHog iff it is a real UUID and not on the
 * blocklist. Use this as the gate before firing any personless `click` event.
 */
export function isSafeDistinctId(value: unknown): value is string {
  return isValidClickId(value) && !isBlockedDistinctId(value);
}

/**
 * Normalize an inbound click_id candidate (cookie/URL/recovered token) to a valid
 * UUID, or null when it is missing/blocked/malformed. Callers mint a fresh id when
 * this returns null.
 */
export function coerceClickId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return isSafeDistinctId(trimmed) ? trimmed : null;
}

/**
 * Query-param + cookie name Almanac uses to carry click_id across boundaries.
 * The first-party cookie is set on the shortener domain; the URL param carries the
 * id to a DIFFERENT landing domain (cookies don't cross domains), where the browser
 * SDK reads it back.
 */
export const CLICK_ID_PARAM = "almanac_cid";
export const CLICK_ID_COOKIE = "almanac_cid";

/** Extract a valid click_id from a URL's query string, or null. */
export function readClickIdFromUrl(url: string | URL): string | null {
  try {
    const parsed = typeof url === "string" ? new URL(url) : url;
    return coerceClickId(parsed.searchParams.get(CLICK_ID_PARAM));
  } catch {
    return null;
  }
}

/** Extract a valid click_id from a Cookie request-header string, or null. */
export function readClickIdFromCookie(
  cookieHeader: string | null | undefined,
): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === CLICK_ID_COOKIE) {
      return coerceClickId(decodeURIComponent(part.slice(eq + 1).trim()));
    }
  }
  return null;
}

/** Inbound ad/click identifiers forwarded from the click URL onto the destination. */
export const FORWARDED_CLICK_PARAMS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "gclid",
  "fbclid",
  "ttclid",
  "msclkid",
  "li_fat_id",
] as const;
