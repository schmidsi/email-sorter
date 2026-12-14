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
 * Applies a decision to an inbox message: audit entry → MoveTracker record →
 * move. The record comes before the move, so the move is never mistaken for one
 * the user made.
 */
export async function execute(deps: ExecutorDeps, item: Sorted): Promise<void> {
  const { account, audit, live, now = () => new Date() } = deps;
  const { uid, messageKey, messageId, from, subject, auth, decision } = item;
  const { folder } = decision;
  const entry = { account, uid, message_id: messageId, folder };

  audit.append({
    event: 'decision',
    at: now().toISOString(),
    dry_run: live === undefined,
    account,
    uid,
    message_id: messageId,
    from,
    subject,
    auth: {
      dkim: auth.dkim,
      spf: auth.spf,
      dmarc: auth.dmarc,
      aligned_domain: auth.alignedDomain,
    },
    folder,
    reason: decision.reason,
  });
  if (live === undefined) return;

  live.tracker.record(account, messageKey, folder, 'system', now());
  if (folder === 'inbox') return;
  try {
    await live.mailbox.move(uid, 'inbox', folder);
  } catch (error) {
    live.tracker.record(account, messageKey, 'inbox', 'system', now());
    audit.append({
      event: 'move-failed',
      at: now().toISOString(),
      ...entry,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  audit.append({ event: 'moved', at: now().toISOString(), ...entry });
}
