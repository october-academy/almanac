// SPDX-License-Identifier: MIT
/**
 * API client. All calls are same-origin to /api/* — the dashboard-proxy Worker
 * injects the Almanac API key server-side, so no secret ever reaches the browser.
 */

export type Range = "24h" | "7d" | "30d" | "90d";
export const RANGES: { value: Range; label: string }[] = [
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "90d", label: "90 days" },
];

export type Dimension =
  | "country"
  | "device"
  | "browser"
  | "os"
  | "referrer"
  | "dest"
  | "utm_source"
  | "utm_medium"
  | "utm_campaign";

export interface LinkRow {
  short_code: string;
  short_url: string;
  target_url: string;
  target_host: string | null;
  campaign: string | null;
  channel: string | null;
  created_at: number;
  archived: number;
  clicks: number;
}
export interface LinksResponse {
  range: Range;
  links: LinkRow[];
}

export interface TimePoint {
  t: number;
  clicks: number;
}
export interface TimeseriesResponse {
  range: Range;
  interval: "hour" | "day";
  series: TimePoint[];
  total: number;
}

export interface BreakdownItem {
  label: string;
  clicks: number;
  share: number;
}
export interface BreakdownResponse {
  dimension: Dimension;
  range: Range;
  total: number;
  items: BreakdownItem[];
}

export interface CampaignRevenue {
  currency: string;
  paid: number;
  refunds: number;
  revenue: number;
}
export interface CampaignRollup {
  campaign: string;
  clicks: number;
  paid_conversions: number;
  attribution_rate: number;
  revenue: CampaignRevenue[];
}
export interface CampaignReport {
  campaigns: CampaignRollup[];
  totals: { campaigns: number; clicks: number; paid_conversions: number };
}

export interface Receipt {
  click_id: string;
  found: boolean;
  attributed: boolean;
  click: {
    short_code: string | null;
    surface: string | null;
    target_host: string | null;
    utm_source: string | null;
    utm_campaign: string | null;
    country: string | null;
    has_gclid: boolean;
    has_fbclid: boolean;
    created_at: number;
  } | null;
  user_ids: string[];
  path: string[];
  conversions: {
    provider: string | null;
    kind: string | null;
    amount: number | null;
    currency: string | null;
    status: string | null;
    created_at: number;
  }[];
  first_harvest: {
    provider: string | null;
    amount: number | null;
    currency: string | null;
    kind: string | null;
    at: number;
    days_from_click: number | null;
  } | null;
}

export interface CreateLinkInput {
  shortCode: string;
  targetUrl: string;
  campaign?: string;
  channel?: string;
  ogTitle?: string;
  ogDescription?: string;
  ogImageUrl?: string;
}

class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = (await res.json()) as { error?: string };
      if (body.error) detail = body.error;
    } catch {
      // non-JSON error body
    }
    throw new ApiError(res.status, detail);
  }
  return (await res.json()) as T;
}

const qs = (params: Record<string, string | undefined>): string => {
  const parts = Object.entries(params).filter(([, v]) => v !== undefined);
  return parts.length
    ? `?${parts.map(([k, v]) => `${k}=${encodeURIComponent(v as string)}`).join("&")}`
    : "";
};

export const api = {
  /** Exchange the admin token for a session cookie (set HttpOnly by the proxy). */
  login: (token: string) =>
    req<{ ok: boolean }>("/session", {
      method: "POST",
      body: JSON.stringify({ token }),
    }),
  /** Cheap authenticated probe — throws ApiError(401) when no valid session. */
  ping: () => req<LinksResponse>(`/links${qs({ range: "24h", limit: "1" })}`),
  links: (range: Range) => req<LinksResponse>(`/links${qs({ range })}`),
  createLink: (input: CreateLinkInput) =>
    req<{ shortUrl: string; shortCode: string }>("/links", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  deleteLink: (shortCode: string) =>
    req<{ shortCode: string; deleted: boolean }>("/links", {
      method: "DELETE",
      body: JSON.stringify({ shortCode }),
    }),
  timeseries: (range: Range, shortCode?: string) =>
    req<TimeseriesResponse>(
      `/stats/timeseries${qs({ range, short_code: shortCode })}`,
    ),
  breakdown: (dimension: Dimension, range: Range, shortCode?: string) =>
    req<BreakdownResponse>(
      `/stats/breakdown${qs({ dimension, range, short_code: shortCode })}`,
    ),
  campaigns: () => req<CampaignReport>("/campaigns"),
  receipt: (id: string) => req<Receipt>(`/receipt/${encodeURIComponent(id)}`),
};

export { ApiError };
