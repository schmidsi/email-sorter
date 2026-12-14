import { describe, expect, it } from 'vitest';
import {
  MESSAGE_KEYS,
  SENDER_KEYS,
  parseFilters,
  toSearch,
} from './filters.ts';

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

  it('reads the keys of another page', () => {
    expect(
      parseFilters('?q=acme&run=last&status=failed&x=1', MESSAGE_KEYS),
    ).toEqual({ q: 'acme', run: 'last', status: 'failed' });
    expect(parseFilters('?sort=last&folder=inbox', SENDER_KEYS)).toEqual({
      sort: 'last',
      folder: 'inbox',
    });
  });

  it('carries a rule as id and source', () => {
    const filters = parseFilters('?rule=r1&ruleSource=personal/manual.yaml');
    expect(filters).toEqual({ rule: 'r1', ruleSource: 'personal/manual.yaml' });
    expect(parseFilters(toSearch(filters))).toEqual(filters);
  });

  it('adds an offset for the senders API', () => {
    expect(toSearch({ q: 'a' }, { offset: 100 })).toBe('?q=a&offset=100');
  });
});
