// SPDX-License-Identifier: MIT
/**
 * Meta Conversions API (CAPI). Sends a server-side `Purchase` with `fbc`/`fbclid` +
 * hashed PII so Meta attributes the conversion to the ad click. Deduped with the
 * Pixel via a shared `event_id`. Implemented in-Worker (not via PostHog's destination)
 * for control + cost (SPEC §9). No-op without `META_PIXEL_ID` + `META_CAPI_TOKEN`.
 */
import { normalizeEmail, sha256Hex } from "./hash";
import type { ConfirmedConversion } from "./types";

export interface MetaEnv {
  META_PIXEL_ID?: string;
  META_CAPI_TOKEN?: string;
  META_API_VERSION?: string;
}

/** Build `fbc` from a raw fbclid: `fb.1.<clickTimeMs>.<fbclid>` (Meta's format). */
export function buildFbc(fbclid: string, eventTimeSec: number): string {
  return `fb.1.${eventTimeSec * 1000}.${fbclid}`;
}

export interface MetaCapiParams {
  pixelId: string;
  eventId: string;
  eventTimeSec: number;
  value: number;
  currency: string;
  fbc?: string;
  hashedEmail?: string;
  sourceUrl?: string;
}

/** Build the CAPI request body (pure; PII must already be hashed). */
export function buildMetaCapiBody(
  params: MetaCapiParams,
): Record<string, unknown> {
  const userData: Record<string, unknown> = {};
  if (params.fbc) userData.fbc = params.fbc;
  if (params.hashedEmail) userData.em = [params.hashedEmail];

  return {
    data: [
      {
        event_name: "Purchase",
        event_time: params.eventTimeSec,
        event_id: params.eventId,
        action_source: "website",
        ...(params.sourceUrl ? { event_source_url: params.sourceUrl } : {}),
        user_data: userData,
        custom_data: {
          currency: params.currency.toUpperCase(),
          value: params.value,
        },
      },
    ],
  };
}

function apiVersion(env: MetaEnv): string {
  return env.META_API_VERSION ?? "v21.0";
}

/** Send a conversion to Meta CAPI. Resolves to false (no-op) when unconfigured. */
export async function sendMetaCapi(
  env: MetaEnv,
  conversion: ConfirmedConversion,
): Promise<boolean> {
  if (!env.META_PIXEL_ID || !env.META_CAPI_TOKEN) return false;
  if (!conversion.fbclid) return false; // nothing to attribute on Meta's side

  const hashedEmail = conversion.email
    ? await sha256Hex(normalizeEmail(conversion.email))
    : undefined;

  const body = buildMetaCapiBody({
    pixelId: env.META_PIXEL_ID,
    eventId: conversion.eventId,
    eventTimeSec: conversion.eventTimeSec,
    value: conversion.value,
    currency: conversion.currency,
    fbc: buildFbc(conversion.fbclid, conversion.eventTimeSec),
    hashedEmail,
    sourceUrl: conversion.sourceUrl,
  });

  const url = `https://graph.facebook.com/${apiVersion(env)}/${env.META_PIXEL_ID}/events?access_token=${encodeURIComponent(env.META_CAPI_TOKEN)}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    console.warn(`[loopback:meta] rejected (${res.status})`);
    return false;
  }
  return true;
}
