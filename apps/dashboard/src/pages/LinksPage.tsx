// SPDX-License-Identifier: MIT
import { useState } from "react";
import { api, type LinkRow, type Range } from "../api";
import { CreateLinkModal } from "../components/CreateLinkModal";
import { LinksTable } from "../components/LinksTable";
import { SimpleDateRangePicker } from "../components/SimpleDateRangePicker";
import { AsyncBoundary, Card, useAsync } from "../components/ui";
import { PageHeader } from "./PageHeader";

export function LinksPage(): React.JSX.Element {
  const [range, setRange] = useState<Range>("30d");
  const [search, setSearch] = useState("");
  const [modal, setModal] = useState(false);
  const [nonce, setNonce] = useState(0);

  const state = useAsync(() => api.links(range), `links:${range}:${nonce}`);
  const reload = (): void => setNonce((n) => n + 1);

  return (
    <div className="px-6 py-5">
      <PageHeader
        title="Links"
        subtitle="Short links with per-link click totals."
        actions={
          <>
            <SimpleDateRangePicker value={range} onChange={setRange} />
            <button
              type="button"
              onClick={() => setModal(true)}
              className="rounded-md bg-brand-violet px-3 py-1.5 font-medium text-sm text-white hover:opacity-90"
            >
              Create link
            </button>
          </>
        }
      />

      <input
        type="search"
        aria-label="Search links"
        placeholder="Search links…"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className="mb-3 w-full max-w-sm rounded-md border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-brand-violet"
      />

      <Card>
        <AsyncBoundary state={state}>
          {(data) => (
            <LinksTable
              links={filterLinks(data.links, search)}
              onDelete={(code) => {
                if (
                  !window.confirm(
                    `Delete /${code}? Existing clicks stay in the ledger, but the link stops resolving. This cannot be undone.`,
                  )
                ) {
                  return;
                }
                api
                  .deleteLink(code)
                  .then(reload)
                  .catch(() => {
                    window.alert(
                      `Could not delete /${code}. Please try again.`,
                    );
                  });
              }}
            />
          )}
        </AsyncBoundary>
      </Card>

      {modal && (
        <CreateLinkModal onClose={() => setModal(false)} onCreated={reload} />
      )}
    </div>
  );
}

function filterLinks(links: LinkRow[], search: string): LinkRow[] {
  const q = search.trim().toLowerCase();
  if (!q) return links;
  return links.filter(
    (l) =>
      l.short_code.toLowerCase().includes(q) ||
      l.target_url.toLowerCase().includes(q),
  );
}
