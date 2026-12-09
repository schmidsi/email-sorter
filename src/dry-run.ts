import { verdictFromHeaders } from './auth.ts';
import type { AuditLog } from './audit.ts';
import type { AccountConfig } from './config.ts';
import type { AuthVerdict, Decision } from './domain.ts';
import { execute } from './executor.ts';
import type { ImapMailbox, RawMessage } from './imap.ts';
import { parseMessage } from './message.ts';
import { messageKey } from './move-tracker.ts';
import { decide, type PipelineContext } from './pipeline.ts';

/** What a dry run may use: reading only. */
export type InboxSource = Pick<ImapMailbox, 'uidNext' | 'fetchSince'>;

export interface Classified {
  readonly uid: number;
  readonly messageId: string;
  readonly from: string;
  readonly subject: string;
  readonly auth: AuthVerdict;
  readonly decision: Decision;
}

/** Classify the newest `last` inbox messages and audit each decision. Moves nothing: the executor gets no mailbox. */
export async function dryRunInbox(
  source: InboxSource,
  account: AccountConfig,
  context: PipelineContext,
  audit: AuditLog,
  last: number,
): Promise<Classified[]> {
  const results: Classified[] = [];
  for (const raw of await newest(source, last)) {
    const message = await parseMessage(raw.source);
    const auth = verdictFromHeaders(message, account.authservId);
    const decision = decide(message, auth, context);
    const { messageId, from, subject } = message;
    await execute({ account: account.name, audit }, { uid: raw.uid, messageKey: messageKey(message, raw.source), messageId, from, decision });
    results.push({ uid: raw.uid, messageId, from, subject, auth, decision });
  }
  return results;
}

/** UIDs can have gaps (moved or deleted mail), so widen the UID window until it holds `last` messages. */
async function newest(source: InboxSource, last: number): Promise<RawMessage[]> {
  const top = (await source.uidNext('inbox')) - 1;
  for (let window = last; ; window *= 4) {
    const afterUid = Math.max(0, top - window);
    const messages = await source.fetchSince('inbox', afterUid);
    if (messages.length >= last || afterUid === 0) return messages.slice(-last);
  }
}
