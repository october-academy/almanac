# almanac-worker-template

A self-contained [Almanac](https://github.com/october-academy/almanac) edge Worker —
first-party `click_id` attribution on **Cloudflare + PostHog only**. Deploy with one click.

> Generated from the Almanac monorepo by `scripts/export-worker-template.mjs`.
> `@almanac/core/runtime` is vendored under `src/almanac-core/` — no `workspace:*` deps.

## 5-minute deploy

```sh
npm install
npx wrangler d1 create almanac          # paste the id into wrangler.toml
npx wrangler kv namespace create ALMANAC_KV  # paste the id into wrangler.toml
npx wrangler d1 migrations apply almanac --remote
npx wrangler secret put POSTHOG_API_KEY
npx wrangler secret put API_KEY
npx wrangler secret put IP_HASH_SALT
npm run deploy
```

See `.dev.vars.example` for local `wrangler dev` config and the full secret list.

## Endpoints

- `GET /{shortCode}` — mint/reuse click_id, 302 redirect, fire personless PostHog `click`, insert D1 row
- `POST /api/links` — create a short link (API-key gated, host-allowlisted)
- `POST /api/webhooks/{polar|stripe|paddle}` — payment webhook → conversion joined back to the click
- `POST /api/consent` — record landing-page ad-tracking consent (gates the loopback)
- `GET /api/receipt/{click_id|user_id}` — First-Harvest receipt (API-key gated)
- `GET /api/campaigns` — per-campaign rollups: clicks, conversions, revenue (API-key gated)

MIT licensed.
