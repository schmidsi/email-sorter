import { describe, expect, it } from 'vitest';
import type { AccountRow, RunRow } from '../../../src/dashboard.ts';
import { splitAccounts } from './accounts.ts';

const run = {} as RunRow;
const account = (name: string, lastRun?: RunRow): AccountRow => ({
  account: name,
  tally: { total: 0, folders: {}, statuses: {} },
  foldersCreated: [],
  warnings: [],
  ...(lastRun && { lastRun }),
});

describe('splitAccounts', () => {
  it('puts accounts with a recorded run first, keeping the order', () => {
    const { current, earlier } = splitAccounts([
      account('old'),
      account('main', run),
      account('older'),
      account('work', run),
    ]);
    expect(current.map((a) => a.account)).toEqual(['main', 'work']);
    expect(earlier.map((a) => a.account)).toEqual(['old', 'older']);
  });

  it('copes with no accounts', () => {
    expect(splitAccounts([])).toEqual({ current: [], earlier: [] });
  });
});
