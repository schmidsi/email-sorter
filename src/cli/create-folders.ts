// Usage: npm run create-folders [-- --account NAME] [--config config.yaml]
// Creates the configured folders that are missing in each account, which also
// settles a folder request from the dashboard. Touches nothing else.
import { mkdirSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { AuditLog } from '../audit.ts';
import { parseConfig } from '../config.ts';
import {
  clearFolderRequest,
  createMissingFolders,
} from '../create-folders.ts';
import { ImapMailbox } from '../imap.ts';

const { values } = parseArgs({
  options: {
    account: { type: 'string' },
    config: { type: 'string', default: 'config.yaml' },
  },
});

const config = parseConfig(readFileSync(values.config, 'utf8'), process.env);
mkdirSync('data', { recursive: true, mode: 0o700 });
const audit = AuditLog.open('data/audit.jsonl');

const accounts = config.accounts.filter(
  (a) => values.account === undefined || a.name === values.account,
);
if (accounts.length === 0)
  throw new Error(`no account named "${values.account}" in ${values.config}`);

for (const account of accounts) {
  const mailbox = await ImapMailbox.connect(account);
  try {
    const created = await createMissingFolders(mailbox, account.name, audit);
    clearFolderRequest('data/requests', account.name);
    console.log(
      `${account.name}: ${created.length === 0 ? 'no folders missing' : `created ${created.join(', ')}`}`,
    );
  } finally {
    await mailbox.close();
  }
}
