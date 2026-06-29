// SPDX-License-Identifier: MIT
import { api, type CampaignReport } from "../api";
import { CampaignTable } from "../components/CampaignTable";
import { type Kpi, KpiTiles } from "../components/KpiTiles";
import { ReceiptPanel } from "../components/ReceiptPanel";
import { AsyncBoundary, Card, useAsync } from "../components/ui";
import { currencyFormat, nFormat, percentFormat } from "../lib/format";
import { PageHeader } from "./PageHeader";

function kpisFor(report: CampaignReport): Kpi[] {
  const { totals } = report;
  const revenueByCurrency = new Map<string, number>();
  for (const c of report.campaigns) {
    for (const r of c.revenue) {
      revenueByCurrency.set(
        r.currency,
        (revenueByCurrency.get(r.currency) ?? 0) + r.revenue,
      );
    }
  }
  const revenue =
    revenueByCurrency.size > 0
      ? [...revenueByCurrency.entries()]
          .map(([cur, amt]) => currencyFormat(amt, cur))
          .join(" · ")
      : "—";
  const rate = totals.clicks > 0 ? totals.paid_conversions / totals.clicks : 0;

  return [
    { label: "Total clicks", value: nFormat(totals.clicks) },
    { label: "Paid conversions", value: nFormat(totals.paid_conversions) },
    { label: "Revenue", value: revenue },
    { label: "Attribution rate", value: percentFormat(rate) },
  ];
}

export function ConversionsPage(): React.JSX.Element {
  const report = useAsync(() => api.campaigns(), "campaigns");

  return (
    <div className="px-6 py-5">
      <PageHeader
        title="Conversions"
        subtitle="Where your first users and first revenue came from."
      />

      <AsyncBoundary state={report}>
        {(data) => (
          <div className="flex flex-col gap-4">
            <KpiTiles kpis={kpisFor(data)} />
            <Card title="Campaigns">
              <CampaignTable campaigns={data.campaigns} />
            </Card>
          </div>
        )}
      </AsyncBoundary>

      <div className="mt-4">
        <ReceiptPanel />
      </div>
    </div>
  );
}
