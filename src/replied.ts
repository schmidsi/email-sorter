import type { AuditLog } from './audit.ts';
import type { ImapMailbox } from './imap.ts';
import type { MoveTracker } from './move-tracker.ts';

/** What finding the people you wrote to needs: reading Sent only. */
export type SentSource = Pick<ImapMailbox, 'fetchSent'>;

export interface RepliedDeps {
  readonly tracker: MoveTracker;
  readonly audit: AuditLog;
  readonly now?: () => Date;
}

const BATCH_SIZE = 200;

/**
 * Reads the Sent folder past the last scan and remembers every address you
 * wrote to. The first time an address shows up it gets a `replied` audit
 * entry. Returns the new addresses.
 */
export async function scanSent(
  source: SentSource,
  account: string,
  deps: RepliedDeps,
): Promise<string[]> {
  const { tracker, audit, now = () => new Date() } = deps;
  const found: string[] = [];
  for (;;) {
    const afterUid = tracker.lastUid(account, 'sent');
    const batch = await source.fetchSent(afterUid, BATCH_SIZE);
    if (batch.length === 0) return found;
    for (const { date, recipients } of batch) {
      for (const recipient of recipients) {
        const to = recipient.toLowerCase();
        if (!tracker.markReplied(account, to)) continue;
        found.push(to);
        audit.append({
          event: 'replied',
          at: now().toISOString(),
          account,
          to,
          ...(date && { replied_at: date.toISOString() }),
        });
      }
    }
    tracker.setLastUid(account, 'sent', batch.at(-1)!.uid);
  }
}
