// SPDX-License-Identifier: MIT
import type { LinkRow } from "../api";
import { dateFormat, nFormat } from "../lib/format";
import { faviconUrl } from "../lib/icons";
import { CopyButton } from "./CopyButton";
import { EmptyState, Pill } from "./ui";

export function LinksTable({
  links,
  onDelete,
}: {
  links: LinkRow[];
  onDelete: (shortCode: string) => void;
}): React.JSX.Element {
  if (links.length === 0) {
    return (
      <EmptyState
        title="No links yet"
        hint="Create your first short link to start tracking clicks."
      />
    );
  }
  return (
    <div className="divide-y divide-neutral-100">
      {links.map((link) => {
        const fav = faviconUrl(link.target_host);
        return (
          <div
            key={link.short_code}
            className="flex items-center gap-3 px-4 py-3"
          >
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-neutral-100">
              {fav ? (
                <img src={fav} alt="" width={16} height={16} />
              ) : (
                <span className="text-xs">🔗</span>
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <a
                  href={link.short_url}
                  target="_blank"
                  rel="noreferrer"
                  className="truncate font-medium text-brand-violet text-sm hover:underline"
                >
                  {link.short_url.replace(/^https?:\/\//, "")}
                </a>
                <CopyButton value={link.short_url} />
              </div>
              <div className="truncate text-neutral-500 text-xs">
                {link.target_url}
              </div>
            </div>
            <div className="hidden items-center gap-1.5 sm:flex">
              {link.campaign && <Pill>{link.campaign}</Pill>}
              {link.channel && <Pill>{link.channel}</Pill>}
            </div>
            <div className="w-16 text-right">
              <div className="font-medium text-neutral-800 text-sm tabular-nums">
                {nFormat(link.clicks)}
              </div>
              <div className="text-neutral-400 text-xs">clicks</div>
            </div>
            <div className="hidden w-24 text-right text-neutral-500 text-xs md:block">
              {dateFormat(link.created_at)}
            </div>
            <button
              type="button"
              onClick={() => onDelete(link.short_code)}
              className="rounded-md px-2 py-1 text-neutral-400 text-xs hover:bg-red-50 hover:text-red-500"
              title={`Delete /${link.short_code}`}
              aria-label={`Delete link /${link.short_code}`}
            >
              ✕
            </button>
          </div>
        );
      })}
    </div>
  );
}
