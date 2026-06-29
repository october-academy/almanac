// SPDX-License-Identifier: MIT
/**
 * Almanac dashboard host: serves the SPA static assets and proxies /api/* to the
 * edge Worker with the API key injected server-side. The key NEVER reaches the
 * browser. The SPA calls same-origin /api/* — this Worker authenticates + forwards.
 */

export interface Env {
  ASSETS: Fetcher;
  EDGE_ORIGIN?: string;
  API_KEY?: string;
}

function json(data: unknown, status: number): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Forward an /api/* request to the edge Worker, injecting the API key. */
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
  // server injects the trusted key.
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
  // Pass the edge response through unchanged (status + JSON body).
  return new Response(res.body, {
    status: res.status,
    headers: { "Content-Type": "application/json" },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/api/")) {
      return proxyApi(request, env);
    }
    // Everything else: the SPA (static assets + single-page-app fallback).
    return env.ASSETS.fetch(request);
  },
};
