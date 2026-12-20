"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "./api";

export function useApi<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(Boolean(path));
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    setLoading(true);
    api<T>(path)
      .then((d) => {
        if (!cancelled) {
          setData(d);
          setError(null);
        }
      })
      .catch((e: unknown) => !cancelled && setError(e instanceof ApiError ? e : new ApiError(String(e), 0)))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [path, tick]);

  const reload = useCallback(() => setTick((t) => t + 1), []);
  return { data, error, loading, reload };
}

/** Run a mutation with pending/error state, for buttons and forms. */
export function useAction<A extends unknown[], R>(fn: (...args: A) => Promise<R>) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(
    async (...args: A): Promise<R | undefined> => {
      setPending(true);
      setError(null);
      try {
        return await fn(...args);
      } catch (e) {
        if (e instanceof ApiError && e.code === "step_up_required") {
          window.location.href = `/sign-in?stepUp=1&returnTo=${encodeURIComponent(window.location.pathname)}`;
          return undefined;
        }
        setError(e instanceof Error ? e.message : String(e));
        return undefined;
      } finally {
        setPending(false);
      }
    },
    [fn],
  );
  return { run, pending, error, setError };
}

/** Poll until `done` says so; used to follow a queued run. */
export function usePoll<T>(path: string | null, done: (d: T) => boolean, everyMs = 2000) {
  const q = useApi<T>(path);
  const { data, reload } = q;
  useEffect(() => {
    if (!path || !data || done(data)) return;
    const t = setTimeout(reload, everyMs);
    return () => clearTimeout(t);
  }, [path, data, done, everyMs, reload]);
  return q;
}
