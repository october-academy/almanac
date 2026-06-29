// SPDX-License-Identifier: MIT
/**
 * Link store — D1 `links` is the source of truth; KV is a read-through hot cache for
 * the redirect path. The shortener serves organic/owned channels only (ads point at
 * the landing domain directly — SPEC §2), so destinations are constrained by an
 * optional host allowlist plus always-on structural safety checks.
 */
import type { LinkRow } from "./almanac-core/runtime";

export interface LinkStore {
  DB: D1Database;
  ALMANAC_KV: KVNamespace;
}

/** Subset cached in KV / returned to the redirect path. */
export interface CachedLink {
  target_url: string;
  og_title: string | null;
  og_description: string | null;
  og_image_url: string | null;
}

export interface LinkInput {
  shortCode: string;
  targetUrl: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImageUrl?: string;
  campaign?: string;
  channel?: string;
  ownerId?: string;
}

const KV_PREFIX = "link:";

/** 3–30 chars, lowercase alnum + hyphen, no leading/trailing hyphen. */
export const SHORT_CODE_RE = /^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$/i;

/** Free/abused TLDs heavily used for phishing & malware. */
const ABUSIVE_TLDS = new Set(["tk", "ml", "ga", "cf", "gq", "zip", "mov"]);

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /\.localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^metadata$/i,
];

function isRawIpHost(hostname: string): boolean {
  const host = hostname.replace(/^\[/, "").replace(/\]$/, "");
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) return true;
  if (host.includes(":")) return true;
  return false;
}

/** Parse the comma-separated LINK_HOST_ALLOWLIST env value into host suffixes. */
export function parseAllowlist(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((h) =>
      h
        .trim()
        .toLowerCase()
        .replace(/^\.+|\.+$/g, ""),
    )
    .filter(Boolean);
}

/** Suffix match with a dot guard so "evil-example.com" doesn't match "example.com". */
export function isAllowedHost(hostname: string, allowlist: string[]): boolean {
  if (allowlist.length === 0) return true; // unconfigured → no host restriction
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  return allowlist.some(
    (suffix) => host === suffix || host.endsWith(`.${suffix}`),
  );
}

export interface TargetValidation {
  ok: boolean;
  error?: string;
}

/**
 * Validate a destination before storing it. Structural checks are always on;
 * the host allowlist is enforced only when configured (`allowlist` non-empty).
 */
export function validateTargetUrl(
  input: unknown,
  allowlist: string[] = [],
): TargetValidation {
  if (typeof input !== "string" || !input.trim()) {
    return { ok: false, error: "targetUrl is required" };
  }
  const raw = input.trim();
  if (raw.length > 2048) {
    return { ok: false, error: "targetUrl too long (max 2048)" };
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, error: "targetUrl is not a valid URL" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "targetUrl must be http(s)" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "credentialed URLs are not allowed" };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!hostname) {
    return { ok: false, error: "targetUrl has no host" };
  }
  if (isRawIpHost(hostname)) {
    return { ok: false, error: "raw IP destinations are not allowed" };
  }
  if (PRIVATE_HOST_PATTERNS.some((p) => p.test(hostname))) {
    return { ok: false, error: "private/local hosts are not allowed" };
  }
  const tld = hostname.split(".").pop() ?? "";
  if (ABUSIVE_TLDS.has(tld)) {
    return { ok: false, error: `disallowed TLD (.${tld})` };
  }
  if (!isAllowedHost(hostname, allowlist)) {
    return { ok: false, error: `host not in LINK_HOST_ALLOWLIST: ${hostname}` };
  }

  return { ok: true };
}

function toCached(row: LinkRow): CachedLink {
  return {
    target_url: row.target_url,
    og_title: row.og_title,
    og_description: row.og_description,
    og_image_url: row.og_image_url,
  };
}

