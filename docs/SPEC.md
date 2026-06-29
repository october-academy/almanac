# Almanac — V1 Full Specification

> **Almanac** — an open-source, self-hostable **indie MMP** (multi-surface attribution).
> Org: October Academy · License: MIT · Dependencies: **Cloudflare + PostHog only** · Status: **v1.0 built** — all surfaces (web, macOS, Android, iOS-aggregate) + Polar/Stripe/Paddle connectors + Meta/Google loopback + consent gate + campaign view; see the §16 roadmap for per-phase done gates

Traces the full funnel — **ad → click → landing → app download / web signup → onboarding → first revenue** — across web, desktop (macOS/Windows), iOS, and Android, and answers one question: **"내 첫 유저·첫 매출이 어디서 왔는가."**

Worldview (October Academy): the academy's **출처 기록부**. A click is an *Entry*, the D1 store is the *Ledger*, a campaign/30-day window is a *Season*, first revenue is the *First Harvest*.

---

## 0. TL;DR

A Cloudflare Worker that turns PostHog into a deterministic, login-based indie MMP. Mint a first-party `click_id` at the edge, carry it through to the first payment, and join click → user → conversion in a Cloudflare D1 ledger — with PostHog as the identity backbone (`$identify`) and the funnel/analytics layer. The OSS, self-hosted, login-deterministic alternative to AppsFlyer / Branch / Adjust.

---

## 1. Product definition

- **What:** OSS indie MMP. Click-to-install-to-revenue attribution across surfaces, riding Cloudflare (infra) + PostHog (identity + analytics).
- **Who:** unknown solo developers shipping a monetizing product (web SaaS or downloadable desktop/mobile app). First user = the Agentic30 founder, dogfooding Agentic30's own macOS-app launch.
- **Why:** indie devs need click→install→revenue attribution but enterprise MMPs (AppsFlyer/Branch/Adjust) are priced for teams; Dub/Sink are web link shorteners that don't follow users into an app; PostHog has identity + funnels but not the click_id capture, cross-surface handoff, or payment-connector joins.

## 2. Positioning & non-goals

**Competitor frame:** the category is MMP (mobile/multi-surface attribution), **not** link shorteners. Moat = cheap/OSS/self-hosted + the **web→native desktop hop** (directly-distributed `.dmg`/`.exe` has no install referrer → only an authenticated handoff is deterministic). Closest OSS peer = **OpenAttribution** (Apache-2.0, early-alpha, mobile-only, heavy self-host stack) — validates the category, does not occupy Almanac's Cloudflare+PostHog-native / web+desktop / lightweight position.

**Non-goals (explicit):**
- ❌ Probabilistic MMP (fingerprinting depth like AppsFlyer/Branch). Almanac is **login-deterministic** only.
- ❌ A PostHog-analytics rival. Almanac is the **capture + cross-surface + payment-join** layer that *feeds* PostHog; it rides PostHog funnels/multi-touch, does not rebuild them.
- ❌ The ad destination URL. Ads point at the landing domain directly (a shortener as ad destination = cloaking/ad-account-ban risk). The shortener is for organic/owned channels.
- ❌ A statistical multi-touch attribution engine at small-N. Pre-PMF, it reconstructs the *First-Harvest receipt* (an observed path), not a statistical model.
- ❌ A Bitly/Dub link-management platform (teams, workspaces, affiliate program).

## 3. Surfaces & attribution mechanisms

| Surface | Click→app bridge | Determinism |
|---|---|---|
| **Web** | same browser session; `click_id` cookie + URL | deterministic |
| **macOS `.dmg` / Windows `.exe`** (direct distribution) | **tokenized wrapper + first-run recovery** (token in download filename + URL → app reads `~/Downloads` installer name + `QuarantineEventsV2` DB on first launch → recover `click_id`), then in-app `identify(user_id)`. Same notarized binary for all — only the wrapper differs. **No prior web login required.** | **best-effort** (browser-dependent); deterministic once in-app `identify` fires; **no OS install referrer exists** |
| **Android (Play)** | Play Install Referrer carries `click_id`/UTM into the app + authenticated handoff | deterministic |
| **iOS (App Store)** | authenticated handoff (deterministic); SKAdNetwork / AdAttributionKit | **aggregate-only** (no user-level join — documented honestly) |

## 4. Architecture (Cloudflare + PostHog only)

