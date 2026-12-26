// Usage: npm run dry-run [-- --last N | --all] [--account NAME] [--config FILE]
//        npm run sort-live -- --account NAME [--last N | --all] [--new]
//          [--config FILE]
// Classifies the newest N inbox messages (default 20), or with --all the whole
// inbox in batches, and prints the decisions. A dry run
// moves nothing and covers every account. A live run moves mail to its folder
// and must name one account. It first learns from the moves you made since
// the last run (rules/personal/learned.yaml), so they apply right away, and
// reads who you wrote to from the Sent folder.
import { mkdirSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { AuditLog } from '../audit.ts';
import { parseConfig } from '../config.ts';
import { createRequestedFolders } from '../create-folders.ts';
import { sortInbox } from '../sort.ts';
import { ImapMailbox } from '../imap.ts';
import { learnFromMoves, startTracking } from '../learn.ts';
import { MoveTracker } from '../move-tracker.ts';
import { loadRules } from '../rule-store.ts';
import { recordRun } from '../run.ts';
import { scanSent } from '../replied.ts';
import { selectLanguages } from '../rules.ts';

const { values } = parseArgs({
  options: {
    last: { type: 'string', default: '20' },
    all: { type: 'boolean', default: false },
    account: { type: 'string' },
    live: { type: 'boolean', default: false },
    new: { type: 'boolean', default: false },
    config: { type: 'string', default: 'config.yaml' },
  },
});
const last = values.all ? Infinity : Number(values.last);
if (!values.all && (!Number.isInteger(last) || last < 1))
  throw new Error('--last must be a positive integer');
if (values.live && values.account === undefined)
  throw new Error('--live needs --account NAME');
if (values.new && !values.live) throw new Error('--new needs --live');

const config = parseConfig(readFileSync(values.config, 'utf8'), process.env);

const loadContext = () => ({
  personalRules: selectLanguages(
    loadRules('rules/personal', 'personal'),
    config.languages,
  ),
  communityRules: selectLanguages(
    loadRules('rules/community', 'community'),
    config.languages,
  ),
  protectedBrands: config.protectedBrands,
});

mkdirSync('data', { recursive: true, mode: 0o700 });
const audit = AuditLog.open('data/audit.jsonl');
const tracker = values.live ? MoveTracker.open('data/state.sqlite') : undefined;

const accounts = config.accounts.filter(
  (a) => values.account === undefined || a.name === values.account,
);
if (accounts.length === 0)
  throw new Error(`no account named "${values.account}" in ${values.config}`);

for (const account of accounts) {
  let mailbox: ImapMailbox;
  try {
    mailbox = await ImapMailbox.connect(account);
  } catch (error) {
    console.error(
      `\n${account.name}: cannot connect: ${(error as { responseText?: string }).responseText ?? String(error)}`,
    );
    process.exitCode = 1;
    continue;
  }
  try {
    const results = await recordRun(
      audit,
      {
        account: account.name,
        live: tracker !== undefined,
        ...(values.all ? { all: true } : { last }),
      },
      async (runAudit) => {
        if (tracker !== undefined) {
          const created = await createRequestedFolders(
            mailbox,
            account.name,
            runAudit,
            'data/requests',
          );
          if (created !== undefined)
            console.log(
              `${account.name}: requested folders: ${created.length === 0 ? 'none missing' : `created ${created.join(', ')}`}`,
            );
        }
        if (tracker === undefined) {
          await mailbox
            .checkFolders()
            .catch((error: Error) =>
              console.warn(`warning: ${error.message} (dry run: not created)`),
            );
        } else {
          // A live run needs every folder: `npm run create-folders` or a request
          // from the dashboard creates them.
          await mailbox.checkFolders();
        }
        if (!mailbox.movesInBatches) {
          const message =
            'the IMAP server lacks UIDPLUS: mail is moved one message at a time, which is much slower';
          console.warn(`warning: ${account.name}: ${message}`);
          runAudit.append({
            event: 'warning',
            at: new Date().toISOString(),
            account: account.name,
            warning: 'no-uidplus',
            message,
          });
        }
        if (tracker !== undefined) {
          await startTracking(mailbox, account, tracker);
          const moves = await learnFromMoves(mailbox, account, {
            tracker,
            audit: runAudit,
            rulesPath: 'rules/personal/learned.yaml',
          });
          const replied = await scanSent(mailbox, account.name, {
            tracker,
            audit: runAudit,
          });
          console.log(
            `\n${account.name}: ${moves.length} moves by you, ${replied.length} new people you wrote to`,
          );
          for (const m of moves)
            console.log(
              `${m.fromFolder} → ${m.folder}: ${m.from}${m.rule ? ' (rule learned)' : ''}`,
            );
        }
        return sortInbox(
          mailbox,
          account,
          {
            ...loadContext(),
            repliedTo: tracker?.repliedTo(account.name) ?? new Set(),
          },
          runAudit,
          last,
          tracker && { mailbox, tracker, onlyNew: values.new },
        );
      },
    );

    console.log(
      `\n${account.name}: newest ${results.length} inbox messages${tracker ? ' (LIVE: moved)' : ' (dry run)'}`,
    );
    const counts = new Map<string, number>();
    for (const r of results) {
      counts.set(r.decision.folder, (counts.get(r.decision.folder) ?? 0) + 1);
      const reason =
        r.decision.reason.kind === 'rule'
          ? r.decision.reason.ruleId
          : r.decision.reason.kind;
      const auth = r.auth.alignedDomain ?? `unaligned (dmarc=${r.auth.dmarc})`;
      console.log(
        [
          r.decision.folder.padEnd(13),
          reason.padEnd(30),
          r.from.padEnd(40),
          auth.padEnd(28),
          r.subject.slice(0, 60),
        ].join(' '),
      );
    }
    console.log(
      `summary: ${[...counts].map(([folder, n]) => `${folder} ${n}`).join(', ')}`,
    );
    const failed = results.filter((r) => r.error !== undefined);
    for (const r of failed) console.error(`failed: UID ${r.uid}: ${r.error}`);
    if (failed.length > 0) process.exitCode = 1;
  } finally {
    await mailbox.close();
  }
}
