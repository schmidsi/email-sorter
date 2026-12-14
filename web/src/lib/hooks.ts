import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchVersion } from './api.ts';
import { navigate, useLocation } from './router.tsx';
import { toSearch, parseFilters, type Filters } from './filters.ts';

const POLL_MS = 4000;

/**
 * The server's change token, polled every few seconds. It is not polled while
 * the tab is hidden, and is checked at once when the tab comes back.
 */
export function useVersion(): string {
  const [version, setVersion] = useState('');
  useEffect(() => {
    const check = () => {
      if (!document.hidden) fetchVersion().then(setVersion, () => undefined);
    };
    check();
    const timer = setInterval(check, POLL_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return version;
}

/**
 * Loads data when `key` changes and again, quietly, when `version` changes:
 * the old data stays on screen meanwhile. Data of another key is never shown.
 */
export function useFetch<T>(
  load: () => Promise<T>,
  key: string,
  version: string,
) {
  const [state, setState] = useState<{ key: string; data: T } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let current = true;
    load().then(
      (data) => {
        if (!current) return;
        setState({ key, data });
        setError(null);
      },
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [key, version, tick]);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data: state?.key === key ? state.data : null, error, reload };
}

export interface PagedLoad<T> {
  items: readonly T[];
  /** Cursor for the next page, null on the last. */
  next: number | null;
}

/**
 * A list with "load more". A refresh (version change) reloads as many items
 * as are shown (at most 500) in one request, so loaded pages stay.
 */
export function usePaged<T>(
  load: (limit: number, cursor?: number) => Promise<PagedLoad<T>>,
  key: string,
  version: string,
) {
  const [state, setState] = useState<{ key: string } & PagedLoad<T>>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef({ state, load });
  latest.current = { state, load };

  useEffect(() => {
    let current = true;
    const shown = latest.current.state;
    const size =
      shown?.key === key
        ? Math.min(500, Math.max(100, shown.items.length))
        : 100;
    latest.current.load(size).then(
      (page) => {
        if (!current) return;
        setState({ key, ...page });
        setError(null);
      },
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [key, version]);

  const more = async () => {
    const { state: shown, load: loadPage } = latest.current;
    if (shown?.key !== key || shown.next === null) return;
    setBusy(true);
    try {
      const page = await loadPage(100, shown.next);
      setState({
        key,
        items: [...shown.items, ...page.items],
        next: page.next,
      });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const ready = state?.key === key ? state : undefined;
  return {
    items: ready?.items ?? null,
    next: ready?.next ?? null,
    error,
    busy,
    more,
  };
}

/** The page's filters from the URL, and a setter that edits the URL in place. */
export function useFilters(keys: readonly string[]) {
  const { pathname, search } = useLocation();
  const filters = parseFilters(search, keys);
  const set = (patch: Filters) =>
    navigate(pathname + toSearch({ ...filters, ...patch }), { replace: true });
  return { filters, set, pathname };
}
