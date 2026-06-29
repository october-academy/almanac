// SPDX-License-Identifier: MIT
export interface Kpi {
  label: string;
  value: string;
  sub?: string;
}

export function KpiTiles({ kpis }: { kpis: Kpi[] }): React.JSX.Element {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {kpis.map((kpi) => (
        <div
          key={kpi.label}
          className="rounded-lg border border-neutral-200 bg-white px-4 py-3"
        >
          <div className="text-neutral-500 text-xs">{kpi.label}</div>
          <div className="mt-1 font-semibold text-2xl text-neutral-900 tabular-nums">
            {kpi.value}
          </div>
          {kpi.sub && (
            <div className="mt-0.5 text-neutral-400 text-xs">{kpi.sub}</div>
          )}
        </div>
      ))}
    </div>
  );
}
