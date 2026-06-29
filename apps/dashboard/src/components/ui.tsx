// SPDX-License-Identifier: MIT
/** Small shared primitives + a tiny data-fetching hook (bare fetch, no SWR dep). */
import { type ReactNode, useEffect, useRef, useState } from "react";

interface AsyncState<T> {
  data?: T;
  error?: string;
  loading: boolean;
}

/**
 * Run `loader` whenever `key` changes. `loader` is read through a ref so it never
 * needs to be a hook dependency (keeps the effect dep list = [key], lint-clean).
 */
export function useAsync<T>(
  loader: () => Promise<T>,
  key: string,
): AsyncState<T> {
  const [state, setState] = useState<AsyncState<T>>({ loading: true });
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  // `key` is intentionally the only dep: it is the caller-supplied cache key that
  // should re-trigger the fetch. `loader` is read via a ref so it is not a dep.
  // biome-ignore lint/correctness/useExhaustiveDependencies: key is the explicit re-fetch trigger
  useEffect(() => {
    let active = true;
    setState({ loading: true });
    loaderRef
      .current()
      .then((data) => {
        if (active) setState({ data, loading: false });
      })
      .catch((err: unknown) => {
        if (active) {
          setState({
            error: err instanceof Error ? err.message : "request failed",
            loading: false,
          });
        }
      });
    return () => {
      active = false;
    };
  }, [key]);

  return state;
}

export function Card({
  title,
  right,
  children,
  className = "",
}: {
  title?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}): React.JSX.Element {
  return (
    <section
      className={`rounded-lg border border-neutral-200 bg-white ${className}`}
    >
      {(title || right) && (
        <header className="flex items-center justify-between border-neutral-100 border-b px-4 py-3">
          <h2 className="font-medium text-neutral-800 text-sm">{title}</h2>
          {right}
        </header>
      )}
      {children}
    </section>
  );
}

export function Pill({ children }: { children: ReactNode }): React.JSX.Element {
  return (
    <span className="inline-flex items-center rounded-full bg-neutral-100 px-2 py-0.5 text-neutral-600 text-xs">
      {children}
    </span>
  );
}

export function EmptyState({
  title,
  hint,
}: {
  title: string;
  hint?: string;
}): React.JSX.Element {
  return (
    <div className="flex flex-col items-center justify-center px-4 py-12 text-center">
      <p className="font-medium text-neutral-500 text-sm">{title}</p>
      {hint && <p className="mt-1 text-neutral-400 text-xs">{hint}</p>}
    </div>
  );
}

export function Spinner(): React.JSX.Element {
  return (
    <div className="flex items-center justify-center py-12">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-neutral-200 border-t-brand-violet" />
    </div>
  );
}

export function AsyncBoundary<T>({
  state,
  children,
  empty,
}: {
  state: AsyncState<T>;
  children: (data: T) => ReactNode;
  empty?: ReactNode;
}): ReactNode {
  if (state.loading) return <Spinner />;
  if (state.error) {
    return <EmptyState title="Couldn’t load data" hint={state.error} />;
  }
  if (state.data === undefined) return empty ?? <EmptyState title="No data" />;
  return children(state.data);
}

export function Tabs<T extends string>({
  tabs,
  active,
  onChange,
}: {
  tabs: { value: T; label: string }[];
  active: T;
  onChange: (value: T) => void;
}): React.JSX.Element {
  return (
    <div className="flex gap-1">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          onClick={() => onChange(tab.value)}
          className={`rounded-md px-2.5 py-1 font-medium text-xs transition-colors ${
            active === tab.value
              ? "bg-neutral-100 text-neutral-900"
              : "text-neutral-500 hover:text-neutral-800"
          }`}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}
