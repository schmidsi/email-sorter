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
