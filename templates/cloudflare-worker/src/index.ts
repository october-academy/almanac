// SPDX-License-Identifier: MIT
/**
 * Almanac edge Worker (Trailhead).
 *
 * The attribution spine, per request:
 *   GET /{shortCode}
 *     → look up the link (KV cache → D1)
 *     → mint/reuse a first-party click_id (UUID)
 *     → 302 to the destination, forwarding gclid/fbclid/utm_* + carrying click_id
 *     → (background) insert the D1 click row + fire the personless PostHog `click`
 *
 * Link CRUD (POST/PUT/DELETE /api/links) is API-key gated and host-allowlisted.
 * Imports ONLY from "./almanac-core/runtime" so the bundle has zero third-party deps.
 */
import {
  CLICK_ID_COOKIE,
  CLICK_ID_PARAM,
  type EventProperties,
  FORWARDED_CLICK_PARAMS,
  mintClickId,
  readClickIdFromCookie,
} from "./almanac-core/runtime";
import { writeClickDataPoint } from "./ae";
import { buildCampaignReport } from "./campaigns";
import { handleWebhook } from "./connectors";
import { handleConsent } from "./consent";
import { parseDevice } from "./device";
import { insertClick, toClickRow } from "./ledger";
import { captureWorkerException } from "./lib/error-tracking";
import {
  createLink,
  deleteLink,
  getLink,
  isAllowedHost,
  type LinkStore,
  parseAllowlist,
} from "./links";
import { sendClick } from "./posthog";
import { coarseCountry, hashIp } from "./privacy";
import { buildReceipt } from "./receipt";
import { handleBreakdown, handleLinksList, handleTimeseries } from "./stats";

export interface Env {
  DB: D1Database;
  ALMANAC_KV: KVNamespace;
  POSTHOG_API_KEY?: string;
  POSTHOG_REGION?: string;
  API_KEY?: string;
  API_KEY_PREVIOUS?: string;
  LINK_HOST_ALLOWLIST?: string;
  IP_HASH_SALT?: string;
  POLAR_WEBHOOK_SECRET?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  PADDLE_WEBHOOK_SECRET?: string;
  // Ad-platform loopback (SPEC §9) — all optional; each rail no-ops when unset.
  META_PIXEL_ID?: string;
  META_CAPI_TOKEN?: string;
  META_API_VERSION?: string;
  GOOGLE_ADS_CUSTOMER_ID?: string;
  GOOGLE_ADS_DEVELOPER_TOKEN?: string;
  GOOGLE_ADS_ACCESS_TOKEN?: string;
  GOOGLE_ADS_CONVERSION_ACTION_ID?: string;
  GOOGLE_ADS_LOGIN_CUSTOMER_ID?: string;
  GOOGLE_ADS_API_VERSION?: string;
  // Analytics Engine (Tinybird analog, SPEC §4/§12) — all optional.
  CLICK_AE?: AnalyticsEngineDataset; // write binding (rolling click telemetry)
  CF_ACCOUNT_ID?: string; // for the AE SQL query API
  CF_AE_API_TOKEN?: string; // token scoped to "Account Analytics Read"
}

const COOKIE_MAX_AGE = 60 * 60 * 24 * 90; // 90 days

/** Max accepted request body for mutation endpoints (DoS guard). */
const MAX_BODY_BYTES = 64 * 1024;

/** One-time guard so the missing-IP-salt warning isn't logged on every request. */
let warnedNoIpSalt = false;

const BOT_UA_PATTERNS = [
  /Twitterbot/i,
  /facebookexternalhit/i,
  /LinkedInBot/i,
  /Discordbot/i,
  /TelegramBot/i,
  /WhatsApp/i,
  /kakaotalk-scrap/i,
  /Slackbot/i,
  /Googlebot/i,
  /bingbot/i,
  /Pinterestbot/i,
];

