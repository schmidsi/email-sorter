import { describe, expect, it } from 'vitest';
import { parseFilters, toSearch } from './filters.ts';

describe('log filters in the URL query', () => {
  it('reads the four known filters and ignores the rest', () => {
    expect(
      parseFilters('?account=a&event=decision&folder=spam&rule=r1&x=1'),
    ).toEqual({ account: 'a', event: 'decision', folder: 'spam', rule: 'r1' });
  });

  it('treats an empty value like no filter', () => {
    expect(parseFilters('?account=&event=moved')).toEqual({ event: 'moved' });
    expect(parseFilters('')).toEqual({});
  });

  it('writes only the set filters, and nothing for none', () => {
    expect(toSearch({ rule: 'r 1', folder: 'spam' })).toBe(
      '?folder=spam&rule=r+1',
    );
    expect(toSearch({})).toBe('');
  });

  it('round-trips', () => {
    const filters = { account: 'me@example.com', event: 'user-move' };
    expect(parseFilters(toSearch(filters))).toEqual(filters);
  });

  it('adds a paging cursor for the API', () => {
    expect(toSearch({ event: 'moved' }, { before: 12 })).toBe(
      '?event=moved&before=12',
    );
  });
});