/** Read a link: KV cache first, then D1 (populating the cache on a miss). */
export async function getLink(
  store: LinkStore,
  shortCode: string,
): Promise<CachedLink | null> {
  const cached = await store.ALMANAC_KV.get(`${KV_PREFIX}${shortCode}`, "json");
  if (cached) return cached as CachedLink;

  const row = await store.DB.prepare(
    "SELECT target_url, og_title, og_description, og_image_url FROM links WHERE short_code = ? AND archived = 0",
  )
    .bind(shortCode)
    .first<LinkRow>();
  if (!row) return null;

  const value = toCached(row);
  await store.ALMANAC_KV.put(`${KV_PREFIX}${shortCode}`, JSON.stringify(value));
  return value;
}

export type CreateLinkResult =
  | { ok: true; shortCode: string }
  | { ok: false; error: string; status: number };

/** Max length for stored OG title/description (rendered into bot meta tags). */
const OG_TEXT_MAX = 300;

/** True for a plain, credential-free http(s) URL — used to vet og_image_url. */
function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

/** Create a link in D1 and warm the KV cache. */
export async function createLink(
  store: LinkStore,
  input: LinkInput,
  allowlist: string[] = [],
): Promise<CreateLinkResult> {
  if (!SHORT_CODE_RE.test(input.shortCode)) {
    return { ok: false, error: "invalid shortCode format", status: 400 };
  }
  const validation = validateTargetUrl(input.targetUrl, allowlist);
  if (!validation.ok) {
    return {
      ok: false,
      error: validation.error ?? "invalid targetUrl",
      status: 400,
    };
  }

  // OG fields are rendered into bot meta tags, so vet them like any other input:
  // image must be a plain http(s) URL (no javascript:/data:/internal hosts), and
  // title/description are length-capped.
  if (input.ogImageUrl && !isHttpUrl(input.ogImageUrl)) {
    return {
      ok: false,
      error: "ogImageUrl must be an http(s) URL",
      status: 400,
    };
  }
  if (
    (input.ogTitle?.length ?? 0) > OG_TEXT_MAX ||
    (input.ogDescription?.length ?? 0) > OG_TEXT_MAX
  ) {
    return {
      ok: false,
      error: `OG text too long (max ${OG_TEXT_MAX})`,
      status: 400,
    };
  }

  const existing = await store.DB.prepare(
    "SELECT short_code FROM links WHERE short_code = ?",
  )
    .bind(input.shortCode)
    .first<{ short_code: string }>();
  if (existing) {
    return { ok: false, error: "shortCode already exists", status: 409 };
  }

  const now = Date.now();
  await store.DB.prepare(
    `INSERT INTO links (short_code, target_url, campaign, channel, owner_id, og_title, og_description, og_image_url, created_at, archived)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  )
    .bind(
      input.shortCode,
      input.targetUrl,
      input.campaign ?? null,
      input.channel ?? null,
      input.ownerId ?? null,
      input.ogTitle ?? null,
      input.ogDescription ?? null,
      input.ogImageUrl ?? null,
      now,
    )
    .run();

  await store.ALMANAC_KV.put(
    `${KV_PREFIX}${input.shortCode}`,
    JSON.stringify({
      target_url: input.targetUrl,
      og_title: input.ogTitle ?? null,
      og_description: input.ogDescription ?? null,
      og_image_url: input.ogImageUrl ?? null,
    } satisfies CachedLink),
  );

  return { ok: true, shortCode: input.shortCode };
}

/** Delete a link from D1 and evict the KV cache. Returns false if it didn't exist. */
export async function deleteLink(
  store: LinkStore,
  shortCode: string,
): Promise<boolean> {
  const result = await store.DB.prepare(
    "DELETE FROM links WHERE short_code = ?",
  )
    .bind(shortCode)
    .run();
  await store.ALMANAC_KV.delete(`${KV_PREFIX}${shortCode}`);
  return (result.meta?.changes ?? 0) > 0;
}