```
Monorepo `almanac` (Turborepo):
  apps/edge            @almanac/edge      — Cloudflare Worker (Trailhead): redirect, ledger, connectors, stats API
  apps/dashboard       @almanac/dashboard — Dub-benchmarked links + analytics SPA (Vite/React, hand-rolled SVG charts)
  apps/dashboard-proxy                    — Workers Static Assets host; injects the API key server-side
  packages/core        @almanac/core      — event taxonomy + click_id + D1 schema (SSOT)
  packages/contract    @almanac/contract  — explicit HTTP API contract (zod) shared with consumers (Folio)
  packages/web         @almanac/web       — posthog-js wrapper SDK (Marker)
Satellites (CI-exported / separate repo):
  almanac-worker-template  — Cloudflare Deploy Button (MIT, self-contained)
  almanac-swift            — SwiftPM, wraps posthog-ios (macOS + iOS)
  almanac-android          — wraps posthog-android

Cloudflare:  Worker (edge) + D1 (Ledger, source of truth) + KV (hot redirect cache) + Analytics Engine (rolling click telemetry — Tinybird analog, queried for the dashboard; optional, D1 fallback)
PostHog:     events ($capture) + identity ($identify) + funnels/dashboard (BYO: Cloud Free or self-host)
```

**Dashboard analytics (Dub-benchmarked, Cloudflare-native).** Almanac fires a third
fire-and-forget `writeDataPoint()` per click into Analytics Engine (Tinybird's role
in Dub, but native to Cloudflare — no extra service). The Worker exposes read APIs
(`/api/stats/timeseries`, `/api/stats/breakdown`, `/api/links`, `/api/campaigns`,
`/api/receipt`) queried over the AE SQL API (`SUM(_sample_interval)`, never `COUNT`)
with a **D1 `GROUP BY` fallback** so the dashboard works zero-config. The SPA never
holds the API key — `apps/dashboard-proxy` injects it server-side behind an admin
session (`DASHBOARD_TOKEN`; fail-closed when unset). Funnels/retention stay in PostHog
(Almanac feeds PostHog, it does not rebuild it — §2).

**Consumers + the contract.** Almanac is a backend for other surfaces — notably
**Folio** (link-in-bio): Folio registers each link via `POST /api/links` (409 =
idempotent re-register) and reads per-link rollups (`total_clicks`, `signups`,
`conversions`, `revenue`, `first_revenue_at`) from `GET /api/links`. The wire shape is
the explicit zod SSOT `@almanac/contract`; the zero-dep Worker validates inbound by
hand but a conformance test asserts every response satisfies it. Consumers depend on
the package or vendor the subset (Folio vendors it to stay standalone) — one zod
definition, both sides.

## 5. Core mechanism — `click_id` + login-based stitching (VERIFIED)

The single decision that makes everything work: **`click_id` (a UUID) is used as BOTH the D1 join key AND the PostHog anonymous `distinct_id`.**

1. **Edge click (anonymous, personless):** the Worker fires
   `POST https://{us|eu}.i.posthog.com/i/v0/e/`
   body `{ api_key, event: "click", distinct_id: <click_id UUID>, properties: { $process_person_profile: false, utm_*, gclid, fbclid, surface, ... }, timestamp }`
   — no SDK, no Authorization header, ~4× cheaper personless event. It also inserts the click row into D1.
2. **Signup (merge):** the client/native SDK fires
   `$identify { distinct_id: <user_id>, $anon_distinct_id: <click_id> }`
   → PostHog merges the anonymous person into the identified user and retroactively attributes the click. Server-side identify does **not** auto-infer the anon session — both IDs must be passed explicitly.
3. **Guards:** never use a PostHog-blocked `distinct_id` (null/anonymous/guest/0/"id"/"email"); enforce UUIDs + a blocklist in the wrapper. A `click_id` once used as identified is sticky-identified.

## 6. Event taxonomy (`@almanac/core` SSOT)

`ad_click` (captured at redirect) → `click` → `landing_view` → `app_download` → `install` → `app_open` → `signup` → `onboarding_step` → `activation` → `payment` (`kind: one_time | subscription`) → `refund` → `churn`.

Common keys: `click_id` (UUID), `user_id`, `surface`, `season` (campaign), `utm_{source,medium,campaign,content,term}`, `gclid`, `fbclid`, `ttclid`, `msclkid`, `li_fat_id`, `referrer`. Person properties (PostHog): `$initial_utm_*` (auto, `$set_once`), `click_id`/`first_touch` (`$set_once`).

Schema authored in zod (TS SSOT) → v0.2+ codegen to JSON Schema + Swift Codable for the satellite SDKs.

## 7. Data model — D1 Ledger (source of truth)

