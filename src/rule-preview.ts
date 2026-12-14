import type { AuthVerdict, Message } from './domain.ts';
import type { MessageRow } from './log-index.ts';
import { parseDraft, type RuleInput } from './rule-store.ts';
import { findMatchingRule } from './rules.ts';

export interface RulePreview {
  /** Past messages (counted once each) the draft would match. */
  readonly matches: number;
  /** Past messages looked at. */
  readonly considered: number;
  /** Of the matches, those that were already sorted to the draft's folder. */
  readonly sameFolder: number;
  /** Up to five matches, newest first. */
  readonly examples: readonly {
    id: number;
    at: string;
    account: string;
    from: string;
    subject?: string;
    folder: string;
  }[];
  /** Conditions of the draft the log cannot answer, so they were skipped. */
  readonly ignored: readonly string[];
  /** Messages skipped because the draft needs auth and the log has none. */
  readonly skippedNoAuth: number;
  /** False if nothing is left to check once the ignored conditions are gone. */
  readonly evaluable: boolean;
}

/** What the audit log does not record about a message. */
const UNKNOWN_CONDITIONS = ['list_id', 'headers'] as const;
const EXAMPLES = 5;

/**
 * How many past messages a rule draft would match, using the sorter's own
 * matching (`findMatchingRule`) on the sender, subject and auth verdict the log
 * recorded. Read only. Throws `RuleStoreError` for an invalid draft.
 */
export function previewRule(
  rows: readonly MessageRow[],
  input: RuleInput,
): RulePreview {
  const draft = parseDraft(input);
  const ignored = UNKNOWN_CONDITIONS.filter((key) => key in draft.match);
  const match = Object.fromEntries(
    Object.entries(draft.match).filter(
      ([key]) => !(UNKNOWN_CONDITIONS as readonly string[]).includes(key),
    ),
  );
  const evaluable = Object.keys(match).length > 0;
  const rule = { ...draft, match };

  const latest = new Map<string, MessageRow>();
  for (const row of rows)
    latest.set(`${row.account}\n${row.messageId ?? row.id}`, row);

  let matches = 0;
  let sameFolder = 0;
  let skippedNoAuth = 0;
  const found: MessageRow[] = [];
  for (const row of latest.values()) {
    if (!evaluable) break;
    if (draft.requireAuth && row.auth === undefined) {
      skippedNoAuth++;
      continue;
    }
    if (findMatchingRule([rule], toMessage(row), toVerdict(row)) === undefined)
      continue;
    matches++;
    if (row.folder === draft.action) sameFolder++;
    found.push(row);
  }
  return {
    matches,
    considered: latest.size,
    sameFolder,
    examples: found
      .toSorted((a, b) => b.id - a.id)
      .slice(0, EXAMPLES)
      .map(({ id, at, account, from, subject, folder }) => ({
        id,
        at,
        account,
        from,
        ...(subject !== undefined && { subject }),
        folder,
      })),
    ignored,
    skippedNoAuth,
    evaluable,
  };
}

function toMessage(row: MessageRow): Message {
  return {
    messageId: row.messageId ?? '',
    from: row.from,
    fromName: '',
    subject: row.subject ?? '',
    headers: {},
    headerLines: [],
  };
}

function toVerdict({ auth }: MessageRow): AuthVerdict {
  const result = (value: unknown) =>
    value === 'pass' || value === 'fail' ? value : 'none';
  return {
    dkim: result(auth?.dkim),
    spf: result(auth?.spf),
    dmarc: result(auth?.dmarc),
    alignedDomain:
      typeof auth?.aligned_domain === 'string' ? auth.aligned_domain : null,
  };
}
