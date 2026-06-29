// SPDX-License-Identifier: MIT
import { useState } from "react";
import { api, type Range } from "../api";
import { AnalyticsCard } from "../components/AnalyticsCard";
import { SimpleDateRangePicker } from "../components/SimpleDateRangePicker";
import { TimeSeriesChart } from "../components/TimeSeriesChart";
import { AsyncBoundary, Card, useAsync } from "../components/ui";
import { nFormat } from "../lib/format";
import { PageHeader } from "./PageHeader";

export function AnalyticsPage(): React.JSX.Element {
  const [range, setRange] = useState<Range>("7d");
  const ts = useAsync(() => api.timeseries(range), `ts:${range}`);

  return (
    <div className="px-6 py-5">
      <PageHeader
        title="Analytics"
        subtitle="Clicks over time and how they break down."
        actions={<SimpleDateRangePicker value={range} onChange={setRange} />}
      />

      <Card
        className="mb-4"
        title="Clicks"
        right={
          <span className="font-semibold text-lg text-neutral-900 tabular-nums">
            {ts.data ? nFormat(ts.data.total) : "—"}
          </span>
        }
      >
        <div className="px-2 pt-2 pb-1">
          <AsyncBoundary state={ts}>
            {(data) => (
              <TimeSeriesChart series={data.series} interval={data.interval} />
            )}
          </AsyncBoundary>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <AnalyticsCard
          title="Locations"
          range={range}
          dimensions={[{ value: "country", label: "Countries" }]}
        />
        <AnalyticsCard
          title="Devices"
          range={range}
          dimensions={[
            { value: "device", label: "Device" },
            { value: "browser", label: "Browser" },
            { value: "os", label: "OS" },
          ]}
        />
        <AnalyticsCard
          title="Referrers & UTM"
          range={range}
          dimensions={[
            { value: "referrer", label: "Referrer" },
            { value: "utm_source", label: "Source" },
            { value: "utm_medium", label: "Medium" },
            { value: "utm_campaign", label: "Campaign" },
          ]}
        />
        <AnalyticsCard
          title="Destinations"
          range={range}
          dimensions={[{ value: "dest", label: "Destination host" }]}
        />
      </div>
    </div>
  );
}