```sql
clicks(
  click_id TEXT PRIMARY KEY,            -- UUID, UNIQUE; also the PostHog anon distinct_id
  short_code TEXT, target_url TEXT, surface TEXT,
  utm_source TEXT, utm_medium TEXT, utm_campaign TEXT, utm_content TEXT, utm_term TEXT,
  gclid TEXT, fbclid TEXT, ttclid TEXT, msclkid TEXT,
  referrer TEXT, ip_hash TEXT, country TEXT, browser TEXT, os TEXT, device_type TEXT,
  created_at INTEGER
)
links(short_code TEXT PRIMARY KEY, target_url TEXT, campaign TEXT, channel TEXT,
      owner_id TEXT, og_title TEXT, og_description TEXT, og_image_url TEXT,
      created_at INTEGER, archived INTEGER DEFAULT 0)
identities(click_id TEXT, user_id TEXT, surface TEXT, identified_at INTEGER)   -- the stitch records
conversions(id TEXT PRIMARY KEY, click_id TEXT, user_id TEXT, provider TEXT,
            provider_txn_id TEXT, kind TEXT, amount INTEGER, currency TEXT,
            status TEXT,                 -- paid | refunded
            created_at INTEGER)
handoff_tokens(token TEXT PRIMARY KEY, click_id TEXT, user_id TEXT,
               created_at INTEGER, expires_at INTEGER, consumed_at INTEGER)
consent_logs(id TEXT PRIMARY KEY, subject_id TEXT, purpose TEXT, granted INTEGER,
             region TEXT, created_at INTEGER)
```

Indexes: `clicks(click_id)` UNIQUE; `conversions(click_id)`, `conversions(user_id)`; `identities(click_id)`, `identities(user_id)`.
**Caveats (verified):** D1 GA (2024-04). Writes single-threaded per DB → batch click inserts (`db.batch()`). Free tier 100k writes/day → Workers Paid ($5/mo) on growth. 10GB/DB cap → leave room for time-partitioning / per-tenant scale-out. KV = hot redirect cache only (Free KV = 1k writes/day); joins live in D1.

## 8. Payment connectors (carry join key → webhook → join)

Uniform interface; each rail normalizes its webhook into a canonical `Conversion`.

```ts
interface PaymentConnector {
  id: 'polar'|'paddle'|'lemonsqueezy'|'toss'|'revenuecat'|'stripe';
  verify(req: Request, secret: string): Promise<boolean>;   // per-rail HMAC
  parse(body: unknown): Conversion | null;                  // webhook → canonical
}
interface Conversion {
  joinKey: string;          // click_id extracted from the rail's custom field
  externalUserId?: string;  // external_customer_id / customerKey / app_user_id
  amount: number; currency: string;
  kind: 'one_time' | 'subscription';
  providerTxnId: string; status: 'paid' | 'refunded'; email?: string;
}
```

| Rail | Join-key field (checkout → webhook) | MoR | OSS | Webhook verify |
|---|---|---|---|---|
| **Polar** ⭐ | `metadata` + `external_customer_id`; checkout-URL `reference_id`/`utm_*` auto→metadata | ✅ | ✅ (Apache-2.0) | `webhook-signature` (Standard Webhooks HMAC-256) |
| **Paddle v2** | `custom_data` (NOT Classic `passthrough`) | ✅ | ❌ | `Paddle-Signature` (`ts:body`) |
| **Lemon Squeezy** | `checkout[custom][k]` / `checkout_data.custom` → `meta.custom_data` | ✅ | ❌ | `X-Signature` (hex HMAC) |
| **Toss** | `orderId` (embeds id) / `customerKey` | ✅ | ❌ | `Toss-Signature` |
| **RevenueCat** | `app_user_id` + subscriber attrs (no email) | (app-store) | ❌ | webhook auth header |
| **Stripe** | `client_reference_id` / `metadata` | (option) | ✅(client) | `Stripe-Signature` |

Handler (rail-agnostic, implement once): `verify → parse → D1 lookup(joinKey) → PostHog payment event (distinct_id=user_id) → D1 conversion insert → (optional) ad loopback`.
Build order: **Polar → Stripe → Paddle → Toss → RevenueCat → Lemon Squeezy** (LS on-demand only; Stripe-acquired → continuity risk, may need rebuild to Stripe Managed Payments).

## 9. Ad-platform loopback

