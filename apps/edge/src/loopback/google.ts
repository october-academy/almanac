// SPDX-License-Identifier: MIT
/**
 * Google offline conversion import (SPEC §9). Uploads a `gclid` conversion via the
 * Google Ads API `uploadClickConversions`, so Google attributes the offline/first
 * revenue to the ad click. The shared `event_id` is sent as `orderId` for dedup.
 *
 * Auth: the operator supplies an OAuth access token (refreshed out-of-band) plus the
 * developer token + customer + conversion-action ids. No-op when any are missing.
 * Note: GCLID uploads migrate to the Data Manager API (2026-06-15) — the payload
 * shape is the stable part; swap the endpoint when migrating.
 */
import type { ConfirmedConversion } from "./types";

export interface GoogleEnv {
  GOOGLE_ADS_CUSTOMER_ID?: string;
  GOOGLE_ADS_DEVELOPER_TOKEN?: string;
  GOOGLE_ADS_ACCESS_TOKEN?: string;
  GOOGLE_ADS_CONVERSION_ACTION_ID?: string;
  GOOGLE_ADS_LOGIN_CUSTOMER_ID?: string;
  GOOGLE_ADS_API_VERSION?: string;
}

/** Google Ads datetime: `yyyy-MM-dd HH:mm:ss+00:00` (UTC). */
export function googleConversionDateTime(eventTimeSec: number): string {
  const d = new Date(eventTimeSec * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ` +
    `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}+00:00`
  );
}

export interface GoogleConversionParams {
  customerId: string;
  conversionActionId: string;
  gclid: string;
  eventTimeSec: number;
  value: number;
  currency: string;
  orderId: string;
}

/** Build the `uploadClickConversions` request body (pure). */
export function buildGoogleConversionsBody(
  params: GoogleConversionParams,
): Record<string, unknown> {
  return {
    conversions: [
      {
        gclid: params.gclid,
        conversionAction: `customers/${params.customerId}/conversionActions/${params.conversionActionId}`,
        conversionDateTime: googleConversionDateTime(params.eventTimeSec),
        conversionValue: params.value,
        currencyCode: params.currency.toUpperCase(),
        orderId: params.orderId,
      },
    ],
    partialFailure: true,
  };
}

function apiVersion(env: GoogleEnv): string {
  return env.GOOGLE_ADS_API_VERSION ?? "v18";
}

/** Upload a gclid conversion to Google Ads. Resolves false (no-op) when unconfigured. */
export async function sendGoogleOfflineConversion(
  env: GoogleEnv,
  conversion: ConfirmedConversion,
): Promise<boolean> {
  if (
    !env.GOOGLE_ADS_CUSTOMER_ID ||
    !env.GOOGLE_ADS_DEVELOPER_TOKEN ||
    !env.GOOGLE_ADS_ACCESS_TOKEN ||
    !env.GOOGLE_ADS_CONVERSION_ACTION_ID
  ) {
    return false;
  }
  if (!conversion.gclid) return false;

  const body = buildGoogleConversionsBody({
    customerId: env.GOOGLE_ADS_CUSTOMER_ID,
    conversionActionId: env.GOOGLE_ADS_CONVERSION_ACTION_ID,
    gclid: conversion.gclid,
    eventTimeSec: conversion.eventTimeSec,
    value: conversion.value,
    currency: conversion.currency,
    orderId: conversion.eventId,
  });

  const url = `https://googleads.googleapis.com/${apiVersion(env)}/customers/${env.GOOGLE_ADS_CUSTOMER_ID}:uploadClickConversions`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${env.GOOGLE_ADS_ACCESS_TOKEN}`,
    "developer-token": env.GOOGLE_ADS_DEVELOPER_TOKEN,
  };
  if (env.GOOGLE_ADS_LOGIN_CUSTOMER_ID) {
    headers["login-customer-id"] = env.GOOGLE_ADS_LOGIN_CUSTOMER_ID;
  }

  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    console.warn(`[loopback:google] rejected (${res.status})`);
    return false;
  }
  return true;
}
