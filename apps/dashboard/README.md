# @almanac/dashboard

A Dub-benchmarked **links + analytics dashboard** for Almanac — a lightweight
Vite + React + TypeScript + Tailwind SPA. No heavy chart library: the time-series
area chart and the animated bar lists are hand-rolled SVG, so the dependency graph
stays trivially MIT-clean.

## Pages

- **Links** — link inventory with per-link click totals, search, and a Create-link modal (`GET`/`POST`/`DELETE /api/links`).
- **Analytics** — clicks-over-time area chart + breakdown bar-lists (countries, devices/browsers/OS, referrers/UTM, destinations) with a 24h/7d/30d/90d range picker (`GET /api/stats/timeseries`, `GET /api/stats/breakdown`).
- **Conversions** — Almanac's differentiator: per-campaign revenue + attribution rate (`GET /api/campaigns`) and a First-Harvest receipt drill-down by `click_id`/`user_id` (`GET /api/receipt/{id}`). Funnels/retention link out to PostHog (Almanac feeds PostHog, it does not rebuild it).

## How it talks to the backend

The SPA only ever calls **same-origin `/api/*`**. It is served by the
[`@almanac/dashboard-proxy`](../dashboard-proxy) Worker, which injects the Almanac
API key server-side and forwards to the edge Worker — so **no API key reaches the
browser**.

The analytics endpoints are backed by **Cloudflare Analytics Engine** (the
Tinybird analog) when configured, with an automatic **D1 fallback** so the dashboard
works with zero extra setup.

## Develop

```sh
bun install
bun run dev        # vite dev server (proxy /api to a running dashboard-proxy)
bun run build      # → dist/ (served by dashboard-proxy via Workers Static Assets)
bun run typecheck
```

Deploy: build this SPA, then `wrangler deploy` the `dashboard-proxy` Worker (its
`[assets]` binding serves `dist/`). MIT licensed.
