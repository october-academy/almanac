// SPDX-License-Identifier: MIT
/** Dub-style animated horizontal bar list with leading icons + value/percent. */
import type { ReactNode } from "react";
import type { BreakdownItem } from "../api";
import { nFormat, percentFormat } from "../lib/format";
import { EmptyState } from "./ui";

export function BarList({
  items,
  renderIcon,
  emptyLabel = "No data in this range",
}: {
  items: BreakdownItem[];
  renderIcon?: (label: string) => ReactNode;
  emptyLabel?: string;
}): React.JSX.Element {
  if (items.length === 0) return <EmptyState title={emptyLabel} />;
  const max = Math.max(1, ...items.map((i) => i.clicks));

  return (
    <ul className="flex flex-col gap-1 p-2">
      {items.map((item) => (
        <li key={item.label} className="group relative">
          <div className="flex items-center justify-between rounded-md px-2 py-1.5">
            <div className="z-10 flex min-w-0 items-center gap-2">
              {renderIcon && (
                <span className="flex h-4 w-4 items-center justify-center text-xs">
                  {renderIcon(item.label)}
                </span>
              )}
              <span className="truncate text-neutral-700 text-sm">
                {item.label || "(none)"}
              </span>
            </div>
            <div className="z-10 flex items-center gap-2 pl-2 text-sm tabular-nums">
              <span className="text-neutral-400 text-xs opacity-0 transition-opacity group-hover:opacity-100">
                {percentFormat(item.share)}
              </span>
              <span className="font-medium text-neutral-800">
                {nFormat(item.clicks)}
              </span>
            </div>
          </div>
          <div
            className="absolute inset-y-0 left-0 rounded-md bg-brand-violet/10 transition-all duration-300 group-hover:bg-brand-violet/15"
            style={{ width: `${(item.clicks / max) * 100}%` }}
          />
        </li>
      ))}
    </ul>
  );
}
