// SPDX-License-Identifier: MIT
import type { ReactNode } from "react";

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: ReactNode;
}): React.JSX.Element {
  return (
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h1 className="font-semibold text-neutral-900 text-xl">{title}</h1>
        {subtitle && (
          <p className="mt-0.5 text-neutral-500 text-sm">{subtitle}</p>
        )}
      </div>
      <div className="flex items-center gap-2">{actions}</div>
    </header>
  );
}
