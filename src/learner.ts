import type { FolderMap } from './config.ts';
import { isFolder, type AuthVerdict, type Message } from './domain.ts';
import { isAuthenticated, senderDomain, type Rule } from './rules.ts';

export const LEARNED_SOURCE = 'personal/learned.yaml';

/**
 * The rule a user move teaches: file the sender's mail where the user put this
 * message. Pure. Nothing is learned from moves to Archive or Unsubscribe
 * (not a judgement on the sender), or from mail that failed DMARC (it may be
 * forged, and a rule would then hit the real sender). A sender that can't be
 * verified at all (no DMARC) gets a rule that doesn't require auth.
 */
export function learnRule(
  message: Message,
  auth: AuthVerdict,
  to: keyof FolderMap,
): Rule | undefined {
  if (!isFolder(to) || message.from === '' || auth.dmarc === 'fail')
    return undefined;
  return {
    id: `learned-${message.from}`,
    match: { from: message.from },
    requireAuth: isAuthenticated(senderDomain(message), auth),
    action: to,
    source: LEARNED_SOURCE,
  };
}
