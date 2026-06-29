// SPDX-License-Identifier: MIT
/** Display formatters (compact numbers, currency in minor units, dates, percents). */

export function nFormat(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${trim(n / 1000)}K`;
  if (n < 1_000_000_000) return `${trim(n / 1_000_000)}M`;
  return `${trim(n / 1_000_000_000)}B`;
}

function trim(n: number): string {
  return n.toFixed(1).replace(/\.0$/, "");
}

/** Minor units (cents) + ISO currency → localized currency string. */
export function currencyFormat(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(minor / 100);
  } catch {
    return `${(minor / 100).toFixed(2)} ${currency.toUpperCase()}`;
  }
}

export function percentFormat(share: number): string {
  return `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;
}

export function dateFormat(ms: number): string {
  return new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Unix-seconds bucket → short axis/tooltip label. */
export function bucketLabel(unixSec: number, interval: "hour" | "day"): string {
  const d = new Date(unixSec * 1000);
  return interval === "hour"
    ? d.toLocaleTimeString("en-US", { hour: "numeric", hour12: true })
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
