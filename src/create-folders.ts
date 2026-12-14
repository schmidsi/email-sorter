import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AuditLog } from './audit.ts';
import type { ImapMailbox } from './imap.ts';

/**
 * Creates the configured folders that don't exist yet, audits each one and
 * returns their paths.
 */
export async function createMissingFolders(
  mailbox: Pick<ImapMailbox, 'createFolders'>,
  account: string,
  audit: AuditLog,
): Promise<string[]> {
  const created = await mailbox.createFolders();
  for (const folder of created)
    audit.append({
      event: 'create-folder',
      at: new Date().toISOString(),
      account,
      folder,
    });
  return created;
}

/**
 * The marker file the dashboard writes to ask for an account's folders (it has
 * no IMAP access itself). Account names are [A-Za-z0-9._-]+.
 */
function folderRequestPath(requests: string, account: string): string {
  return join(requests, `create-folders.${account}`);
}

/**
 * Carries out a pending folder request for the account: creates the missing
 * folders, then removes the request. Undefined if nothing was requested. A
 * failure keeps the request, so the next run tries again.
 */
export async function createRequestedFolders(
  mailbox: Pick<ImapMailbox, 'createFolders'>,
  account: string,
  audit: AuditLog,
  requests: string,
): Promise<string[] | undefined> {
  if (!existsSync(folderRequestPath(requests, account))) return undefined;
  const created = await createMissingFolders(mailbox, account, audit);
  clearFolderRequest(requests, account);
  return created;
}

/** Removes the account's folder request, if there is one. */
export function clearFolderRequest(requests: string, account: string): void {
  rmSync(folderRequestPath(requests, account), { force: true });
}
