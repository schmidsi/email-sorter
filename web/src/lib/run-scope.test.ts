import { describe, expect, it } from 'vitest';
import type { RunRow } from '../../../src/dashboard.ts';
import { resolveRun } from './run-scope.ts';

const run = (id: string, account: string): RunRow => ({
  run: id,
  account,
  live: true,
  startedAt: '2026-12-14T09:00:00Z',
  line: 1,
  running: false,
  tally: { total: 1, folders: {}, statuses: {} },
});
const lastRuns = [run('r-main', 'main'), run('r-work', 'work')];

describe('resolveRun', () => {
  it('has no run when none is asked for', () => {
    expect(resolveRun(undefined, 'main', lastRuns)).toBeUndefined();
  });

  it('keeps last and specific runs when no account is selected', () => {
    expect(resolveRun('last', undefined, lastRuns)).toBe('last');
    expect(resolveRun('abc', 'main', lastRuns)).toBe('abc');
  });

  it("turns last into the selected account's latest run", () => {
    expect(resolveRun('last', 'work', lastRuns)).toBe('r-work');
  });

  it('is null when the account has no run, or the runs are not known yet', () => {
    expect(resolveRun('last', 'other', lastRuns)).toBeNull();
    expect(resolveRun('last', 'main', undefined)).toBeNull();
  });
});
