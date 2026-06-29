// SPDX-License-Identifier: MIT
/**
 * device.ts — browser / OS / device-type detection WITHOUT ua-parser-js (AGPL).
 *
 * Sources, in priority order:
 *   1. Cloudflare request headers (`cf-device-type`) — most reliable, no parsing.
 *   2. User-Agent Client Hints (`sec-ch-ua-*`) — structured, privacy-preserving.
 *   3. A small User-Agent regex fallback for older clients.
 *
 * Pure: takes a header getter, returns plain strings. Easy to unit test and free of
 * any runtime dependency, so the bundled Worker stays MIT-clean and zero-dep.
 */

export interface DeviceInfo {
  /** e.g. "Chrome", "Safari", "Firefox", "Edge"; "" when unknown. */
  browser: string;
  /** e.g. "Windows", "macOS", "iOS", "Android", "Linux"; "" when unknown. */
  os: string;
  deviceType: "mobile" | "tablet" | "desktop";
}

/** Minimal structural type so tests can pass a plain object instead of Headers. */
export interface HeaderSource {
  get(name: string): string | null;
}

function stripQuotes(value: string): string {
  return value.replace(/^["']|["']$/g, "").trim();
}

/** Detect browser from UA string, falling back to the sec-ch-ua brand list. */
export function detectBrowser(ua: string, secChUa?: string | null): string {
  // Order matters: more specific engines first (Edge/Opera spoof Chrome's token).
  if (/\bEdg(?:e|A|iOS)?\//.test(ua)) return "Edge";
  if (/\bOPR\/|\bOpera\b/.test(ua)) return "Opera";
  if (/SamsungBrowser\//.test(ua)) return "Samsung Internet";
  if (/\b(?:Firefox|FxiOS)\//.test(ua)) return "Firefox";
  if (/\b(?:Chrome|CriOS|Chromium)\//.test(ua)) return "Chrome";
  // Safari has no "Chrome" token but does carry "Version/x Safari/y".
  if (/Version\/[\d.]+ (?:Mobile\/\w+ )?Safari\//.test(ua)) return "Safari";
  if (/Safari\//.test(ua) && !/Chrome|Chromium/.test(ua)) return "Safari";

  // Fall back to Client Hints brand list (ignore the GREASE "Not?A_Brand" entries).
  if (secChUa) {
    const brand = secChUa
      .split(",")
      .map((part) => stripQuotes(part.split(";")[0] ?? ""))
      .find((name) => name && !/not.*a.*brand/i.test(name));
    if (brand) {
      if (/edge/i.test(brand)) return "Edge";
      if (/chromium|google chrome/i.test(brand)) return "Chrome";
      return brand;
    }
  }
  return "";
}

/** Detect OS from the sec-ch-ua-platform hint, falling back to the UA string. */
export function detectOs(ua: string, secChUaPlatform?: string | null): string {
  if (secChUaPlatform) {
    const platform = stripQuotes(secChUaPlatform);
    if (platform && platform.toLowerCase() !== "unknown") return platform;
  }
  if (/iPhone|iPad|iPod/.test(ua)) return "iOS";
  if (/Android/.test(ua)) return "Android";
  if (/Windows NT/.test(ua)) return "Windows";
  if (/Mac OS X|Macintosh/.test(ua)) return "macOS";
  if (/CrOS/.test(ua)) return "Chrome OS";
  if (/Linux/.test(ua)) return "Linux";
  return "";
}

/** Detect device type, preferring Cloudflare's classification, then hints, then UA. */
export function detectDeviceType(
  ua: string,
  cfDeviceType?: string | null,
  secChUaMobile?: string | null,
): DeviceInfo["deviceType"] {
  if (cfDeviceType) {
    const normalized = cfDeviceType.toLowerCase();
    if (normalized === "mobile") return "mobile";
    if (normalized === "tablet") return "tablet";
    if (normalized === "desktop") return "desktop";
  }
  if (/iPad|Tablet|PlayBook|Silk/.test(ua)) return "tablet";
  if (/Android/.test(ua) && !/Mobile/.test(ua)) return "tablet";
  if (secChUaMobile === "?1") return "mobile";
  if (/Mobi|iPhone|iPod|Windows Phone|IEMobile/.test(ua)) return "mobile";
  if (/Android.*Mobile/.test(ua)) return "mobile";
  return "desktop";
}

/** Parse a request's headers into normalized device info for the click row. */
export function parseDevice(headers: HeaderSource): DeviceInfo {
  const ua = headers.get("user-agent") ?? "";
  return {
    browser: detectBrowser(ua, headers.get("sec-ch-ua")),
    os: detectOs(ua, headers.get("sec-ch-ua-platform")),
    deviceType: detectDeviceType(
      ua,
      headers.get("cf-device-type"),
      headers.get("sec-ch-ua-mobile"),
    ),
  };
}
