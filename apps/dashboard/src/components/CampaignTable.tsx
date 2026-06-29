// SPDX-License-Identifier: MIT
import type { CampaignRollup } from "../api";
import { currencyFormat, nFormat, percentFormat } from "../lib/format";
import { EmptyState } from "./ui";

function revenueLabel(revenue: CampaignRollup["revenue"]): string {
  if (revenue.length === 0) return "—";
  return revenue.map((r) => currencyFormat(r.revenue, r.currency)).join(" · ");
}

export function CampaignTable({
  campaigns,
}: {
  campaigns: CampaignRollup[];
}): React.JSX.Element {
  if (campaigns.length === 0) {
    return (
      <EmptyState
        title="No campaigns yet"
        hint="Clicks tagged with a utm_campaign roll up here."
      />
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-neutral-100 border-b text-left text-neutral-400 text-xs">
            <th className="px-4 py-2 font-medium">Campaign</th>
            <th className="px-4 py-2 text-right font-medium">Clicks</th>
            <th className="px-4 py-2 text-right font-medium">Conversions</th>
            <th className="px-4 py-2 text-right font-medium">Attribution</th>
            <th className="px-4 py-2 text-right font-medium">Revenue</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-neutral-50">
          {campaigns.map((c) => (
            <tr key={c.campaign} className="hover:bg-neutral-50">
              <td className="px-4 py-2.5 font-medium text-neutral-800">
                {c.campaign}
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums">
                {nFormat(c.clicks)}
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums">
                {nFormat(c.paid_conversions)}
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums text-neutral-600">
                {percentFormat(c.attribution_rate)}
              </td>
              <td className="px-4 py-2.5 text-right font-medium text-neutral-800 tabular-nums">
                {revenueLabel(c.revenue)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
