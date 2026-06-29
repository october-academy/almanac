// SPDX-License-Identifier: MIT
import { RANGES, type Range } from "../api";

export function SimpleDateRangePicker({
  value,
  onChange,
}: {
  value: Range;
  onChange: (range: Range) => void;
}): React.JSX.Element {
  return (
    <div className="inline-flex rounded-lg border border-neutral-200 bg-white p-0.5">
      {RANGES.map((r) => (
        <button
          key={r.value}
          type="button"
          onClick={() => onChange(r.value)}
          className={`rounded-md px-2.5 py-1 font-medium text-xs transition-colors ${
            value === r.value
              ? "bg-brand-violet text-white"
              : "text-neutral-500 hover:text-neutral-800"
          }`}
        >
          {r.value}
        </button>
      ))}
    </div>
  );
}
