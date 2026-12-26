import { verdictFromHeaders } from './auth.ts';
import type { AuditLog } from './audit.ts';
import type { AccountConfig } from './config.ts';
import type { AuthVerdict, Decision } from './domain.ts';
import { execute, type ExecutorDeps, type Sorted } from './executor.ts';
import type { ImapMailbox, RawMessage } from './imap.ts';
import { parseMessage } from './message.ts';
import { messageKey } from './move-tracker.ts';
import { decide, type PipelineContext } from './pipeline.ts';

/** What classifying needs: reading only. */
export type InboxSource = Pick<ImapMailbox, 'uidNext' | 'fetchSince'>;

export interface Classified {
  readonly uid: number;
  readonly messageId: string;
  readonly from: string;
  readonly subject: string;
  readonly auth: AuthVerdict;
  readonly decision: Decision;
  /** Set when the move failed. The failure is in the audit log too. */
  readonly error?: string;
}

/**
 * Classify the newest `last` inbox messages and audit each decision; `Infinity`
 * means the whole inbox, read in batches. Without `live` this is a dry run:
 * the executor gets no mailbox, so nothing moves. With `live`, mail is moved
 * to its folder; a failed move is reported and the run goes on. `onlyNew` skips
 * mail already known to be in the inbox: it was decided before, or the user put
 * it back.
 */
export async function sortInbox(
  source: InboxSource,
  account: AccountConfig,
  context: PipelineContext,
  audit: AuditLog,
  last: number,
  live?: ExecutorDeps['live'] & { readonly onlyNew?: boolean },
): Promise<Classified[]> {
  const results: Classified[] = [];
  for await (const batch of batches(source, last)) {
    const sorted: Sorted[] = [];
    for (const raw of batch) {
      const message = await parseMessage(raw.source);
      const key = messageKey(message, raw.source);
      if (
        live?.onlyNew &&
        live.tracker.get(account.name, key)?.folder === 'inbox'
      )
        continue;
      const auth = verdictFromHeaders(message, account.authservId);
      const { messageId, from, subject } = message;
      const date = mailDate(message.headers['date']?.[0]);
      sorted.push({
        uid: raw.uid,
        messageKey: key,
        messageId,
        from,
        subject,
        ...(date !== undefined && { date }),
        auth,
        decision: decide(message, auth, context),
      });
    }
    const errors = await execute(
      { account: account.name, audit, ...(live && { live }) },
      sorted,
    );
    for (const { messageKey: _, ...item } of sorted) {
      const error = errors.get(item.uid);
      results.push({ ...item, ...(error !== undefined && { error }) });
    }
  }
  return results;
}

/** The Date header as ISO, or undefined if absent or unparseable. */
function mailDate(header: string | undefined): string | undefined {
  const time = header === undefined ? NaN : Date.parse(header);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}

const BATCH_SIZE = 50;

/** The messages to sort, oldest first, never more than a batch in memory. */
async function* batches(
  source: InboxSource,
  last: number,
): AsyncGenerator<RawMessage[]> {
  if (last !== Infinity) {
    yield await newest(source, last);
    return;
  }
  for (let afterUid = 0; ;) {
    const batch = await source.fetchSince('inbox', afterUid, BATCH_SIZE);
    if (batch.length === 0) return;
    yield batch;
    afterUid = batch.at(-1)!.uid;
  }
}

/**
 * UIDs can have gaps (moved or deleted mail), so widen the UID window until it
 * holds `last` messages.
 */
async function newest(
  source: InboxSource,
  last: number,
): Promise<RawMessage[]> {
  const top = (await source.uidNext('inbox')) - 1;
  for (let window = last; ; window *= 4) {
    const afterUid = Math.max(0, top - window);
    const messages = await source.fetchSince('inbox', afterUid);
    if (messages.length >= last || afterUid === 0) return messages.slice(-last);
  }
}
