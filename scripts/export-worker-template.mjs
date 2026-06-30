// SPDX-License-Identifier: MIT
/**
 * Export the edge Worker as a self-contained Cloudflare Deploy Button template
 * (SPEC §14/§17). The generated `templates/cloudflare-worker/` has NO `workspace:*`
 * deps and NO Agentic30 config: `@almanac/core/runtime` is vendored as local source
 * (it is zod-free), and the single non-relative import is rewritten to a relative
 * path. Run in CI; `bun run check:template` asserts the output is in sync.
 *
 * Usage: node scripts/export-worker-template.mjs [--check]
 */
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EDGE_SRC = join(ROOT, "apps/edge/src");
const CORE_SRC = join(ROOT, "packages/core/src");
const OUT = join(ROOT, "templates/cloudflare-worker");
const VENDOR_DIRNAME = "almanac-core";

const checkMode = process.argv.includes("--check");
/** Files written this run: path → content. In --check mode we diff instead of write. */
const planned = new Map();

function plan(absPath, content) {
  planned.set(absPath, content);
}

/** Walk a dir returning absolute paths of all files. */
function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/** Relative import specifier (POSIX, leading ./) from a file to the vendor runtime. */
function vendorRuntimeSpecifier(fileAbs) {
  const target = join(OUT, "src", VENDOR_DIRNAME, "runtime");
  let rel = relative(dirname(fileAbs), target).split("\\").join("/");
  if (!rel.startsWith(".")) rel = `./${rel}`;
  return rel;
}

/** Copy the edge Worker source, rewriting the single workspace import. */
function planWorkerSource() {
  for (const abs of walk(EDGE_SRC)) {
    if (!abs.endsWith(".ts")) continue;
    const relPath = relative(EDGE_SRC, abs);
    const outAbs = join(OUT, "src", relPath);
    const spec = vendorRuntimeSpecifier(outAbs);
    const rewritten = readFileSync(abs, "utf8").replaceAll(
      '"@almanac/core/runtime"',
      `"${spec}"`,
    );
    plan(outAbs, rewritten);
  }
}

/** Vendor the zod-free core runtime modules + a barrel. */
function planVendoredCore() {
  const base = join(OUT, "src", VENDOR_DIRNAME);
  for (const mod of ["click-id.ts", "posthog.ts", "schema.ts"]) {
    plan(join(base, mod), readFileSync(join(CORE_SRC, mod), "utf8"));
  }
  plan(
    join(base, "runtime.ts"),
    `// SPDX-License-Identifier: MIT
// Vendored from @almanac/core/runtime by scripts/export-worker-template.mjs.
// Do not edit here — edit packages/core and re-run the export.
export * from "./click-id";
export * from "./posthog";
export * from "./schema";
`,
  );
}

function planMigrations() {
  plan(
    join(OUT, "migrations/0001_init.sql"),
    readFileSync(join(CORE_SRC, "../migrations/0001_init.sql"), "utf8"),
  );
}

