/** Filters as the URL query holds them: only the keys that are set. */
export type Filters = Record<string, string>;

export const FILTER_KEYS = [
  'account',
  'event',
  'folder',
  'rule',
  'ruleSource',
  'run',
] as const;
export const MESSAGE_KEYS = [
  'q',
  'account',
  'folder',
  'status',
  'run',
  'rule',
  'ruleSource',
  'sender',
] as const;
export const SENDER_KEYS = [
  'q',
  'account',
  'folder',
  'replied',
  'sort',
] as const;

/** The given keys of a URL query ("?rule=r1"). Empty values are no filter. */
export function parseFilters(
  search: string,
  keys: readonly string[] = FILTER_KEYS,
): Filters {
  const params = new URLSearchParams(search);
  const filters: Filters = {};
  for (const key of keys) {
    const value = params.get(key);
    if (value) filters[key] = value;
  }
  return filters;
}

/**
 * Filters (and an optional paging cursor for the API) as a query string:
 * "" for none, else "?a=b". Keys come out sorted, so a URL has one spelling.
 */
export function toSearch(
  filters: Readonly<Record<string, string | undefined>>,
  { before, offset }: { before?: number; offset?: number } = {},
): string {
  const params = new URLSearchParams();
  for (const key of Object.keys(filters).toSorted()) {
    const value = filters[key];
    if (value) params.set(key, value);
  }
  if (before !== undefined) params.set('before', String(before));
  if (offset !== undefined) params.set('offset', String(offset));
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}
