# Almanac

> An open-source, self-hostable **indie MMP** (multi-surface attribution) on **Cloudflare + PostHog only**.
> Org: October Academy · License: **MIT**

Almanac mints a first-party `click_id` at the edge and joins **ad → click → landing → app download / web signup → onboarding → first revenue** into a Cloudflare **D1 ledger**, using PostHog as the login-based identity backbone (`$identify`) and the funnel layer. It's the OSS, self-hosted, **login-deterministic** alternative to AppsFlyer / Branch / Adjust.

Worldview (October Academy): the academy's **출처 기록부**. A click is an *Entry*, the D1 store is the *Ledger*, a campaign is a *Season*, first revenue is the *First Harvest*.

## One-click deploy

Deploy the Almanac edge Worker (the attribution backend) to your own Cloudflare account — it provisions the **D1** ledger, the **KV** redirect cache, and the **Analytics Engine** dataset from the bindings, then deploys the self-contained [`templates/cloudflare-worker`](./templates/cloudflare-worker):

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/october-academy/almanac/tree/main/templates/cloudflare-worker)

After it deploys, set the secrets (`wrangler secret put POSTHOG_API_KEY API_KEY IP_HASH_SALT …`) and apply the D1 migrations — see [§ 5-minute deploy](#5-minute-deploy). This same Worker is the backend [**Folio**](https://github.com/october-academy/folio) (the link-in-bio) points `ALMANAC_URL` at.

---

## How it works (the spine)

The one decision that makes everything work: **`click_id` (a UUID) is BOTH the D1 join key AND the PostHog anonymous `distinct_id`.**

1. **Edge click (anonymous, personless).** The Worker mints a `click_id`, 302-redirects to the destination (forwarding `gclid`/`fbclid`/`utm_*` and carrying the `click_id`), writes a row to the D1 `clicks` ledger, and fires a **personless** PostHog `click` event (`$process_person_profile: false`) keyed on the `click_id`.
2. **Signup (merge).** On the landing page, the browser SDK recovers the `click_id` and bootstraps PostHog so the anonymous `distinct_id` **is** the `click_id`. On signup it fires `$identify { distinct_id: user_id, $anon_distinct_id: click_id }` — PostHog merges the anonymous click into the identified user.
3. **Revenue (v0.2/v0.3).** A payment-connector webhook (Polar, Stripe, or Paddle) carries the `click_id` back in its `metadata`; the rail-agnostic handler verifies the signature, joins first revenue to the originating click in the D1 `conversions` ledger, and stitches `click → user`. The **First-Harvest receipt** (`GET /api/receipt/{click_id|user_id}`) replays the observed path.
4. **Ad loopback (v0.3).** Once the landing page records ad-tracking consent (`POST /api/consent`), a confirmed paid conversion pushes back to **Meta CAPI** (fbclid + hashed PII) and **Google offline** (gclid) so the ad platform learns which click converted — using the first-party identifiers from the D1 click row, never re-sent to PostHog.
5. **Native desktop (v0.2).** A directly-distributed `.dmg` has no install referrer, so `almanac-swift` recovers the `click_id` on first launch (download filename + where-from xattr + quarantine DB) and closes the join at in-app `identify` — best-effort, never fingerprinting.

```
ad/link ──▶ go.example.com/{code} ──302──▶ landing?almanac_cid=… ──▶ signup ──▶ first revenue
                 │  mint click_id            │  identify(user)         │  connector webhook
                 ▼  D1 clicks + PostHog       ▼  $identify merge        ▼  D1 conversions
            ─────────────────────────── one click_id joins it all ───────────────────────────
```

## Architecture (Cloudflare + PostHog only)

```
almanac/  (Turborepo + bun)
  apps/edge        @almanac/edge  — Cloudflare Worker: redirect, click_id, D1 ledger,
                                    PostHog, payment connectors, receipt, stats API
  apps/dashboard   @almanac/dashboard — Dub-benchmarked links + analytics SPA (Vite/React)
  apps/dashboard-proxy               — serves the SPA + injects the API key server-side
  packages/core     @almanac/core     — event taxonomy + click_id + D1 schema (SSOT)
  packages/contract @almanac/contract — the explicit HTTP API contract (zod) consumers share
  packages/web      @almanac/web      — posthog-js wrapper SDK (the browser half of the spine)
  examples/        minimal-signup — proves a click merges into the signed-up user
  templates/cloudflare-worker     — self-contained Deploy Button export (no workspace:* deps)
  almanac-swift/   SwiftPM         — login-less macOS/iOS web→native handoff (wraps posthog-ios)
  almanac-android/ Gradle          — Play Install Referrer → click_id (wraps posthog-android)
```

- **Storage:** Cloudflare **D1** (the ledger, source of truth) + **KV** (hot redirect cache) + **Analytics Engine** (rolling click telemetry — the Tinybird analog, queried for the dashboard; optional, with a D1 fallback).
- **Identity + analytics:** **PostHog** (`$identify` + funnels). Bring your own — Cloud Free or self-host.
- **No** Supabase, no Tinybird/Redis, no third-party MMP. The bundled Worker has **zero third-party runtime dependencies**.

## Cost (honest)

- **The Cloudflare half is permanently free at indie scale** (~10k clicks/mo is <1% of every Cloudflare free limit). This is the part you self-host.
- **PostHog** defaults to Cloud Free (1M events/mo) or self-host (~$4–6/mo VPS). **The first cost cliff is PostHog's 1M events/mo** ($0.00005/event after). Almanac keeps joins in D1 and minimizes events per click to stay under it.

## Per-surface reliability (honest)

| Surface | Determinism |
|---|---|
| **Web** (cookie + URL) | deterministic |
| **macOS `.dmg`** (`almanac-swift`) | best-effort (download-wrapper recovery), deterministic once in-app `identify` fires — *v0.2* |
| **Android (Play)** (`almanac-android`) | deterministic on Play installs (Install Referrer) — *v1.0* |
| **iOS (App Store)** (`almanac-swift`) | **aggregate-only** (SKAdNetwork) — never user-level — *v1.0* |
| **Windows `.exe`** | best-effort (`Zone.Identifier` ADS) — *planned* |

The deterministic join always closes at the in-app/website `identify(user_id)`. Almanac is **login-deterministic only** — never probabilistic fingerprinting.

## Privacy

The edge redirect happens before any consent UI loads, so at the edge Almanac hashes/truncates the IP, keeps only a coarse country, and **does not send raw IP / `gclid` / `fbclid` to PostHog**. Those live in the first-party D1 row + cookie and only feed enriched events / ad-platform loopback **after** consent (v0.3). See the [full spec](./docs/SPEC.md) and `NOTICE`.

## 5-minute deploy

```bash
bun install

# 1) Create the Cloudflare resources and paste the ids into apps/edge/wrangler.toml
bunx wrangler d1 create almanac
bunx wrangler kv namespace create ALMANAC_KV

# 2) Apply the D1 schema (migrations live in @almanac/core)
cd apps/edge
bunx wrangler d1 migrations apply almanac --remote

# 3) Set secrets
bunx wrangler secret put POSTHOG_API_KEY   # your PostHog project key
bunx wrangler secret put API_KEY           # bearer for link CRUD

# 4) Deploy
bunx wrangler deploy
```

Then create a link and watch the spine:

```bash
curl -X POST https://<your-worker>/api/links \
  -H "x-api-key: $API_KEY" -H "content-type: application/json" \
  -d '{"shortCode":"launch","targetUrl":"https://your-site.com/pricing"}'

# Visit https://<your-worker>/launch — you get a 302 carrying ?almanac_cid=…,
# a row appears in D1 `clicks`, and a personless `click` event lands in PostHog.
```

On the landing page, wire up the browser SDK (`@almanac/web`) — see `examples/minimal-signup`.

### Join revenue back (v0.2)

```bash
# Point your Polar webhook at the Worker and set the signing secret:
bunx wrangler secret put POLAR_WEBHOOK_SECRET   # whsec_… from Polar → Webhooks
#   endpoint: https://<your-worker>/api/webhooks/polar
```

Pass the `click_id` into the Polar checkout `metadata` (the `@almanac/web` SDK and
`almanac-swift` both expose it). On `order.paid`, the handler verifies the Standard
Webhooks signature, joins the conversion to the click, and stitches `click → user`.
Inspect the result:

```bash
curl https://<your-worker>/api/receipt/<click_id> -H "x-api-key: $API_KEY"
# → { attributed: true, path: ["click","identify","payment"], first_harvest: {…} }
```

Deploy your own without the monorepo via the self-contained `templates/cloudflare-worker/`.

## Dashboard (Dub-benchmarked)

`apps/dashboard` is a lightweight Vite + React SPA that benchmarks Dub's analytics UX:

- **Links** — inventory + per-link click totals, search, create-link modal.
- **Analytics** — clicks-over-time area chart + breakdown bar-lists (countries, devices/browsers/OS, referrers, UTM, destinations) with a 24h/7d/30d/90d range picker.
- **Conversions** — Almanac's differentiator Dub has no equivalent for: per-campaign revenue + attribution rate, and a First-Harvest receipt drill-down. Funnels link out to PostHog.

The analytics are powered by **Cloudflare Analytics Engine** — the Tinybird analog,
but native to Cloudflare (one binding, queried via the SQL API server-side). No extra
service: it's a third fire-and-forget `writeDataPoint()` in the redirect path. When
unconfigured, the stats endpoints **fall back to a D1 `GROUP BY`**, so the dashboard
works with zero extra setup. Read endpoints (all API-key gated):

```
GET /api/links?range=30d                       # link inventory + click totals
GET /api/stats/timeseries?range=7d&interval=day
GET /api/stats/breakdown?dimension=country&range=7d
GET /api/campaigns                             # per-campaign revenue + attribution
GET /api/receipt/{click_id|user_id}            # First-Harvest receipt
```

`apps/dashboard-proxy` (Cloudflare Workers Static Assets) serves the built SPA and
injects the API key on same-origin `/api/*` calls — **the key never reaches the
browser**. Deploy: `bun --filter @almanac/dashboard build` then `wrangler deploy` the
proxy (set `EDGE_ORIGIN`, and the `API_KEY` + `DASHBOARD_TOKEN` secrets — see
[Dashboard auth](#dashboard-auth-dashboard_token) below).

### Dashboard auth (`DASHBOARD_TOKEN`)

`DASHBOARD_TOKEN` is the dashboard's admin login. The proxy injects the trusted edge
`API_KEY` server-side, so an open proxy would be a confused deputy — anyone could read
the whole ledger. `/api/*` is therefore gated: a visitor exchanges the token at
`POST /api/session` for an HttpOnly session cookie (12 h), and only then is the edge key
injected and the request forwarded. **When `DASHBOARD_TOKEN` is unset the data API is
fail-closed (503), never open.** It is independent of `API_KEY` (the proxy→edge machine
key, which never reaches the browser) — the two are separate values.

**Dev** — seeded into `apps/dashboard-proxy/.dev.vars` by the `cp` in
[Local full stack](#local-full-stack) (`DASHBOARD_TOKEN=dev-local-dashboard-token-change-me`).
Open `http://localhost:5173` and log in with that value. Editing `.dev.vars` needs a
`bun run dev` restart — wrangler reads it only at startup.

**Production** — set it as an encrypted Worker **secret** (never `[vars]`/`wrangler.toml`,
which is plaintext config), with a long, random value:

```bash
(cd apps/dashboard-proxy && bunx wrangler secret put DASHBOARD_TOKEN)   # paste a long random string
```

One token = one shared admin password — fine for a solo operator. For multiple users with
per-person, revocable access, additionally front the proxy with **Cloudflare Access**
(Zero Trust) instead of sharing the token.

## Use Almanac as a backend (the contract)

Almanac is the attribution backend for other surfaces — notably [**Folio**](https://github.com/october-academy/folio), the link-in-bio that registers every link as an Almanac short link and shows per-link **clicks · signups · conversions · revenue**. The wire contract between Almanac and its consumers is **explicit, in zod**: [`@almanac/contract`](./packages/contract) is the SSOT.

- **Register a link:** `POST /api/links` `{ shortCode, targetUrl, channel?, campaign?, … }` → `{ shortUrl, shortCode }`. A duplicate `shortCode` returns **409** (so a deterministic re-register is idempotent).
- **Per-link rollup:** `GET /api/links?range=90d` → each row carries `total_clicks`, `signups`, `conversions`, `revenue` (cents), `first_revenue_at` — the click → signup → revenue join, grouped by link.
- The edge Worker stays zero-dep (it validates inbound by hand), but a conformance test asserts every response satisfies `@almanac/contract`. Consumers either depend on the package or vendor the subset they need (Folio vendors it to stay standalone-deployable); either way both sides share one zod definition.

Point a consumer at your deploy with `ALMANAC_URL` + `ALMANAC_API_KEY` and it joins its clicks to the ledger.

## Develop

```bash
bun install
bun test          # 160 unit + e2e tests across all TS packages
bun run typecheck # all workspaces (incl. the dashboard SPA + proxy)
bun run lint      # biome
bun run check:licenses  # MIT-gate (no AGPL runtime dep)
bun run check:template  # almanac-worker-template stays in sync with source
bun run verify    # all of the above
bun --filter @almanac/dashboard build  # the dashboard SPA → dist/

cd almanac-swift && swift test     # 25 tests (recovery + $identify + SKAN + facade)
cd almanac-android && ./gradlew test  # JVM unit tests (needs the Android toolchain)
```

### Local full stack

`bun run dev` (turbo) starts all three TS dev servers at once, on pinned ports
(`[dev]` block in each `wrangler.toml`) so they never collide:

| Server                 | Port   | Role                                                   |
| ---------------------- | ------ | ------------------------------------------------------ |
| `@almanac/dashboard`   | `5173` | Vite SPA (HMR). Forwards `/api/*` → the proxy.         |
| `@almanac/dashboard-proxy` | `8788` | Admin session + injects the edge `API_KEY` server-side. |
| `@almanac/edge`        | `8787` | The edge Worker (redirects, ledger, `/api/*`).         |

The request chain mirrors production: browser → Vite (`/api` proxy) → dashboard-proxy
(auth + key injection) → edge. To wire it up, copy the dev-vars templates (gitignored)
and keep the two `API_KEY`s identical so the proxy can authenticate to the edge:

```bash
cp apps/edge/.dev.vars.example apps/edge/.dev.vars
cp apps/dashboard-proxy/.dev.vars.example apps/dashboard-proxy/.dev.vars   # already points EDGE_ORIGIN → :8787
# (first run only) seed the local D1:
(cd apps/edge && bunx wrangler d1 migrations apply almanac --local)
```

## Roadmap

- **v0.1:** the spine — Worker `click_id` + KV redirect + personless PostHog `click` + D1 ledger + `@almanac/web` signup merge. ✅
- **v0.2:** Polar connector + rail-agnostic handler + `almanac-swift` (login-less macOS handoff) + Deploy Button template + First-Harvest receipt. ✅
- **v0.3:** Polar + Stripe + Paddle connectors + Meta CAPI / Google offline loopback + consent gate. ✅
- **v1.0 (this release):** `almanac-android` (Play Install Referrer) + iOS SKAN (aggregate) + campaign view (`GET /api/campaigns`) + production hardening. ✅

## License

MIT — see [`LICENSE`](./LICENSE). Third-party attribution (posthog-js, Apache-2.0) in [`NOTICE`](./NOTICE). `ua-parser-js` (AGPL) is intentionally **not** a dependency.
