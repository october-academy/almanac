// SPDX-License-Identifier: MIT
/**
 * PII normalization + hashing for ad-platform loopback. Meta CAPI requires SHA-256
 * (hex) of normalized user data; only hashed PII ever leaves the edge.
 */

/** Meta/Google email normalization: trim + lowercase. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** SHA-256 of `value`, lowercase hex (Web Crypto; bundle-safe). */
export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
