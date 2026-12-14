import type { SenderRow } from '../../../src/dashboard.ts';

/** What the Replied column shows: a date, "yes" (no date), or nothing. */
export function repliedCell({ replied }: SenderRow): {
  iso?: string;
  text?: string;
} {
  if (replied === undefined) return {};
  return replied.at === undefined ? { text: 'yes' } : { iso: replied.at };
}

/** True while the sorter has recorded no reply at all: an empty column means
 * "not recorded", not "never replied". */
export const noRepliesRecorded = (senders: readonly SenderRow[]): boolean =>
  senders.every((s) => s.replied === undefined);
