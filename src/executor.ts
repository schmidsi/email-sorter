import type { AuditLog } from './audit.ts';
import type { AuthVerdict, Decision } from './domain.ts';
import type { ImapMailbox } from './imap.ts';
import type { MoveTracker } from './move-tracker.ts';

/** A classified inbox message, ready to be acted on. */
export interface Sorted {
  readonly uid: number;
  readonly messageKey: string;
  readonly messageId: string;
  readonly from: string;
  readonly subject: string;
  /** The Date header as ISO. Absent if the message has none we can read. */
  readonly date?: string;
  readonly auth: AuthVerdict;
  readonly decision: Decision;
}

export interface ExecutorDeps {
  readonly account: string;
  readonly audit: AuditLog;
  /**
   * What acting needs. Absent in a dry run, so a dry run cannot move anything.
   */
  readonly live?: {
    readonly mailbox: Pick<ImapMailbox, 'move'>;
    readonly tracker: MoveTracker;
  };
  readonly now?: () => Date;
}

/**
 * Applies the decisions for a batch of inbox messages: a `decision` audit entry
 * and a MoveTracker record for each, then one MOVE per target folder, then a
 * `moved` or `move-failed` entry per message. Records come before moves, so
 * our moves are never mistaken for the user's. A message that didn't move is
 * tracked back to the inbox. Returns the errors by UID.
 */
export async function execute(
  deps: ExecutorDeps,
  items: readonly Sorted[],
): Promise<Map<number, string>> {
  const { account, audit, live, now = () => new Date() } = deps;
  const errors = new Map<number, string>();
  for (const item of items) {
    const { uid, messageKey, messageId, from, subject, date, auth, decision } =
      item;
    audit.append({
      event: 'decision',
      at: now().toISOString(),
      dry_run: live === undefined,
      account,
      uid,
      message_id: messageId,
      from,
      subject,
      ...(date !== undefined && { date }),
      auth: {
        dkim: auth.dkim,
        spf: auth.spf,
        dmarc: auth.dmarc,
        aligned_domain: auth.alignedDomain,
      },
      folder: decision.folder,
      reason: decision.reason,
    });
    live?.tracker.record(account, messageKey, decision.folder, 'system', now());
  }
  if (live === undefined) return errors;

  for (const [folder, group] of Map.groupBy(
    items.filter((item) => item.decision.folder !== 'inbox'),
    (item) => item.decision.folder,
  )) {
    let moved: number[] = [];
    let failure: string | undefined;
    try {
      moved = await live.mailbox.move(
        group.map((item) => item.uid),
        'inbox',
        folder,
      );
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    for (const { uid, messageKey, messageId } of group) {
      const entry = { account, uid, message_id: messageId, folder };
      if (moved.includes(uid)) {
        audit.append({ event: 'moved', at: now().toISOString(), ...entry });
        continue;
      }
      const error = failure ?? `UID ${uid} not found in inbox`;
      errors.set(uid, error);
      live.tracker.record(account, messageKey, 'inbox', 'system', now());
      audit.append({
        event: 'move-failed',
        at: now().toISOString(),
        ...entry,
        error,
      });
    }
  }
  return errors;
}
