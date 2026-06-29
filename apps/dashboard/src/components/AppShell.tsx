// SPDX-License-Identifier: MIT
import type { ReactNode } from "react";

export type View = "links" | "analytics" | "conversions";

const NAV: { view: View; label: string; icon: string }[] = [
  { view: "links", label: "Links", icon: "🔗" },
  { view: "analytics", label: "Analytics", icon: "📈" },
  { view: "conversions", label: "Conversions", icon: "🌾" },
];

export function AppShell({
  view,
  onNavigate,
  children,
}: {
  view: View;
  onNavigate: (view: View) => void;
  children: ReactNode;
}): React.JSX.Element {
  return (
    <div className="flex min-h-full">
      <aside className="flex w-56 shrink-0 flex-col border-neutral-200 border-r bg-white">
        <div className="flex items-center gap-2 px-5 py-4">
          <div className="h-6 w-6 rounded-md bg-gradient-to-br from-brand-violet to-brand-pink" />
          <span className="font-semibold text-neutral-900">Almanac</span>
        </div>
        <nav className="flex flex-1 flex-col gap-0.5 px-2">
          {NAV.map((item) => (
            <button
              key={item.view}
              type="button"
              aria-current={view === item.view ? "page" : undefined}
              onClick={() => onNavigate(item.view)}
              className={`flex items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm transition-colors ${
                view === item.view
                  ? "bg-neutral-100 font-medium text-neutral-900"
                  : "text-neutral-500 hover:bg-neutral-50 hover:text-neutral-800"
              }`}
            >
              <span aria-hidden>{item.icon}</span>
              {item.label}
            </button>
          ))}
        </nav>
        <a
          href="https://posthog.com"
          target="_blank"
          rel="noreferrer"
          className="mx-2 mb-3 rounded-md px-3 py-2 text-neutral-400 text-xs hover:bg-neutral-50 hover:text-neutral-600"
        >
          Funnels &amp; retention in PostHog ↗
        </a>
      </aside>
      <main className="min-w-0 flex-1 overflow-x-hidden">{children}</main>
    </div>
  );
}
