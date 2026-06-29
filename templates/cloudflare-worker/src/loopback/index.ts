// SPDX-License-Identifier: MIT
/**
 * Ad-platform loopback dispatcher (SPEC §9). Fires Meta CAPI + Google offline in
 * parallel; each rail no-ops when its credentials/click-id are absent. The caller
 * (the conversion handler) MUST gate this on landing-page consent (SPEC §11) and
 * pass first-party gclid/fbclid read from the D1 click row.
 */

import { sendGoogleOfflineConversion } from "./google";
import { sendMetaCapi } from "./meta";
import type { ConfirmedConversion } from "./types";

export type { ConfirmedConversion } from "./types";

export interface LoopbackEnv {
  META_PIXEL_ID?: string;
  META_CAPI_TOKEN?: string;
  META_API_VERSION?: string;
  GOOGLE_ADS_CUSTOMER_ID?: string;
  GOOGLE_ADS_DEVELOPER_TOKEN?: string;
  GOOGLE_ADS_ACCESS_TOKEN?: string;
  GOOGLE_ADS_CONVERSION_ACTION_ID?: string;
  GOOGLE_ADS_LOGIN_CUSTOMER_ID?: string;
  GOOGLE_ADS_API_VERSION?: string;
}

export interface LoopbackResult {
  meta: boolean;
  google: boolean;
}

/** Push a confirmed, consented conversion to every configured ad platform. */
export async function dispatchLoopback(
  env: LoopbackEnv,
  conversion: ConfirmedConversion,
): Promise<LoopbackResult> {
  const [meta, google] = await Promise.all([
    sendMetaCapi(env, conversion).catch((err) => {
      console.warn("[loopback:meta] failed:", err);
      return false;
    }),
    sendGoogleOfflineConversion(env, conversion).catch((err) => {
      console.warn("[loopback:google] failed:", err);
      return false;
    }),
  ]);
  return { meta, google };
}
