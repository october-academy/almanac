// SPDX-License-Identifier: MIT
import { almanacBootstrap, captureClickId, initAlmanac } from "@almanac/web";
/**
 * Minimal browser integration: the landing page of a product whose ad/link click
 * went through the Almanac edge. Run with a bundler (e.g. `bunx vite`) and open
 * `index.html` with `?almanac_cid=<uuid>` to simulate an inbound click.
 *
 * The whole spine, on the client:
 *   1. captureClickId() recovers the id the edge carried in.
 *   2. posthog.init({ bootstrap }) makes the anon distinct_id = click_id.
 *   3. identify(userId) on signup merges the anonymous click into the user.
 */
import posthog from "posthog-js";

// Replace with your PostHog project key + host.
const POSTHOG_KEY = "phc_REPLACE_ME";
const POSTHOG_HOST = "https://us.i.posthog.com";

const clickId = captureClickId();

posthog.init(POSTHOG_KEY, {
  api_host: POSTHOG_HOST,
  bootstrap: almanacBootstrap(clickId),
});

const almanac = initAlmanac(posthog, { clickId });

// Fire a landing_view as soon as the page loads.
almanac.capture("landing_view", { has_click: clickId !== null });

function onSignup(userId: string): void {
  // Closes the attribution join: click_id → user_id.
  almanac.identify(userId, { signed_up_at: new Date().toISOString() });
  almanac.capture("signup");
  const status = document.querySelector("#status");
  if (status) {
    status.textContent = clickId
      ? `Signed up as ${userId} — click_id ${clickId} merged into this user.`
      : `Signed up as ${userId} — no Almanac click to attribute.`;
  }
}

document.querySelector("#signup")?.addEventListener("click", () => {
  onSignup(`user_${Date.now()}`);
});
