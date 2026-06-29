// SPDX-License-Identifier: MIT
/**
 * Edge-side PostHog send. Shapes come from @almanac/core (pure builders); this
 * module only performs the fetch and must be awaited inside ctx.waitUntil() so the
 * Worker doesn't terminate the in-flight request.
 */
import {
  buildClickEvent,
  buildIdentifiedEvent,
  buildIdentifyEvent,
  type EventProperties,
  type PostHogRegion,
  posthogIngestUrl,
} from "./almanac-core/runtime";

interface PostHogEnv {
  POSTHOG_API_KEY?: string;
  POSTHOG_REGION?: string;
}

function region(env: PostHogEnv): PostHogRegion {
  return env.POSTHOG_REGION === "eu" ? "eu" : "us";
}

async function postEvent(env: PostHogEnv, body: unknown): Promise<void> {
  try {
    const res = await fetch(posthogIngestUrl(region(env)), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      console.warn(`[posthog] event rejected (${res.status})`);
    }
  } catch (err) {
    console.warn("[posthog] event failed:", err);
  }
}

/**
 * Fire the personless `click` event (distinct_id = click_id). No-op without an API
 * key. `properties` must already be consent-safe (no raw IP / gclid / fbclid).
 */
export async function sendClick(
  env: PostHogEnv,
  clickId: string,
  properties: EventProperties,
): Promise<void> {
  if (!env.POSTHOG_API_KEY) return;
  const body = buildClickEvent({
    apiKey: env.POSTHOG_API_KEY,
    clickId,
    properties,
  });
  await postEvent(env, body);
}

/**
 * Fire `$identify { distinct_id: user_id, $anon_distinct_id: click_id }` to merge
 * the anonymous click person into the user. The connector fires this as a
 * server-side safety net so a payment stitches click→user even when the in-app
 * identify never ran. No-op without an API key.
 */
export async function sendIdentify(
  env: PostHogEnv,
  userId: string,
  clickId: string,
): Promise<void> {
  if (!env.POSTHOG_API_KEY) return;
  const body = buildIdentifyEvent({
    apiKey: env.POSTHOG_API_KEY,
    userId,
    clickId,
  });
  await postEvent(env, body);
}

/**
 * Fire an identified event (e.g. `payment` / `refund`) keyed on user_id, attaching
 * the originating click_id so the conversion is attributable. No-op without a key.
 */
export async function sendIdentifiedEvent(
  env: PostHogEnv,
  event: string,
  distinctId: string,
  properties: EventProperties,
): Promise<void> {
  if (!env.POSTHOG_API_KEY) return;
  const body = buildIdentifiedEvent({
    apiKey: env.POSTHOG_API_KEY,
    event,
    userId: distinctId,
    properties,
  });
  await postEvent(env, body);
}
