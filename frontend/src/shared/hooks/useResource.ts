import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../api/client";
import { message } from "../lib/errors";

export function useResource<T>(path: string | null, empty404 = false, load?: (path: string, signal: AbortSignal) => Promise<T>) {
  const [state, setState] = useState({ path, load, data: null as T | null, error: "", loading: Boolean(path) }),
    [count, setCount] = useState(0);
  const reload = useCallback(() => setCount((n) => n + 1), []);
  const setData = useCallback((data: T | null) => {
    setState((old) => ({ ...old, path, data }));
  }, [path]);
  useEffect(() => {
    if (!path) {
      setState({ path, load, data: null, error: "", loading: false });
      return;
    }
    const controller = new AbortController();
    setState((old) => ({ path, load, data: old.path === path && old.load === load ? old.data : null, error: "", loading: true }));
    (load ? load(path, controller.signal) : api.request<T>(path, { signal: controller.signal }))
      .then((value) => {
        if (!controller.signal.aborted) setState({ path, load, data: value, error: "", loading: false });
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        const empty = empty404 && e instanceof ApiError && e.status === 404;
        setState((old) => ({ path, load, data: empty ? null : old.data, error: empty ? "" : message(e), loading: false }));
      });
    return () => controller.abort();
  }, [path, count, empty404, load]);
  const current = state.path === path && state.load === load ? state : { data: null, error: "", loading: Boolean(path) };
  return { data: current.data, setData, error: current.error, loading: current.loading, reload };
}
