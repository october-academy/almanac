// SPDX-License-Identifier: MIT
import { useState } from "react";

export function CopyButton({ value }: { value: string }): React.JSX.Element {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title="Copy"
      onClick={() => {
        navigator.clipboard?.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1200);
        });
      }}
      className="rounded-md px-1.5 py-0.5 text-neutral-400 text-xs hover:bg-neutral-100 hover:text-neutral-700"
    >
      {copied ? "✓ Copied" : "Copy"}
    </button>
  );
}
