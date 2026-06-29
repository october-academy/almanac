/**
 * Edge privacy helpers (SPEC §11). The redirect happens before any consent UI, so
 * we never store a raw IP: it is salted-SHA-256-hashed and truncated at the edge,
 * and only a coarse country code is kept. fbclid/gclid live in the first-party D1
 * row + cookie, never in the PostHog click event, until consent (v0.3 connectors).
 */

/**
 * Salted, truncated, non-reversible IP hash for de-duplication/analytics only.
 * Returns null when no IP is present. 64-bit hex is ample for indie-scale dedup
 * while being infeasible to reverse to the original address.
 */
export async function hashIp(
  ip: string | null | undefined,
  salt = "almanac",
): Promise<string | null> {
  if (!ip) return null;
  const data = new TextEncoder().encode(`${salt}:${ip}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return hex.slice(0, 16);
}

/** Coarse, non-identifying country code from Cloudflare (never lat/long). */
export function coarseCountry(headers: {
  get(name: string): string | null;
}): string | null {
  const country = headers.get("cf-ipcountry");
  if (!country || country === "XX" || country === "T1") return null;
  return country.toUpperCase();
}
