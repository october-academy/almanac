// SPDX-License-Identifier: MIT
/** A tabbed breakdown card (Dub's AnalyticsCard) — switches dimension, shows a BarList. */
import { type ReactNode, useState } from "react";
import { api, type Dimension, type Range } from "../api";
import { deviceGlyph, faviconUrl, flagEmoji } from "../lib/icons";
import { BarList } from "./BarList";
import { AsyncBoundary, Card, Tabs, useAsync } from "./ui";

function iconFor(dimension: Dimension, label: string): ReactNode {
  if (dimension === "country") return <span>{flagEmoji(label)}</span>;
  if (dimension === "device") return <span>{deviceGlyph(label)}</span>;
  if (dimension === "referrer" || dimension === "dest") {
    const src = faviconUrl(label);
    return src ? (
      <img src={src} alt="" width={16} height={16} className="rounded-sm" />
    ) : (
      <span>🔗</span>
    );
  }
  return null;
}

export function AnalyticsCard({
  title,
  dimensions,
  range,
  shortCode,
}: {
  title: string;
  dimensions: { value: Dimension; label: string }[];
  range: Range;
  shortCode?: string;
}): React.JSX.Element {
  const first = dimensions[0]?.value ?? "country";
  const [dim, setDim] = useState<Dimension>(first);
  const state = useAsync(
    () => api.breakdown(dim, range, shortCode),
    `${title}:${dim}:${range}:${shortCode ?? ""}`,
  );

  const hasTabs = dimensions.length > 1;
  return (
    <Card
      title={title}
      right={
        hasTabs ? (
          <Tabs tabs={dimensions} active={dim} onChange={setDim} />
        ) : undefined
      }
    >
      <AsyncBoundary state={state}>
        {(data) => (
          <BarList
            items={data.items}
            renderIcon={(label) => iconFor(dim, label)}
          />
        )}
      </AsyncBoundary>
    </Card>
  );
}
