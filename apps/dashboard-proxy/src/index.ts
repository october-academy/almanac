// SPDX-License-Identifier: MIT
/**
 * Almanac dashboard host: serves the SPA static assets and proxies /api/* to the
 * edge Worker with the API key injected server-side. The edge API key NEVER reaches
 * the browser.
 *
 * AUTH (required): the proxy is a confused-deputy if it injects the trusted key for
 * anonymous callers, so /api/* is gated behind an admin session. The operator sets
 * `DASHBOARD_TOKEN`; a visitor exchanges it at POST /api/session for an HttpOnly
 * session cookie; only then does the proxy attach the edge key and forward. When
 * `DASHBOARD_TOKEN` is unset the data API is fail-closed (503) — never open. (For
 * multi-user, additionally front this Worker with Cloudflare Access.)
 */

export interface Env {
  ASSETS: Fetcher;
  EDGE_ORIGIN?: string;
  API_KEY?: string;
  DASHBOARD_TOKEN?: string;
}

const SESSION_COOKIE = "alm_session";
const SESSION_MAX_AGE = 60 * 60 * 12; // 12h

function json(
  data: unknown,
  status: number,
  headers: HeadersInit = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/** Constant-time string compare (avoids leaking the token via timing). */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let result = 0;
  for (let i = 0; i < a.length; i++) {
    result |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return result === 0;
}

function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

/** A valid session = the cookie matches DASHBOARD_TOKEN (timing-safe). */
function hasSession(request: Request, env: Env): boolean {
  if (!env.DASHBOARD_TOKEN) return false;
  const token = readCookie(request, SESSION_COOKIE);
  return token !== null && timingSafeEqual(token, env.DASHBOARD_TOKEN);
}

/** POST /api/session — exchange the admin token for a session cookie. */
async function handleSession(request: Request, env: Env): Promise<Response> {
  if (!env.DASHBOARD_TOKEN) {
    return json({ error: "dashboard auth not configured" }, 503);
  }
  let body: { token?: unknown };
  try {
    body = (await request.json()) as { token?: unknown };
  } catch {
    return json({ error: "invalid body" }, 400);
  }
  const token = typeof body.token === "string" ? body.token : "";
  if (!token || !timingSafeEqual(token, env.DASHBOARD_TOKEN)) {
    return json({ error: "invalid token" }, 401);
  }
  return json({ ok: true }, 200, {
    "Set-Cookie": `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; Max-Age=${SESSION_MAX_AGE}; HttpOnly; Secure; SameSite=Strict`,
  });
}

/** Forward an authenticated /api/* request to the edge Worker, injecting the key. */
async function proxyApi(request: Request, env: Env): Promise<Response> {
  if (!env.EDGE_ORIGIN) {
    return json({ error: "dashboard not configured (EDGE_ORIGIN unset)" }, 503);
  }
  const incoming = new URL(request.url);
  let target: URL;
  try {
    target = new URL(env.EDGE_ORIGIN);
  } catch {
    return json({ error: "invalid EDGE_ORIGIN" }, 503);
  }
  target.pathname = incoming.pathname;
  target.search = incoming.search;

  // Rebuild headers from scratch: never forward a client-supplied key/cookie; the
  // server injects the trusted key only after the session check above passed.
  const headers = new Headers();
  const contentType = request.headers.get("content-type");
  if (contentType) headers.set("content-type", contentType);
  if (env.API_KEY) headers.set("x-api-key", env.API_KEY);

  const method = request.method;
  const body =
    method === "GET" || method === "HEAD" ? undefined : await request.text();

  const res = await fetch(target.toString(), {
    method,
    headers,
    body,
    redirect: "manual",
  });
  return new Response(res.body, {
    status: res.status,
    headers: { "Content-Type": "application/json" },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      // The session exchange is the only unauthenticated /api endpoint.
      if (url.pathname === "/api/session" && request.method === "POST") {
        return handleSession(request, env);
      }
      // Everything else requires a valid admin session before the key is injected.
      if (!hasSession(request, env)) {
        return json(
          {
            error: env.DASHBOARD_TOKEN
              ? "unauthorized"
              : "dashboard auth not configured",
          },
          env.DASHBOARD_TOKEN ? 401 : 503,
        );
      }
      return proxyApi(request, env);
    }

    // Everything else: the SPA (static assets + single-page-app fallback).
    return env.ASSETS.fetch(request);
  },
};
