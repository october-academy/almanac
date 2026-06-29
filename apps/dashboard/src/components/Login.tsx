// SPDX-License-Identifier: MIT
import { type FormEvent, useState } from "react";
import { api } from "../api";

export function Login({
  onSuccess,
}: {
  onSuccess: () => void;
}): React.JSX.Element {
  const [token, setToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!token.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await api.login(token.trim());
      onSuccess();
    } catch {
      setError("Invalid token, or the dashboard has no DASHBOARD_TOKEN set.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-full items-center justify-center p-4">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-xl border border-neutral-200 bg-white p-6 shadow-sm"
      >
        <div className="mb-4 flex items-center gap-2">
          <div className="h-6 w-6 rounded-md bg-gradient-to-br from-brand-violet to-brand-pink" />
          <span className="font-semibold text-neutral-900">Almanac</span>
        </div>
        <h1 className="font-semibold text-lg text-neutral-900">Sign in</h1>
        <p className="mt-1 mb-4 text-neutral-500 text-sm">
          Enter your dashboard admin token.
        </p>
        <input
          // biome-ignore lint/a11y/noAutofocus: a single-field login screen is the canonical autofocus case
          autoFocus
          type="password"
          aria-label="Dashboard admin token"
          placeholder="DASHBOARD_TOKEN"
          value={token}
          onChange={(e) => setToken(e.target.value)}
          className="w-full rounded-md border border-neutral-200 px-3 py-2 text-sm outline-none focus:border-brand-violet"
        />
        {error && <p className="mt-2 text-red-500 text-xs">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="mt-4 w-full rounded-md bg-brand-violet px-3 py-2 font-medium text-sm text-white hover:opacity-90 disabled:opacity-50"
        >
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}