function isBotRequest(request: Request): boolean {
  const ua = request.headers.get("user-agent") ?? "";
  return BOT_UA_PATTERNS.some((pattern) => pattern.test(ua));
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function buildOgHtml(link: {
  target_url: string;
  og_title: string | null;
  og_description: string | null;
  og_image_url: string | null;
}): string {
  const title = link.og_title ?? "";
  const description = link.og_description ?? "";
  const image = link.og_image_url ?? "";
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(description)}">
${image ? `<meta property="og:image" content="${escapeHtml(image)}">` : ""}
<meta property="og:url" content="${escapeHtml(link.target_url)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(description)}">
${image ? `<meta name="twitter:image" content="${escapeHtml(image)}">` : ""}
<meta http-equiv="refresh" content="0;url=${escapeHtml(link.target_url)}">
<title>${escapeHtml(title)}</title>
</head>
<body>
<p>Redirecting to <a href="${escapeHtml(link.target_url)}">${escapeHtml(link.target_url)}</a></p>
</body>
</html>`;
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Timing-safe API-key comparison. */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  if (
    typeof crypto !== "undefined" &&
    crypto.subtle &&
    "timingSafeEqual" in crypto.subtle
  ) {
    return (
      crypto.subtle as unknown as {
        timingSafeEqual(a: ArrayBuffer, b: ArrayBuffer): boolean;
      }
    ).timingSafeEqual(bufA.buffer as ArrayBuffer, bufB.buffer as ArrayBuffer);
  }
  let result = 0;
  for (let i = 0; i < bufA.length; i++) {
    result |= (bufA[i] ?? 0) ^ (bufB[i] ?? 0);
  }
  return result === 0;
}

/** Returns an error Response when the API key is missing/invalid, else null. */
function verifyApiKey(request: Request, env: Env): Response | null {
  if (!env.API_KEY) {
    console.error("[almanac] API_KEY not configured");
    return jsonResponse({ error: "server misconfigured" }, 500);
  }
  const provided =
    request.headers.get("x-api-key") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    "";
  if (!provided) return jsonResponse({ error: "unauthorized" }, 401);

  const matchesCurrent = timingSafeEqual(provided, env.API_KEY);
  const matchesPrevious = env.API_KEY_PREVIOUS
    ? timingSafeEqual(provided, env.API_KEY_PREVIOUS)
    : false;
  if (!matchesCurrent && !matchesPrevious) {
    return jsonResponse({ error: "unauthorized" }, 401);
  }
  return null;
}

function clickCookie(clickId: string): string {
  return `${CLICK_ID_COOKIE}=${clickId}; Path=/; Max-Age=${COOKIE_MAX_AGE}; SameSite=Lax; Secure`;
}

/** Forward inbound ad/utm params onto the destination and carry the click_id. */
function buildDestination(
  targetUrl: string,
  requestUrl: URL,
  clickId: string,
): string {
  const dest = new URL(targetUrl);
  for (const param of FORWARDED_CLICK_PARAMS) {
    const value = requestUrl.searchParams.get(param);
    if (value) dest.searchParams.set(param, value);
  }
  dest.searchParams.set(CLICK_ID_PARAM, clickId);
  return dest.toString();
}

function hostOf(value: string | null): string | null {
  if (!value) return null;
  try {
    return new URL(value).hostname;
  } catch {
    return null;
  }
}

function dropEmpty(props: EventProperties): EventProperties {
  const out: EventProperties = {};
  for (const [key, value] of Object.entries(props)) {
    if (value !== undefined && value !== null && value !== "") out[key] = value;
  }
  return out;
}

/** The attribution spine: GET /{shortCode}. */
async function handleRedirect(
  shortCode: string,
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const store: LinkStore = { DB: env.DB, ALMANAC_KV: env.ALMANAC_KV };
  const link = await getLink(store, shortCode);
  if (!link) return new Response("Not found", { status: 404 });

  // Re-enforce the host allowlist on every redirect, not only at create time, so a
  // link minted before LINK_HOST_ALLOWLIST was set/tightened can't keep redirecting
  // to a now-disallowed host (an empty allowlist still means "no restriction").
  const destHost = hostOf(link.target_url);
  if (
    !destHost ||
    !isAllowedHost(destHost, parseAllowlist(env.LINK_HOST_ALLOWLIST))
  ) {
    return new Response("Not found", { status: 404 });
  }

  // Bots: serve OG HTML when available, else a plain redirect; never track.
  if (isBotRequest(request)) {
    if (link.og_title || link.og_description) {
      return new Response(buildOgHtml(link), {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    return new Response(null, {
      status: 302,
      headers: { Location: link.target_url },
    });
  }

  const requestUrl = new URL(request.url);
  const clickId =
    readClickIdFromCookie(request.headers.get("cookie")) ?? mintClickId();
  const device = parseDevice(request.headers);
  const country = coarseCountry(request.headers);
  const referrerHost = hostOf(request.headers.get("referer"));
  const destination = buildDestination(link.target_url, requestUrl, clickId);

  const inbound = (name: string) => requestUrl.searchParams.get(name);

  // Consent-safe PostHog props: NO raw IP, NO gclid/fbclid (SPEC §11).
  const posthogProps = dropEmpty({
    surface: "web",
    short_code: shortCode,
    target_host: destHost ?? undefined,
    utm_source: inbound("utm_source") ?? undefined,
    utm_medium: inbound("utm_medium") ?? undefined,
    utm_campaign: inbound("utm_campaign") ?? undefined,
    utm_content: inbound("utm_content") ?? undefined,
    utm_term: inbound("utm_term") ?? undefined,
    browser: device.browser,
    os: device.os,
    device_type: device.deviceType,
    country: country ?? undefined,
    referrer_host: referrerHost ?? undefined,
  });

  ctx.waitUntil(
    (async () => {
      if (!env.IP_HASH_SALT && !warnedNoIpSalt) {
        warnedNoIpSalt = true;
        console.warn(
          "[almanac] IP_HASH_SALT is unset — ip_hash will be null (fail-closed). Set a high-entropy IP_HASH_SALT secret to store privacy-preserving IP hashes.",
        );
      }
      const ipHash = await hashIp(
        request.headers.get("cf-connecting-ip"),
        env.IP_HASH_SALT,
      );
      const row = toClickRow({
        clickId,
        shortCode,
        targetUrl: link.target_url,
        surface: "web",
        utmSource: inbound("utm_source"),
        utmMedium: inbound("utm_medium"),
        utmCampaign: inbound("utm_campaign"),
        utmContent: inbound("utm_content"),
        utmTerm: inbound("utm_term"),
        gclid: inbound("gclid"),
        fbclid: inbound("fbclid"),
        ttclid: inbound("ttclid"),
        msclkid: inbound("msclkid"),
        referrer: referrerHost,
        ipHash,
        country,
        browser: device.browser,
        os: device.os,
        deviceType: device.deviceType,
      });
      // Decouple the two writes: a D1 failure must not suppress the PostHog
      // event (and vice versa), and each is reported independently. The D1 row is
      // the source of truth (SPEC §7), so its failure is surfaced, not masked.
      const settled = await Promise.allSettled([
        insertClick(env.DB, row),
        sendClick(env, clickId, posthogProps),
        // Analytics Engine: the Tinybird-analog rolling click telemetry. Optional
        // binding — no-op when unbound. PII (clickId/ip/gclid) stays out (SPEC §11).
        // Wrapped in an async boundary so a synchronous throw becomes a rejection
        // captured by allSettled (reported under the ae_write_data_point op).
        (async () => {
          if (env.CLICK_AE) {
            writeClickDataPoint(env.CLICK_AE, {
              shortCode,
              country,
              deviceType: device.deviceType,
              browser: device.browser,
              os: device.os,
              referrer: referrerHost,
              dest: destHost,
              utmSource: inbound("utm_source"),
              utmMedium: inbound("utm_medium"),
              utmCampaign: inbound("utm_campaign"),
              utmContent: inbound("utm_content"),
              utmTerm: inbound("utm_term"),
              surface: "web",
            });
          }
        })(),
      ]);
      const ops = [
        "d1_click_insert",
        "posthog_click",
        "ae_write_data_point",
      ] as const;
      settled.forEach((result, i) => {
        if (result.status === "rejected") {
          console.error(`[redirect] ${ops[i]} failed:`, result.reason);
          captureWorkerException(env, ctx, result.reason, {
            properties: { operation: ops[i], short_code: shortCode },
          });
        }
      });
    })().catch((err) => {
      console.error("[redirect] background task failed:", err);
      captureWorkerException(env, ctx, err, {
        properties: { operation: "redirect_background", short_code: shortCode },
      });
    }),
  );

  return new Response(null, {
    status: 302,
    headers: {
      Location: destination,
      "Set-Cookie": clickCookie(clickId),
      "Cache-Control": "no-store",
    },
  });
}

async function handleCreate(request: Request, env: Env): Promise<Response> {
  const authError = verifyApiKey(request, env);
  if (authError) return authError;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return jsonResponse({ error: "invalid JSON body" }, 400);
  }

  const shortCode = typeof body.shortCode === "string" ? body.shortCode : "";
  const targetUrl = typeof body.targetUrl === "string" ? body.targetUrl : "";
  if (!shortCode || !targetUrl) {
    return jsonResponse({ error: "shortCode and targetUrl are required" }, 400);
  }

  const store: LinkStore = { DB: env.DB, ALMANAC_KV: env.ALMANAC_KV };
  const allowlist = parseAllowlist(env.LINK_HOST_ALLOWLIST);
  const result = await createLink(
    store,
    {
      shortCode,
      targetUrl,
      ogTitle: typeof body.ogTitle === "string" ? body.ogTitle : undefined,
      ogDescription:
        typeof body.ogDescription === "string" ? body.ogDescription : undefined,
      ogImageUrl:
        typeof body.ogImageUrl === "string" ? body.ogImageUrl : undefined,
      campaign: typeof body.campaign === "string" ? body.campaign : undefined,
      channel: typeof body.channel === "string" ? body.channel : undefined,
    },
    allowlist,
  );

  if (!result.ok) {
    return jsonResponse({ error: result.error }, result.status);
  }
  const shortUrl = `${new URL(request.url).origin}/${result.shortCode}`;
  return jsonResponse({ shortUrl, shortCode: result.shortCode }, 201);
}

async function handleDelete(request: Request, env: Env): Promise<Response> {
  const authError = verifyApiKey(request, env);
  if (authError) return authError;

  let body: { shortCode?: unknown };
  try {
    body = (await request.json()) as { shortCode?: unknown };
  } catch {
    return jsonResponse({ error: "invalid JSON body" }, 400);
  }
  const shortCode = typeof body.shortCode === "string" ? body.shortCode : "";
  if (!shortCode) {
    return jsonResponse({ error: "shortCode is required" }, 400);
  }

  const store: LinkStore = { DB: env.DB, ALMANAC_KV: env.ALMANAC_KV };
  const deleted = await deleteLink(store, shortCode);
  return jsonResponse({ shortCode, deleted });
}

async function handleGet(
  shortCode: string,
  request: Request,
  env: Env,
): Promise<Response> {
  const authError = verifyApiKey(request, env);
  if (authError) return authError;
  const store: LinkStore = { DB: env.DB, ALMANAC_KV: env.ALMANAC_KV };
  const link = await getLink(store, shortCode);
  if (!link) return jsonResponse({ error: "not found" }, 404);
  return jsonResponse({ shortCode, ...link });
}

/** Campaign rollups over the ledger (API-key gated, read-only). */
async function handleCampaigns(request: Request, env: Env): Promise<Response> {
  const authError = verifyApiKey(request, env);
  if (authError) return authError;
  const report = await buildCampaignReport(env.DB);
  return jsonResponse(report);
}

/** First-Harvest receipt for a click_id or user_id (API-key gated, read-only). */
async function handleReceipt(
  id: string,
  request: Request,
  env: Env,
): Promise<Response> {
  const authError = verifyApiKey(request, env);
  if (authError) return authError;
  const receipt = await buildReceipt(env.DB, id);
  return jsonResponse(receipt, receipt.found ? 200 : 404);
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<Response> {
    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const method = request.method;

      if (method === "OPTIONS") {
        return new Response(null, {
          headers: {
            "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
            "Access-Control-Allow-Headers":
              "Content-Type, x-api-key, Authorization",
          },
        });
      }

      // Hardening: cap mutation-request bodies (webhooks/consent/links are small).
      // A declared Content-Length over the limit is rejected before we read it.
      if (method === "POST" || method === "PUT") {
        const declared = Number(request.headers.get("content-length") ?? "0");
        if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
          return jsonResponse({ error: "payload too large" }, 413);
        }
      }

      if (path === "/" && method === "GET") {
        return jsonResponse({
          service: "almanac-edge",
          status: "ok",
          version: "0.1.0",
        });
      }

      if (path === "/health" && method === "GET") {
        return jsonResponse({ status: "ok" });
      }

      const webhookMatch = path.match(/^\/api\/webhooks\/([a-z0-9_-]+)$/);
      if (webhookMatch?.[1] && method === "POST") {
        return await handleWebhook(webhookMatch[1], request, env, ctx);
      }

      if (path === "/api/consent" && method === "POST") {
        return await handleConsent(request, env);
      }

      if (path === "/api/links" && method === "POST") {
        return await handleCreate(request, env);
      }
      if (path === "/api/links" && method === "DELETE") {
        return await handleDelete(request, env);
      }
      if (path === "/api/links" && method === "GET") {
        const authError = verifyApiKey(request, env);
        if (authError) return authError;
        return await handleLinksList(request, env);
      }

      const linkMatch = path.match(/^\/api\/links\/([a-zA-Z0-9_-]+)$/);
      if (linkMatch?.[1] && method === "GET") {
        return await handleGet(linkMatch[1], request, env);
      }

      if (path === "/api/campaigns" && method === "GET") {
        return await handleCampaigns(request, env);
      }

      if (path === "/api/stats/timeseries" && method === "GET") {
        const authError = verifyApiKey(request, env);
        if (authError) return authError;
        return await handleTimeseries(request, env);
      }
      if (path === "/api/stats/breakdown" && method === "GET") {
        const authError = verifyApiKey(request, env);
        if (authError) return authError;
        return await handleBreakdown(request, env);
      }

      const receiptMatch = path.match(/^\/api\/receipt\/([a-zA-Z0-9_-]+)$/);
      if (receiptMatch?.[1] && method === "GET") {
        return await handleReceipt(receiptMatch[1], request, env);
      }

      const codeMatch = path.match(/^\/([a-zA-Z0-9_-]+)$/);
      if (codeMatch?.[1] && method === "GET") {
        return await handleRedirect(codeMatch[1], request, env, ctx);
      }

      return new Response("Not found", { status: 404 });
    } catch (err) {
      console.error("[almanac] unhandled error:", err);
      captureWorkerException(env, ctx, err, {
        properties: { operation: "fetch", path: new URL(request.url).pathname },
      });
      return new Response("Internal error", { status: 500 });
    }
  },
};