function planStaticFiles() {
  plan(
    join(OUT, "package.json"),
    `${JSON.stringify(
      {
        name: "almanac-worker-template",
        version: "0.2.0",
        private: true,
        type: "module",
        description:
          "Self-contained Almanac edge Worker — click_id attribution on Cloudflare + PostHog. Deploy with one click.",
        license: "MIT",
        scripts: {
          dev: "wrangler dev",
          // The Deploy to Cloudflare button does NOT auto-apply D1 migrations: it
          // provisions + binds the database but leaves it empty. Chain the migration
          // into `deploy` (run by Workers Builds on every push) so the schema exists
          // before the Worker serves traffic. `DB` is the binding (stable even if the
          // button renames the database); `migrations apply` is idempotent on re-push.
          deploy: "wrangler d1 migrations apply DB --remote && wrangler deploy",
          "db:migrate": "wrangler d1 migrations apply DB --remote",
          typecheck: "tsc --noEmit",
        },
        devDependencies: {
          "@cloudflare/workers-types": "^4.20250101.0",
          typescript: "^5.7.0",
          wrangler: "^4.0.0",
        },
        // Descriptions surfaced in the Deploy button's secret-entry UI. The secret
        // NAMES come from .dev.vars.example (POSTHOG_API_KEY, API_KEY, IP_HASH_SALT);
        // these strings just explain each and how to generate a safe value.
        cloudflare: {
          bindings: {
            POSTHOG_API_KEY: {
              description:
                "Optional. Your PostHog project key (starts with phc_, found in PostHog → Settings → Project). Turns on click + funnel analytics. Leave blank to deploy now and add it later.",
            },
            API_KEY: {
              description:
                "Required to create/manage links and open the dashboard (plain redirects work without it). Make up a long random secret — e.g. run: openssl rand -hex 32 — and keep it private.",
            },
            IP_HASH_SALT: {
              description:
                "Optional but recommended. A random salt so saved visitor-IP hashes can't be reversed. Generate one: openssl rand -hex 32. Leave blank to not store IP hashes.",
            },
          },
        },
      },
      null,
      2,
    )}\n`,
  );

  plan(
    join(OUT, "wrangler.toml"),
    `name = "almanac-edge"
main = "src/index.ts"
compatibility_date = "2025-01-01"

# D1 Ledger — source of truth (clicks, links, identities, conversions, handoff, consent).
# Run \`wrangler d1 create almanac\` and paste the id below.
[[d1_databases]]
binding = "DB"
database_name = "almanac"
database_id = "REPLACE_WITH_YOUR_D1_DATABASE_ID"
migrations_dir = "migrations"

# Hot redirect cache. Run \`wrangler kv namespace create ALMANAC_KV\` and paste the id.
[[kv_namespaces]]
binding = "ALMANAC_KV"
id = "REPLACE_WITH_YOUR_KV_NAMESPACE_ID"

# Analytics Engine — rolling click telemetry (the Tinybird analog). Optional:
# redirects + the D1 fallback work without it; the dashboard stats endpoints use it.
# Deploy-button note: AE datasets are created on first write (nothing to provision),
# so \`wrangler deploy\` ships this binding as-is. If the one-click flow ever rejects an
# unrecognized binding, delete this block — stats fall back to a D1 GROUP BY.
[[analytics_engine_datasets]]
binding = "CLICK_AE"
dataset = "almanac_clicks"

[vars]
POSTHOG_REGION = "us"
# LINK_HOST_ALLOWLIST = "example.com,go.example.com"

[observability.logs]
enabled = true

# Secrets (set via \`wrangler secret put <NAME>\`):
#   POSTHOG_API_KEY       — PostHog project API key (enables click + log events)
#   API_KEY               — bearer/x-api-key for link CRUD endpoints
#   API_KEY_PREVIOUS      — optional; accept the outgoing key during rotation
#   IP_HASH_SALT          — high-entropy random string; REQUIRED to store ip_hash
#   POLAR_WEBHOOK_SECRET  — Polar webhook signing secret (whsec_...)
#   STRIPE_WEBHOOK_SECRET — Stripe webhook signing secret (whsec_...)
#   PADDLE_WEBHOOK_SECRET — Paddle (Billing v2) notification secret
#   META_PIXEL_ID / META_CAPI_TOKEN     — Meta CAPI loopback (consent-gated)
#   GOOGLE_ADS_*                        — Google offline conversions (consent-gated)
#   CF_ACCOUNT_ID / CF_AE_API_TOKEN     — Analytics Engine SQL query API (dashboard stats)
`,
  );

  plan(
    join(OUT, "tsconfig.json"),
    `${JSON.stringify(
      {
        compilerOptions: {
          target: "ES2022",
          module: "ESNext",
          moduleResolution: "Bundler",
          lib: ["ES2022"],
          types: ["@cloudflare/workers-types"],
          strict: true,
          noEmit: true,
          skipLibCheck: true,
          verbatimModuleSyntax: true,
        },
        include: ["src/**/*.ts"],
      },
      null,
      2,
    )}\n`,
  );

  plan(
    join(OUT, ".dev.vars.example"),
    readFileSync(join(ROOT, "apps/edge/.dev.vars.example"), "utf8"),
  );

  plan(join(OUT, "LICENSE"), readFileSync(join(ROOT, "LICENSE"), "utf8"));

  plan(
    join(OUT, "README.md"),
    `# almanac-worker-template

A self-contained [Almanac](https://github.com/october-academy/almanac) edge Worker —
first-party \`click_id\` attribution on **Cloudflare + PostHog only**. Deploy with one click.

> Generated from the Almanac monorepo by \`scripts/export-worker-template.mjs\`.
> \`@almanac/core/runtime\` is vendored under \`src/almanac-core/\` — no \`workspace:*\` deps.

## 5-minute deploy

\`\`\`sh
npm install
npx wrangler d1 create almanac          # paste the id into wrangler.toml
npx wrangler kv namespace create ALMANAC_KV  # paste the id into wrangler.toml
npx wrangler d1 migrations apply almanac --remote
npx wrangler secret put POSTHOG_API_KEY
npx wrangler secret put API_KEY
npx wrangler secret put IP_HASH_SALT
npm run deploy
\`\`\`

See \`.dev.vars.example\` for local \`wrangler dev\` config and the full secret list.

## Endpoints

- \`GET /{shortCode}\` — mint/reuse click_id, 302 redirect, fire personless PostHog \`click\`, insert D1 row
- \`POST /api/links\` — create a short link (API-key gated, host-allowlisted)
- \`POST /api/webhooks/{polar|stripe|paddle}\` — payment webhook → conversion joined back to the click
- \`POST /api/consent\` — record landing-page ad-tracking consent (gates the loopback)
- \`GET /api/receipt/{click_id|user_id}\` — First-Harvest receipt (API-key gated)
- \`GET /api/campaigns\` — per-campaign rollups: clicks, conversions, revenue (API-key gated)

MIT licensed.
`,
  );
}

function build() {
  planWorkerSource();
  planVendoredCore();
  planMigrations();
  planStaticFiles();
}

build();

if (checkMode) {
  let drift = 0;
  for (const [abs, content] of planned) {
    let current = null;
    try {
      current = readFileSync(abs, "utf8");
    } catch {
      current = null;
    }
    if (current !== content) {
      drift++;
      console.error(`drift: ${relative(ROOT, abs)}`);
    }
  }
  if (drift > 0) {
    console.error(
      `\n✗ worker template is out of sync (${drift} file(s)). Run: node scripts/export-worker-template.mjs`,
    );
    process.exit(1);
  }
  console.log("✓ worker template is in sync with the monorepo source.");
} else {
  // Clean the generated tree, then write everything.
  rmSync(join(OUT, "src"), { recursive: true, force: true });
  rmSync(join(OUT, "migrations"), { recursive: true, force: true });
  for (const [abs, content] of planned) {
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content);
  }
  console.log(
    `✓ exported ${planned.size} files to templates/cloudflare-worker/`,
  );
  void cpSync; // reserved for future asset copies
}
