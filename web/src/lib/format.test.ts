import { describe, expect, it } from 'vitest';
import type { RunRow } from '../../../src/dashboard.ts';
import { formatTime, fullTime, runLabel } from './format.ts';

const now = new Date('2026-12-14T12:00:00Z');
const tz = 'Europe/Zurich'; // UTC+1 in December

describe('formatTime', () => {
  it('shows only the clock for today', () => {
    expect(formatTime('2026-12-14T09:05:00Z', { now, timeZone: tz })).toBe(
      '10:05',
    );
  });

  it('adds the day for this year', () => {
    expect(formatTime('2026-03-02T09:05:00Z', { now, timeZone: tz })).toBe(
      '2 Mar 10:05',
    );
  });

  it('shows the date only for older years', () => {
    expect(formatTime('2025-03-02T09:05:00Z', { now, timeZone: tz })).toBe(
      '2025-03-02',
    );
  });

  it('uses the local day, not the UTC day', () => {
    expect(formatTime('2026-12-13T23:30:00Z', { now, timeZone: tz })).toBe(
      '14 Dec 00:30',
    );
  });

  it('is empty without a time or with garbage', () => {
    expect(formatTime(undefined, { now, timeZone: tz })).toBe('');
    expect(formatTime('nope', { now, timeZone: tz })).toBe('nope');
  });
});

describe('fullTime', () => {
  it('is the whole local timestamp with its zone', () => {
    expect(fullTime('2026-12-14T09:05:07Z', tz)).toBe(
      '2026-12-14 10:05:07 (Europe/Zurich)',
    );
  });
});

describe('runLabel', () => {
  const run = (fields: Partial<RunRow>): RunRow => ({
    run: 'abc',
    account: 'main',
    live: true,
    startedAt: '2026-12-14T09:05:00Z',
    line: 1,
    running: false,
    tally: { total: 12, folders: {}, statuses: {} },
    ...fields,
  });

  it('names start, account, mode and size', () => {
    expect(runLabel(run({}), { now, timeZone: tz })).toBe(
      '10:05, main, live, 12 messages',
    );
    expect(runLabel(run({ live: false }), { now, timeZone: tz })).toBe(
      '10:05, main, dry, 12 messages',
    );
  });

  it('says when it is still running and counts one message', () => {
    const label = runLabel(
      run({ running: true, tally: { total: 1, folders: {}, statuses: {} } }),
      { now, timeZone: tz },
    );
    expect(label).toBe('10:05, main, live, 1 message, running');
  });
});
