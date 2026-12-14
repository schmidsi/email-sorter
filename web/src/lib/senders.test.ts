import { describe, expect, it } from 'vitest';
import type { SenderRow } from '../../../src/dashboard.ts';
import { noRepliesRecorded, repliedCell } from './senders.ts';

const sender = (fields: Partial<SenderRow> = {}): SenderRow => ({
  sender: 'a@example.com',
  count: 1,
  folders: {},
  accounts: [],
  firstSeen: '2026-12-01T00:00:00Z',
  lastSeen: '2026-12-02T00:00:00Z',
  rules: [],
  ...fields,
});

describe('repliedCell', () => {
  it('is the reply date when there is one', () => {
    expect(
      repliedCell(sender({ replied: { at: '2026-12-03T10:00:00Z' } })),
    ).toEqual({
      iso: '2026-12-03T10:00:00Z',
    });
  });

  it('is "yes" for a reply without a date', () => {
    expect(repliedCell(sender({ replied: {} }))).toEqual({ text: 'yes' });
  });

  it('is empty when nothing is recorded', () => {
    expect(repliedCell(sender())).toEqual({});
  });
});

describe('noRepliesRecorded', () => {
  it('is true only when no sender has a reply', () => {
    expect(noRepliesRecorded([sender(), sender()])).toBe(true);
    expect(noRepliesRecorded([sender(), sender({ replied: {} })])).toBe(false);
    expect(noRepliesRecorded([])).toBe(true);
  });
});
