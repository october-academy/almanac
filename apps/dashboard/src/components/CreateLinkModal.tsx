// SPDX-License-Identifier: MIT
import { type FormEvent, useEffect, useState } from "react";
import { api, type CreateLinkInput } from "../api";

const FIELDS: {
  key: keyof CreateLinkInput;
  label: string;
  placeholder: string;
  required?: boolean;
}[] = [
  {
    key: "targetUrl",
    label: "Destination URL",
    placeholder: "https://your-site.com/pricing",
    required: true,
  },
  {
    key: "shortCode",
    label: "Short code",
    placeholder: "launch",
    required: true,
  },
  { key: "campaign", label: "Campaign", placeholder: "spring-2026" },
  { key: "channel", label: "Channel", placeholder: "newsletter" },
  { key: "ogTitle", label: "Social title", placeholder: "Optional OG title" },
];

export function CreateLinkModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}): React.JSX.Element {
  const [form, setForm] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    if (!form.targetUrl || !form.shortCode) {
      setError("Destination URL and short code are required.");
      return;
    }
    setSaving(true);
    try {
      await api.createLink({
        targetUrl: form.targetUrl,
        shortCode: form.shortCode,
        campaign: form.campaign || undefined,
        channel: form.channel || undefined,
        ogTitle: form.ogTitle || undefined,
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create link");
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      {/* Backdrop is a real button so click-to-close is keyboard-accessible. */}
      <button
        type="button"
        aria-label="Close dialog"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/30"
      />
      <div
        className="relative w-full max-w-md rounded-xl border border-neutral-200 bg-white shadow-xl"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-link-title"
      >
        <header className="border-neutral-100 border-b px-5 py-4">
          <h2 id="create-link-title" className="font-semibold text-neutral-900">
            Create link
          </h2>
        </header>
        <form onSubmit={submit} className="flex flex-col gap-3 px-5 py-4">
          {FIELDS.map((field, i) => (
            <label key={field.key} className="flex flex-col gap-1">
              <span className="text-neutral-600 text-xs">
                {field.label}
                {field.required && <span className="text-red-500"> *</span>}
              </span>
              <input
                type="text"
                // biome-ignore lint/a11y/noAutofocus: focus the first field when the modal opens
                autoFocus={i === 0}
                placeholder={field.placeholder}
                value={form[field.key] ?? ""}
                onChange={(e) =>
                  setForm((f) => ({ ...f, [field.key]: e.target.value }))
                }
                className="rounded-md border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-brand-violet"
              />
            </label>
          ))}
          {error && <p className="text-red-500 text-xs">{error}</p>}
          <div className="mt-2 flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-3 py-2 text-neutral-500 text-sm hover:bg-neutral-100"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-md bg-brand-violet px-3 py-2 font-medium text-sm text-white hover:opacity-90 disabled:opacity-50"
            >
              {saving ? "Creating…" : "Create link"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
