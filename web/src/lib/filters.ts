export const FILTER_KEYS = ['account', 'event', 'folder', 'rule'] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type LogFilters = Partial<Record<FilterKey, string>>;

/** The log filters in a URL query ("?rule=r1"). Empty values are no filter. */
export function parseFilters(search: string): LogFilters {
  const params = new URLSearchParams(search);
  const filters: LogFilters = {};
  for (const key of FILTER_KEYS) {
    const value = params.get(key);
    if (value) filters[key] = value;
  }
  return filters;
}

/**
 * Filters (and an optional paging cursor for the API) as a query string:
 * "" for none, else "?a=b".
 */
export function toSearch(
  filters: LogFilters,
  { before }: { before?: number } = {},
): string {
  const params = new URLSearchParams();
  for (const key of FILTER_KEYS) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
  if (before !== undefined) params.set('before', String(before));
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}
