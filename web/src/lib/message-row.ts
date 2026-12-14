import type { MessageRow, RuleView } from '../../../src/dashboard.ts';
import type { RuleRef } from './log-row.ts';
import { matchSummary } from './rules.ts';

/** The time to show for a message, and which time it is. */
export function messageTime(row: MessageRow): {
  iso: string;
  kind: 'mail date' | 'sorted at';
} {
  return row.date === undefined
    ? { iso: row.at, kind: 'sorted at' }
    : { iso: row.date, kind: 'mail date' };
}

/** Text, with the rule (if any) left for the page to render as a link. */
export type Part = string | RuleRef;

const str = (value: unknown) => String(value);

/** Why the decision was made, in words. */
export function reasonParts(
  { reason }: MessageRow,
  rule: RuleView | undefined,
): Part[] {
  switch (reason?.kind) {
    case 'rule': {
      const ref = { id: str(reason.ruleId), source: str(reason.source) };
      return rule
        ? [
            rule.scope === 'community'
              ? 'Matched the community rule '
              : 'Matched your rule ',
            ref,
            `: ${matchSummary(rule.match).join(', ')}.`,
          ]
        : ['Matched the rule ', ref, ', which no longer exists.'];
    }
    case 'default':
      return ['No rule matched, so it went to the default folder.'];
    case 'forged-brand':
      return [
        `It claims to come from ${str(reason.brand)} but did not pass authentication.`,
      ];
    case 'display-name-address':
      return [
        `The display name shows another address (${str(reason.address)}).`,
      ];
    case 'display-name-brand':
      return [
        `The display name uses the brand ${str(reason.brand)}, but the sender is not ${str(reason.brand)}.`,
      ];
    default:
      return ['The reason was not recorded.'];
  }
}

export function outcome(row: MessageRow): string {
  switch (row.status) {
    case 'moved':
      return `Moved to ${row.folder}.`;
    case 'kept':
      return 'Kept in the inbox.';
    case 'failed':
      return `The move to ${row.folder} failed: ${row.error ?? 'unknown error'}.`;
    case 'dry-run':
      return 'Dry run: nothing was moved.';
    default:
      return 'The move is not recorded yet.';
  }
}

/** The auth verdict as one line. */
export function authText(verdict: object | undefined): string {
  if (verdict === undefined) return 'not recorded';
  const auth = verdict as Readonly<Record<string, unknown>>;
  const checks = (['dkim', 'spf', 'dmarc'] as const)
    .filter((key) => auth[key] !== undefined)
    .map((key) => `${key} ${str(auth[key])}`);
  const aligned = auth.aligned_domain;
  return [
    ...checks,
    `aligned domain ${typeof aligned === 'string' ? aligned : 'none'}`,
  ].join(', ');
}
