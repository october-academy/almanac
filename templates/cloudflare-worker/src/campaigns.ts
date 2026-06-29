// SPDX-License-Identifier: MIT
/**
 * Campaign view (SPEC §16 v1.0) — per-campaign rollups over the D1 ledger: clicks,
 * paid conversions, revenue (by currency), refunds, and the attribution rate
 * (paid conversions ÷ clicks). A *Season* in the 출처 기록부 worldview. Read-only,
 * API-key gated. Aggregation is in SQL (GROUP BY) so it scales to the 10GB/DB cap.
 */

/** A clicks-per-campaign row from the clicks GROUP BY. */
export interface CampaignClickAgg {
  campaign: string;
  clicks: number;
}

/** A revenue row from the conversions⋈clicks GROUP BY (one per campaign×currency). */
export interface CampaignConvAgg {
  campaign: string;
  currency: string | null;
  paid: number;
  refunds: number;
  revenue: number;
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
  /** paid conversions ÷ clicks, rounded to 4 dp (0 when no clicks). */
  attribution_rate: number;
  revenue: CampaignRevenue[];
}

export interface CampaignReport {
  campaigns: CampaignRollup[];
  totals: {
    campaigns: number;
    clicks: number;
    paid_conversions: number;
  };
}

const NONE = "(none)";

/** Merge the two GROUP BY result sets into a per-campaign report (pure). */
export function assembleCampaignReport(
  clickAgg: CampaignClickAgg[],
  convAgg: CampaignConvAgg[],
): CampaignReport {
  const byCampaign = new Map<string, CampaignRollup>();

  const ensure = (campaign: string): CampaignRollup => {
    const key = campaign || NONE;
    let row = byCampaign.get(key);
    if (!row) {
      row = {
        campaign: key,
        clicks: 0,
        paid_conversions: 0,
        attribution_rate: 0,
        revenue: [],
      };
      byCampaign.set(key, row);
    }
    return row;
  };

  for (const c of clickAgg) ensure(c.campaign).clicks += c.clicks;

  for (const c of convAgg) {
    const row = ensure(c.campaign);
    row.paid_conversions += c.paid;
    if (c.currency && (c.paid > 0 || c.refunds > 0 || c.revenue > 0)) {
      row.revenue.push({
        currency: c.currency,
        paid: c.paid,
        refunds: c.refunds,
        revenue: c.revenue,
      });
    }
  }

  const campaigns = [...byCampaign.values()].map((row) => ({
    ...row,
    revenue: row.revenue.sort((a, b) => a.currency.localeCompare(b.currency)),
    attribution_rate:
      row.clicks > 0
        ? Math.round((row.paid_conversions / row.clicks) * 10000) / 10000
        : 0,
  }));
  // Most clicks first — the campaigns that matter rise to the top.
  campaigns.sort(
    (a, b) => b.clicks - a.clicks || a.campaign.localeCompare(b.campaign),
  );

  return {
    campaigns,
    totals: {
      campaigns: campaigns.length,
      clicks: campaigns.reduce((n, c) => n + c.clicks, 0),
      paid_conversions: campaigns.reduce((n, c) => n + c.paid_conversions, 0),
    },
  };
}

const CLICKS_SQL = `SELECT COALESCE(utm_campaign, '(none)') AS campaign, COUNT(*) AS clicks
FROM clicks GROUP BY campaign`;

const CONV_SQL = `SELECT COALESCE(c.utm_campaign, '(none)') AS campaign,
  conv.currency AS currency,
  SUM(CASE WHEN conv.status = 'paid' THEN 1 ELSE 0 END) AS paid,
  SUM(CASE WHEN conv.status = 'refunded' THEN 1 ELSE 0 END) AS refunds,
  SUM(CASE WHEN conv.status = 'paid' THEN conv.amount ELSE 0 END) AS revenue
FROM conversions conv JOIN clicks c ON conv.click_id = c.click_id
GROUP BY campaign, currency`;

/** Build the campaign report from the D1 ledger. */
export async function buildCampaignReport(
  db: D1Database,
): Promise<CampaignReport> {
  const [clicks, convs] = await Promise.all([
    db.prepare(CLICKS_SQL).all<CampaignClickAgg>(),
    db.prepare(CONV_SQL).all<CampaignConvAgg>(),
  ]);
  return assembleCampaignReport(clicks.results, convs.results);
}
