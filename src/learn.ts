import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname } from 'node:path';
import { parse, stringify } from 'yaml';
import type { AuditLog } from './audit.ts';
import { verdictFromHeaders } from './auth.ts';
import type { AccountConfig, FolderMap } from './config.ts';
import type { FolderLabel, ImapMailbox } from './imap.ts';
import { learnRule } from './learner.ts';
import { parseMessage } from './message.ts';
import { messageKey, type MoveTracker } from './move-tracker.ts';
import type { Rule } from './rules.ts';

/** What finding user moves needs: reading only. */
export type FolderSource = Pick<ImapMailbox, 'fetchSince'>;

export interface LearnDeps {
  readonly tracker: MoveTracker;
  readonly audit: AuditLog;
  /** YAML file the learned rules are written to. */
  readonly rulesPath: string;
  readonly now?: () => Date;
}

export interface UserMove {
  readonly uid: number;
  readonly messageId: string;
  readonly from: string;
  readonly fromFolder: keyof FolderMap;
  readonly folder: keyof FolderMap;
  /** Absent when the move teaches nothing (see `learnRule`). */
  readonly rule?: Rule;
}

const BATCH_SIZE = 50;

/**
 * A folder never scanned before is tracked from its current end: only moves
 * made from now on count, so a big archive isn't downloaded on the first run.
 */
export async function startTracking(
  source: Pick<ImapMailbox, 'uidNext'>,
  account: AccountConfig,
  tracker: MoveTracker,
): Promise<void> {
  for (const folder of Object.keys(account.folders) as FolderLabel[]) {
    if (tracker.lastUid(account.name, folder) === 0)
      tracker.setLastUid(
        account.name,
        folder,
        (await source.uidNext(folder)) - 1,
      );
  }
}

/**
 * Scans every configured folder for mail that arrived since the last scan. A
 * message the tracker last saw in another folder was moved by the user: the
 * move is audited and, where it teaches something, saved as a rule. Mail never
 * seen before is only remembered, so moving it later counts. New inbox mail is
 * left for the sorter to remember, so it can tell what it hasn't sorted yet.
 */
export async function learnFromMoves(
  source: FolderSource,
  account: AccountConfig,
  deps: LearnDeps,
): Promise<UserMove[]> {
  const { tracker, audit, rulesPath, now = () => new Date() } = deps;
  const moves: UserMove[] = [];
  for (const folder of Object.keys(account.folders) as FolderLabel[]) {
    for (;;) {
      const afterUid = tracker.lastUid(account.name, folder);
      const batch = await source.fetchSince(folder, afterUid, BATCH_SIZE);
      if (batch.length === 0) break;
      for (const raw of batch) {
        const message = await parseMessage(raw.source);
        const key = messageKey(message, raw.source);
        const before = tracker.get(account.name, key);
        if (before?.folder === folder) continue;
        if (before === undefined && folder === 'inbox') continue;
        tracker.record(account.name, key, folder, 'user', now());
        if (before === undefined) continue;

        const auth = verdictFromHeaders(message, account.authservId);
        const rule = learnRule(message, auth, folder);
        if (rule !== undefined) saveRule(rulesPath, rule, now());
        const { messageId, from } = message;
        const fromFolder = before.folder;
        audit.append({
          event: 'user-move',
          at: now().toISOString(),
          account: account.name,
          uid: raw.uid,
          message_id: messageId,
          from,
          from_folder: fromFolder,
          folder,
          ...(rule && { rule: rule.id }),
        });
        moves.push({
          uid: raw.uid,
          messageId,
          from,
          fromFolder,
          folder,
          ...(rule && { rule }),
        });
      }
      tracker.setLastUid(account.name, folder, batch.at(-1)!.uid);
    }
  }
  return moves;
}

/**
 * Adds the rule to the YAML file, replacing a rule with the same id in place.
 * Written to a temp file and renamed, so a crash never leaves half a file.
 */
function saveRule(path: string, rule: Rule, at: Date): void {
  const existing: unknown = existsSync(path)
    ? parse(readFileSync(path, 'utf8'))
    : null;
  const rules = Array.isArray(existing) ? (existing as { id?: unknown }[]) : [];
  const entry = {
    id: rule.id,
    match: { ...rule.match, require_auth: rule.requireAuth },
    action: rule.action,
    learned: at.toISOString(),
  };
  const index = rules.findIndex((r) => r.id === rule.id);
  if (index === -1) rules.push(entry);
  else rules[index] = entry;

  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.tmp`;
  writeFileSync(
    temp,
    `# Learned from your moves. Edit or delete freely.\n${stringify(rules)}`,
  );
  renameSync(temp, path);
}
