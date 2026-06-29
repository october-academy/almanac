// SPDX-License-Identifier: MIT
import { useState } from "react";

export function CopyButton({ value }: { value: string }): React.JSX.Element {
  const [state, setState] = useState<"idle" | "copied" | "error">("idle");
  return (
    <button
      type="button"
      title="Copy"
      onClick={() => {
        if (!navigator.clipboard) {
          setState("error");
          setTimeout(() => setState("idle"), 1500);
          return;
        }
        navigator.clipboard
          .writeText(value)
          .then(() => {
            setState("copied");
            setTimeout(() => setState("idle"), 1200);
          })
          .catch(() => {
            setState("error");
            setTimeout(() => setState("idle"), 1500);
          });
      }}
      className="rounded-md px-1.5 py-0.5 text-neutral-500 text-xs hover:bg-neutral-100 hover:text-neutral-700"
    >
      <span aria-live="polite">
        {state === "copied"
          ? "✓ Copied"
          : state === "error"
            ? "Copy failed"
            : "Copy"}
      </span>
    </button>
  );
}