Push confirmed conversions back so the ad platform learns which click converted:
- **Meta Conversions API (CAPI)** — `fbc`/`fbclid` + hashed PII; PostHog has a maintained Meta destination, but implement in-Worker for control/cost.
- **Google offline conversion import / Enhanced Conversions** — `gclid`; implement via Google Ads API (PostHog's Google destination is experimental). Note: GCLID uploads migrate to Data Manager API (2026-06-15).
- (extension) TikTok / Microsoft.
Dedup Pixel+CAPI with a shared `event_id` (UUID minted at conversion).

## 10. Web→native handoff

The deterministic join always closes at the **in-app `identify(user_id)`**. The open problem is carrying `click_id` *into* the natively-downloaded app: the web cookie does not cross the download boundary, and a directly-distributed `.dmg` has **no OS install referrer**. The carrier is the download **wrapper**, recovered on first launch — never the app's own bundle.

- **macOS direct `.dmg` — login-less (primary):** mint `click_id` at the click; embed the token in BOTH the **download filename** (`Almanac-<click_id>.dmg`) and the **download URL** (the browser records the full URL+query in `kMDItemWhereFroms` and the `QuarantineEventsV2` DB). On **first launch** the app recovers `click_id` by (a) scanning `~/Downloads` for its installer and parsing the filename, and (b) reading the originating `.dmg`'s where-from xattr / querying `~/Library/Preferences/com.apple.LaunchServices.QuarantineEventsV2` (the DB row persists by quarantine UUID even after the xattr is gone). No web login required.
  - **Notarization-clean invariant:** the signed/notarized binary is **identical for every user** — only the wrapper (filename + URL) differs per click, so there is **no per-download re-signing/re-notarization** (xattrs are not part of the bundle signature; TN2206).
  - **Gotcha:** where-from does NOT propagate from the `.dmg` to the extracted `.app` (Mozilla #337051; 0/65 installed apps carried it in testing). Recovery MUST read the `.dmg` in `~/Downloads` (or the quarantine DB), never the running app's own bundle.
- **Authenticated handoff (when web signup precedes download):** web signup persists `click_id` on the user; app login with the same account calls `identify(user_id)` → D1 deterministic join. Still supported, but NOT required.
- **In-app identify (closes the join, all surfaces):** once the user signs up / logs in inside the app, fire `$identify { distinct_id: user_id, $anon_distinct_id: click_id }` with the recovered `click_id`. `handoff_tokens.click_id` is set at mint; `user_id` stays NULL until this point.
- **Determinism is best-effort, not guaranteed.** Recovery degrades on: `.app`-only reads (where-from lost on extraction), Safari 17+ cross-site query-param stripping, curl/wget/Homebrew Cask (no xattr/quarantine), the user deleting the `.dmg` before first launch, and cross-FS / AirDrop / `xattr -c` stripping. When the signal is gone, fall back to a **first-run pairing code** (deterministic, higher friction) or an in-app "how did you hear?" (coarse). **Never probabilistic fingerprinting** — see §2 non-goals.
- **Windows `.exe`/`.msi`:** same wrapper pattern via the `Zone.Identifier` ADS (`HostUrl`); the installer must read its own MOTW *during* install (it does not propagate to installed files; lost on incognito, URLs >2083 chars, UAC temp-relaunch, non-NTFS volumes).
- **Android (Play):** Play Install Referrer carries `click_id`/UTM (Play Store installs only).
- **iOS App Store:** SKAN/AdAttributionKit — aggregate-only, no user-level join. Never promise user-level attribution here.
- Cross-platform identity: all SDKs call `identify(user_id)` with the same id → one PostHog person.

## 11. Privacy & consent (GDPR / Korea PIPA)

`fbclid`/`gclid`/IP are personal data; ad-tracking requires **opt-in consent** + cross-border-transfer notice (PostHog/Meta/Google in US). The edge redirect happens before any consent UI loads → at the edge, hash/truncate IP, send coarse country only, store `fbclid`/`gclid` in a first-party cookie and only fire enriched events / CAPI / offline upload **after** consent on the landing page. Maintain `consent_logs`. Never put CF geo lat/long in events. Ship secure-by-default (host allowlist on; consent gate documented).

## 12. Cost model (VERIFIED)

- **Cloudflare half = permanently free at indie scale** (~10k clicks/mo ≈ <1% of every CF free limit). This is the part the user self-hosts.
- **PostHog** = default Cloud Free (1M events/mo) or self-host (~$4–6/mo VPS). **First cost cliff = PostHog 1M events/mo** ($0.00005/event after).
- Guardrails: joins in D1 (not KV); minimize events per click; Analytics Engine as a 3-month rolling store (not system of record).

## 13. Licensing

- **Almanac = MIT.** Per-package `LICENSE` + SPDX headers; CI rule: an MIT package must not import an AGPL path.
- **Only real blocker:** `ua-parser-js@2.x` is **AGPL** → remove; replace with CF headers (`cf-device-type`, `request.cf.country`) + Client Hints + a lightweight regex (`device.ts`). After removal the bundled Worker has zero runtime deps.
- **PostHog SDK licenses (verified):** posthog-js = **Apache-2.0** (NOT MIT — add a `NOTICE` / THIRD-PARTY entry, Apache §4); posthog-ios / posthog-android = MIT; PostHog core = MIT-Expat (`ee/` = paid Enterprise; FOSS-core self-host OK).
- **Clean-room:** Dub and Sink are AGPL — learn mechanisms (Dub's clickId cookie/`client_reference_id` trick), never copy code.

## 14. Repo / monorepo structure

```
almanac/
  apps/edge/            @almanac/edge  (Worker: redirect, click_id, posthog, ledger, connectors/, handoff, device.ts)
    migrations/         D1 schema
    wrangler.toml
  packages/core/        @almanac/core  (events, click_id, D1 schema, zod SSOT) [MIT]
  packages/web/         @almanac/web   (posthog-js wrapper) [MIT]
  examples/nextjs-polar/  dogfood example
  templates/cloudflare-worker/  → almanac-worker-template (CI export)
  LICENSE (MIT) · LICENSES/ + NOTICE (posthog-js Apache-2.0) · turbo.json · README.md
```

## 15. Code reuse from the existing worker

~65% of `apps/workers-url-shortener/src/index.ts` (Agentic30 repo) is the seed: `handleRedirect` + `ctx.waitUntil`, `isBotRequest`/`buildOgHtml`, `timingSafeEqual`/`verifyApiKey`, CRUD handlers, the PostHog payload builders (`buildPostHogClickPayload`/`sendPostHogClick`/`extractUrlProperties`), `error-tracking.ts`/`logger.ts`, `wrangler.toml` scaffold, host-allowlist logic. **Drop:** bio `@`/`~` routes, Supabase sync, `ua-parser-js`, Agentic30 domains, `landing_id`/`bio_page_id`. **New code only:** click_id mint/cookie/forward, D1 ledger, connectors, web→native handoff.

## 16. Roadmap

| Phase | Scope | "Done" |
|---|---|---|
| **v0.1 (spine)** ✅ | Worker click_id(UUID) + KV redirect + PostHog personless `click` + D1 ledger insert + `@almanac/web` signup `identify` | e2e: click → redirect → D1 row → PostHog event → signup merges click to user |
| **v0.2 (differentiation)** ✅ | Polar connector + `almanac-swift` (login-less macOS handoff: Downloads/quarantine `click_id` recovery on first launch) + `almanac-worker-template` (Deploy Button) + First-Harvest receipt | first paid conversion on macOS joins back to the originating click |
| **v0.3** ✅ | Stripe + Paddle connectors (Toss/RevenueCat/LS on-demand, same interface) + Meta CAPI / Google offline loopback + consent gate | conversions push to ad platforms; consent enforced |
| **v1.0 (full)** ✅ | `almanac-android` + Play Install Referrer + iOS SKAN (aggregate) + campaign view + production hardening (body-size guard) | all surfaces; documented per-surface reliability |

## 17. Definition of done (per phase) — acceptance gates

- **Build/quality:** `typecheck` + `lint` clean; tests for pure functions (redirect, click_id, device parse, connector parse) and an e2e for the spine path.
- **MIT gate:** no AGPL runtime dep (CI check); `ua-parser-js` removed; `NOTICE` lists posthog-js Apache-2.0.
- **Attribution integrity:** a click with `click_id` X, followed by signup with `$anon_distinct_id: X`, resolves to one PostHog person; a payment carrying X joins to that click in D1.
- **Self-host:** `almanac-worker-template` deploys via the Cloudflare Deploy Button with no `workspace:*`, no Agentic30 config, `.dev.vars.example` present.
- **Honesty:** per-surface reliability documented (iOS = aggregate-only); consent gate documented; "$0 at indie scale, PostHog 1M-events cliff" stated.

## 18. References (verified)

PostHog capture API (`/i/v0/e/`, `$process_person_profile`, `$identify` + `$anon_distinct_id`); Cloudflare D1 (GA, limits) + Workers/KV free tiers; posthog-js Apache-2.0 / posthog-ios+android MIT / PostHog core MIT-Expat; Dub clickId mechanism (clean-room reference); Polar/Paddle/Lemon Squeezy/Toss/RevenueCat/Stripe webhook + custom-data fields; OpenAttribution (closest OSS peer).
