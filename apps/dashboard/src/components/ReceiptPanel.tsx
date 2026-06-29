// SPDX-License-Identifier: MIT
/** First-Harvest receipt drill-down — Almanac's differentiator (Dub has no equivalent). */
import { type FormEvent, useState } from "react";
import { api, type Receipt } from "../api";
import { currencyFormat, dateFormat } from "../lib/format";
import { Card, EmptyState } from "./ui";

const STEP_LABEL: Record<string, string> = {
  click: "Click",
  identify: "Sign-up",
  payment: "Payment",
  refund: "Refund",
};

function PathTimeline({ path }: { path: string[] }): React.JSX.Element {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {path.map((step, i) => (
        <div key={step} className="flex items-center gap-2">
          <span
            className={`rounded-full px-2.5 py-1 font-medium text-xs ${
              step === "refund"
                ? "bg-red-50 text-red-600"
                : "bg-brand-violet/10 text-brand-violet"
            }`}
          >
            {STEP_LABEL[step] ?? step}
          </span>
          {i < path.length - 1 && <span className="text-neutral-300">→</span>}
        </div>
      ))}
    </div>
  );
}

function ReceiptView({ receipt }: { receipt: Receipt }): React.JSX.Element {
  const fh = receipt.first_harvest;
  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      <PathTimeline path={receipt.path} />

      {fh && (
        <div className="rounded-lg border border-brand-violet/20 bg-gradient-to-r from-brand-violet/5 to-brand-pink/5 px-4 py-3">
          <div className="text-neutral-500 text-xs">First Harvest 🌾</div>
          <div className="mt-1 font-semibold text-2xl text-neutral-900">
            {fh.amount !== null && fh.currency
              ? currencyFormat(fh.amount, fh.currency)
              : "—"}
          </div>
          <div className="mt-0.5 text-neutral-500 text-xs">
            via {fh.provider ?? "unknown"}
            {fh.days_from_click !== null &&
              ` · ${fh.days_from_click} day(s) from click`}
          </div>
        </div>
      )}

      <dl className="grid grid-cols-2 gap-2 text-sm">
        <Field label="Click ID" value={receipt.click_id} mono />
        <Field
          label="Attributed"
          value={receipt.attributed ? "Yes" : "Not yet"}
        />
        <Field label="Users" value={receipt.user_ids.join(", ") || "—"} mono />
        <Field label="Origin" value={receipt.click?.target_host ?? "—"} />
        {receipt.click?.utm_campaign && (
          <Field label="Campaign" value={receipt.click.utm_campaign} />
        )}
        {receipt.click?.country && (
          <Field label="Country" value={receipt.click.country} />
        )}
      </dl>

      {receipt.conversions.length > 0 && (
        <div>
          <div className="mb-1 text-neutral-400 text-xs">Conversions</div>
          <div className="divide-y divide-neutral-100 rounded-md border border-neutral-100">
            {receipt.conversions.map((c) => (
              <div
                key={`${c.provider}-${c.created_at}-${c.status}`}
                className="flex items-center justify-between px-3 py-2 text-sm"
              >
                <span className="text-neutral-600">
                  {c.provider} · {c.kind}
                  {c.status === "refunded" && (
                    <span className="ml-1 text-red-500">(refunded)</span>
                  )}
                </span>
                <span className="text-neutral-500 text-xs">
                  {c.amount !== null && c.currency
                    ? currencyFormat(c.amount, c.currency)
                    : "—"}{" "}
                  · {dateFormat(c.created_at)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Field({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}): React.JSX.Element {
  return (
    <div>
      <dt className="text-neutral-400 text-xs">{label}</dt>
      <dd
        className={`truncate text-neutral-700 ${mono ? "font-mono text-xs" : ""}`}
      >
        {value}
      </dd>
    </div>
  );
}

export function ReceiptPanel(): React.JSX.Element {
  const [id, setId] = useState("");
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function lookup(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!id.trim()) return;
    setLoading(true);
    setError(null);
    setReceipt(null);
    try {
      setReceipt(await api.receipt(id.trim()));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Not found");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card title="First-Harvest receipt">
      <form onSubmit={lookup} className="flex gap-2 px-4 py-3">
        <input
          type="text"
          placeholder="click_id or user_id"
          value={id}
          onChange={(e) => setId(e.target.value)}
          className="flex-1 rounded-md border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-brand-violet"
        />
        <button
          type="submit"
          disabled={loading}
          className="rounded-md bg-neutral-900 px-3 py-2 font-medium text-sm text-white hover:opacity-90 disabled:opacity-50"
        >
          {loading ? "…" : "Trace"}
        </button>
      </form>
      {error && <EmptyState title="No receipt" hint={error} />}
      {receipt &&
        (receipt.found ? (
          <ReceiptView receipt={receipt} />
        ) : (
          <EmptyState title="Nothing found for that id" />
        ))}
    </Card>
  );
}
