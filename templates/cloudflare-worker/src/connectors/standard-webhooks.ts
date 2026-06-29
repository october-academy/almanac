// SPDX-License-Identifier: MIT
/**
 * Standard Webhooks verification (https://www.standardwebhooks.com) — the scheme
 * Polar uses. Signature base is `${id}.${timestamp}.${payload}`, HMAC-SHA256 with
 * the base64-decoded secret, compared base64. The `webhook-signature` header is a
 * space-separated list of `v<version>,<sig>` entries; any matching `v1` entry passes.
 */
import { base64Decode, constantTimeEqual, hmacSha256Base64 } from "./hmac";

export interface StandardWebhookHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

/** Pull the three Standard Webhooks headers (case-insensitive via Headers). */
export function readStandardWebhookHeaders(
  headers: Headers,
): StandardWebhookHeaders {
  return {
    id: headers.get("webhook-id"),
    timestamp: headers.get("webhook-timestamp"),
    signature: headers.get("webhook-signature"),
  };
}

/** Decode the signing key: strip an optional `whsec_` prefix, then base64-decode. */
function decodeSecret(secret: string): Uint8Array {
  const raw = secret.startsWith("whsec_")
    ? secret.slice("whsec_".length)
    : secret;
  return base64Decode(raw);
}

export interface VerifyStandardWebhookOptions {
  secret: string;
  payload: string;
  headers: StandardWebhookHeaders;
  /** Replay window in seconds (default 300 = ±5 min). 0 disables the check. */
  toleranceSec?: number;
  /** Current unix time in seconds — injectable for tests. */
  nowSec?: number;
}

/**
 * Verify a Standard Webhooks signature. Returns false (never throws) on any
 * missing header, malformed secret, stale timestamp, or signature mismatch.
 */
export async function verifyStandardWebhook(
  opts: VerifyStandardWebhookOptions,
): Promise<boolean> {
  const { id, timestamp, signature } = opts.headers;
  if (!id || !timestamp || !signature) return false;

  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;

  const tolerance = opts.toleranceSec ?? 300;
  if (tolerance > 0) {
    const now = opts.nowSec ?? Math.floor(Date.now() / 1000);
    if (Math.abs(now - ts) > tolerance) return false;
  }

  let key: Uint8Array;
  try {
    key = decodeSecret(opts.secret);
  } catch {
    return false;
  }
  if (key.length === 0) return false;

  const signedContent = `${id}.${timestamp}.${opts.payload}`;
  let expected: string;
  try {
    expected = await hmacSha256Base64(key, signedContent);
  } catch {
    return false;
  }

  // The header is space-separated `v1,<sig>` entries; match any v1 signature.
  for (const entry of signature.split(" ")) {
    const comma = entry.indexOf(",");
    if (comma === -1) continue;
    const version = entry.slice(0, comma);
    const sig = entry.slice(comma + 1);
    if (version === "v1" && constantTimeEqual(sig, expected)) return true;
  }
  return false;
}
