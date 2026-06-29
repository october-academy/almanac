# Almanac — Build Goal Prompt

> The original autonomous-build goal for Almanac **v0.1** (preserved for provenance — v0.1, the spine, is now built; see [`docs/SPEC.md`](./SPEC.md) §16 for the roadmap beyond it). Self-contained, but the **authoritative detail lives in [`docs/SPEC.md`](./SPEC.md)** — read that first.

---

## Mission

Build **Almanac**, an open-source (MIT) indie **MMP** (multi-surface attribution) on **Cloudflare + PostHog only**, per `docs/SPEC.md`. Almanac mints a first-party `click_id` at the edge and joins **ad → click → landing → app download/signup → onboarding → first revenue** into a Cloudflare **D1 ledger**, using PostHog (`$identify`) as the login-based identity backbone and funnel layer. It is the OSS, self-hosted, login-deterministic alternative to AppsFlyer/Branch/Adjust.

Deliver **v0.1 (the spine)** end-to-end first, then proceed phase by phase (v0.2 → v1.0) per the SPEC roadmap. Stop and verify at each phase gate.

## Where to build

Create a **new monorepo `almanac`** (Turborepo + bun) as a **sibling directory** to this repo (e.g. `../almanac`) and `git init` it — Almanac is a standalone OSS product, NOT part of the Agentic30 repo. **Port ~65% of the worker** from this repo's `apps/workers-url-shortener/src/index.ts` (see SPEC §15 for exactly what to lift vs drop). Do not copy from Dub/Sink (AGPL) — clean-room only.

## Hard constraints (non-negotiable)

1. **Dependencies = Cloudflare + PostHog only.** No Supabase, no Tinybird/Redis/PlanetScale, no third-party MMP. Storage = D1 (ledger) + KV (hot redirect cache). Identity + analytics = PostHog.
2. **License = MIT.** Remove `ua-parser-js` (AGPL) → replace with CF headers + Client Hints + regex (`device.ts`); bundled Worker must have zero runtime deps. Add `NOTICE` for posthog-js (**Apache-2.0**, not MIT). CI rule: MIT package must never import an AGPL path. Never copy AGPL code (Dub/Sink).
3. **Core mechanism (exact):** `click_id` is a **UUID** used as BOTH the D1 join key AND the PostHog anonymous `distinct_id`. Edge fires personless `click` via `POST https://{us|eu}.i.posthog.com/i/v0/e/` with `properties.$process_person_profile:false`. Signup fires `$identify { distinct_id: user_id, $anon_distinct_id: click_id }`. Guard against PostHog-blocked distinct_ids (UUIDs only).
4. **iOS App Store = aggregate-only** (SKAN) — never promise user-level attribution there. The deterministic join on every surface closes at the **in-app `identify(user_id)`**; on macOS direct `.dmg`, `click_id` is carried in **without prior web login** via the tokenized wrapper (download filename + where-from/quarantine), recovered on first launch — best-effort, never via fingerprinting (see SPEC §10).
5. **Ads point at the landing domain, not the shortener** (cloaking/ad-account-ban risk). Shortener is for organic/owned channels.
6. **Privacy:** do not send raw IP / `fbclid` / `gclid` to PostHog before consent; hash/truncate IP at the edge, coarse country only, gate enriched events/CAPI on landing-page consent; keep `consent_logs`.
7. **D1 discipline:** `click_id` UNIQUE index; batch click inserts (`db.batch()`); design schema for time-partitioning (10GB/DB cap, single-threaded writes).

## Phase 1 — v0.1 spine (this run)

Build the vertical slice that is the backbone of the whole chain:

1. `@almanac/core` — event taxonomy + `click_id` helpers + D1 schema (zod SSOT; hand-written JSON Schema, **no codegen yet**). Tables per SPEC §7.
2. `apps/edge` (Cloudflare Worker) — port the existing worker, then:
   - mint `click_id` (UUID), set first-party cookie, **forward** inbound `gclid`/`fbclid`/`utm_*` onto the destination URL;
   - 302 redirect via KV cache; bot → OG-HTML;
   - fire PostHog **personless** `click` event (`$process_person_profile:false`);
   - insert the click row into D1 (UNIQUE `click_id`, batched);
   - `device.ts` replaces `ua-parser-js`;
   - link CRUD with host allowlist (fix the misleading "open redirect 방지" — enforce allowlist on all links).
3. `@almanac/web` — thin posthog-js wrapper: capture `click_id` from cookie/URL → `register_once` → expose `identify(user_id)` that fires `$identify` with `$anon_distinct_id = click_id`.
4. `examples/` — a minimal app proving signup merges the anonymous click to the user.

## Definition of done — v0.1

- `typecheck` + `lint` clean; unit tests for redirect, click_id mint, `device.ts`, and the PostHog payload; one e2e for the spine.
- **MIT gate passes:** no AGPL runtime dependency (CI check); `ua-parser-js` gone; `NOTICE` lists posthog-js Apache-2.0; per-package LICENSE + SPDX.
- **Attribution integrity proven:** a click with `click_id = X` → redirect → D1 row exists; a later `$identify { $anon_distinct_id: X, distinct_id: user_id }` resolves to a single PostHog person carrying the click.
- `README.md` with the worldview one-liner, the "$0 at indie scale / PostHog 1M-events cliff" note, and a 5-minute deploy quickstart.

## Then (do not start until v0.1 is green)

- **v0.2:** Polar connector (the `PaymentConnector` interface + rail-agnostic handler per SPEC §8) → first paid conversion joins back to the click; `almanac-swift` (web→macOS authenticated handoff, wraps posthog-ios); `almanac-worker-template` CI export (self-contained, no `workspace:*`, no Agentic30 config); First-Harvest receipt.
- **v0.3 / v1.0:** remaining connectors + ad loopback (Meta CAPI / Google offline) + consent gate; then Android (Play Install Referrer) + iOS SKAN (aggregate) + campaign view + hardening.

## Working rules

- Read `docs/SPEC.md` fully before writing code; treat it as the source of truth and keep it updated if a decision changes.
- Build the smallest thing that proves each phase gate; verify (run it, observe the D1 row + the PostHog event) before moving on — do not claim done without evidence.
- Honor "한 패키지 = 한 역할"; do NOT create `attribution`/`connectors`/`dashboard` packages up front — start with `apps/edge` + `@almanac/core` + `@almanac/web` and grow on the second-consumer rule.
- Commit in small, working units. Keep the dependency graph MIT-clean at every commit.
