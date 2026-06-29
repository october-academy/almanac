// SPDX-License-Identifier: MIT
/**
 * PostHog capture payload builders — pure, zod-free, bundle-safe for the Worker.
 *
 * Two events carry the whole attribution spine:
 *   1. personless `click` (edge): distinct_id = click_id, $process_person_profile:false
 *   2. `$identify` (signup):      distinct_id = user_id, $anon_distinct_id = click_id
 *
 * The builders only shape the JSON; the actual POST (fetch + waitUntil) lives in
 * the consumer (Worker / browser SDK) so this module stays trivially testable.
 */

/** PostHog ingestion regions. */
export type PostHogRegion = "us" | "eu";

/** Personless ingest endpoint (`/i/v0/e/`) — ~4× cheaper, no person profile. */
export function posthogIngestUrl(region: PostHogRegion = "us"): string {
  const host =
    region === "eu" ? "https://eu.i.posthog.com" : "https://us.i.posthog.com";
  return `${host}/i/v0/e/`;
}

/** Arbitrary event properties; known attribution keys are typed for convenience. */
export interface EventProperties {
  surface?: string;
  season?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  gclid?: string;
  fbclid?: string;
  ttclid?: string;
  msclkid?: string;
  li_fat_id?: string;
  referrer?: string;
  [key: string]: unknown;
}

export interface PostHogEventBody {
  api_key: string;
  event: string;
  distinct_id: string;
  properties: Record<string, unknown>;
  timestamp: string;
}

function nowIso(timestamp?: string): string {
  return timestamp ?? new Date().toISOString();
}

/**
 * Build the personless `click` event. `$process_person_profile: false` keeps it
 * cheap and prevents PostHog from creating a person for the anonymous click — the
 * person is created later, at `$identify`, and the click is merged into it.
 *
 * IMPORTANT: callers must pass a UUID click_id that has passed `isSafeDistinctId`.
 */
export function buildClickEvent(params: {
  apiKey: string;
  clickId: string;
  properties?: EventProperties;
  timestamp?: string;
}): PostHogEventBody {
  return {
    api_key: params.apiKey,
    event: "click",
    distinct_id: params.clickId,
    properties: {
      $process_person_profile: false,
      ...params.properties,
    },
    timestamp: nowIso(params.timestamp),
  };
}

/**
 * Build the `$identify` event that merges the anonymous click person (click_id)
 * into the identified user (user_id). Server-side identify does NOT auto-infer the
 * anon session, so `$anon_distinct_id` MUST be passed explicitly.
 */
export function buildIdentifyEvent(params: {
  apiKey: string;
  userId: string;
  clickId: string;
  set?: Record<string, unknown>;
  setOnce?: Record<string, unknown>;
  timestamp?: string;
}): PostHogEventBody {
  return {
    api_key: params.apiKey,
    event: "$identify",
    distinct_id: params.userId,
    properties: {
      $anon_distinct_id: params.clickId,
      ...(params.set ? { $set: params.set } : {}),
      ...(params.setOnce ? { $set_once: params.setOnce } : {}),
    },
    timestamp: nowIso(params.timestamp),
  };
}

/**
 * Build an arbitrary identified event (e.g. `payment`) keyed on user_id. Used by
 * payment connectors (v0.2+) to attach revenue to the merged person.
 */
export function buildIdentifiedEvent(params: {
  apiKey: string;
  event: string;
  userId: string;
  properties?: EventProperties;
  timestamp?: string;
}): PostHogEventBody {
  return {
    api_key: params.apiKey,
    event: params.event,
    distinct_id: params.userId,
    properties: { ...params.properties },
    timestamp: nowIso(params.timestamp),
  };
}
