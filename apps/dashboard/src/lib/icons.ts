// SPDX-License-Identifier: MIT
/** Leading-icon helpers for the BarList rows (favicons, flags, device glyphs). */

/** Google s2 favicon for a host (Dub's GOOGLE_FAVICON_URL approach). */
export function faviconUrl(host: string | null): string | null {
  if (!host) return null;
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`;
}

/** ISO-3166 alpha-2 country code → flag emoji (regional indicators). */
export function flagEmoji(code: string): string {
  if (!/^[A-Za-z]{2}$/.test(code)) return "🌐";
  const A = 0x1f1e6;
  const up = code.toUpperCase();
  return (
    String.fromCodePoint(A + (up.charCodeAt(0) - 65)) +
    String.fromCodePoint(A + (up.charCodeAt(1) - 65))
  );
}

const DEVICE_GLYPH: Record<string, string> = {
  desktop: "🖥️",
  mobile: "📱",
  tablet: "📲",
};

export function deviceGlyph(label: string): string {
  return DEVICE_GLYPH[label.toLowerCase()] ?? "•";
}
