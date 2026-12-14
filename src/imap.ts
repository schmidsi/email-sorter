import { ImapFlow } from 'imapflow';
import type { ConnectionOptions } from 'node:tls';
import type { AccountConfig, FolderMap } from './config.ts';
import { isFolder, type Folder } from './domain.ts';

/**
 * A configured folder: a sorting target, or Archive/Unsubscribe (read, never
 * moved into).
 */
export type FolderLabel = keyof FolderMap;

export interface RawMessage {
  readonly uid: number;
  readonly source: Buffer;
}

/** What the sorter reads of a mail you sent: who got it and when. */
export interface SentMail {
  readonly uid: number;
  readonly date: Date | undefined;
  /** To, Cc and Bcc addresses, lowercase. */
  readonly recipients: readonly string[];
}

export interface ConnectOptions {
  /** Only for tests against servers with self-signed certificates. */
  readonly tls?: ConnectionOptions;
  /** Only for tests: act as if the server lacked UIDPLUS. */
  readonly ignoreUidPlus?: boolean;
}

/**
 * The only IMAP adapter. It can list folders, create missing configured
 * folders, read UIDNEXT, fetch messages without marking them read, watch the
 * inbox, and MOVE between configured folders. Nothing else: no delete, rename,
 * append, expunge or flag changes. The underlying client is private, so the
 * rest of the code can't reach it.
 */
export class ImapMailbox {
  readonly #client: ImapFlow;
  readonly #account: AccountConfig;
  readonly #options: ConnectOptions;
  #watcher: ImapFlow | undefined;

  private constructor(
    client: ImapFlow,
    account: AccountConfig,
    options: ConnectOptions,
  ) {
    this.#client = client;
    this.#account = account;
    this.#options = options;
  }

  /**
   * Connects over TLS (always) and verifies the certificate unless
   * `options.tls` says otherwise.
   */
  static async connect(
    account: AccountConfig,
    options: ConnectOptions = {},
  ): Promise<ImapMailbox> {
    return new ImapMailbox(
      await openClient(account, options),
      account,
      options,
    );
  }

  /** Throws if a configured folder does not exist. */
  async checkFolders(): Promise<void> {
    const missing = await this.#missingFolders();
    if (missing.length > 0)
      throw new Error(
        `${this.#account.name}: missing folders: ${missing.join(', ')}`,
      );
  }

  /**
   * Creates the configured folders that don't exist yet and returns their
   * paths. Never touches others.
   */
  async createFolders(): Promise<string[]> {
    const missing = await this.#missingFolders();
    for (const path of missing) await this.#client.mailboxCreate(path);
    return missing;
  }

  /**
   * Messages with a UID above `afterUid`, oldest first; at most `limit` of
   * them, so a large folder can be read in batches. Fetched with BODY.PEEK, so
   * \Seen is untouched.
   */
  async fetchSince(
    label: FolderLabel,
    afterUid: number,
    limit = Infinity,
  ): Promise<RawMessage[]> {
    const lock = await this.#client.getMailboxLock(this.#path(label));
    try {
      if (this.#client.mailbox === false || this.#client.mailbox.exists === 0)
        return [];
      // "N:*" also matches the newest message when N is above every UID.
      const found =
        (await this.#client.search(
          { uid: `${afterUid + 1}:*` },
          { uid: true },
        )) || [];
      const uids = found
        .filter((uid) => uid > afterUid)
        .toSorted((a, b) => a - b)
        .slice(0, limit);
      if (uids.length === 0) return [];
      const messages: RawMessage[] = [];
      for await (const msg of this.#client.fetch(
        uids.join(','),
        { uid: true, source: true },
        { uid: true },
      )) {
        if (msg.source !== undefined)
          messages.push({ uid: msg.uid, source: msg.source });
      }
      return messages.toSorted((a, b) => a.uid - b.uid);
    } finally {
      lock.release();
    }
  }

  /**
   * Mails in the Sent folder with a UID above `afterUid`, oldest first, at most
   * `limit`. Reads only the envelope, never the content, and changes no
   * flags. Empty if there is no Sent folder.
   */
  async fetchSent(afterUid: number, limit: number): Promise<SentMail[]> {
    const path = await this.#sentPath();
    if (path === undefined) return [];
    const lock = await this.#client.getMailboxLock(path, { readOnly: true });
    try {
      if (this.#client.mailbox === false || this.#client.mailbox.exists === 0)
        return [];
      const found =
        (await this.#client.search(
          { uid: `${afterUid + 1}:*` },
          { uid: true },
        )) || [];
      const uids = found
        .filter((uid) => uid > afterUid)
        .toSorted((a, b) => a - b)
        .slice(0, limit);
      if (uids.length === 0) return [];
      const mails: SentMail[] = [];
      for await (const msg of this.#client.fetch(
        uids.join(','),
        { uid: true, envelope: true },
        { uid: true },
      )) {
        const { to = [], cc = [], bcc = [], date } = msg.envelope ?? {};
        mails.push({
          uid: msg.uid,
          date:
            date instanceof Date && !Number.isNaN(date.getTime())
              ? date
              : undefined,
          recipients: [...to, ...cc, ...bcc].flatMap((a) =>
            a.address ? [a.address.toLowerCase()] : [],
          ),
        });
      }
      return mails.toSorted((a, b) => a.uid - b.uid);
    } finally {
      lock.release();
    }
  }

  /** The UID the next message in this folder will get. */
  async uidNext(label: FolderLabel): Promise<number> {
    const status = await this.#client.status(this.#path(label), {
      uidNext: true,
    });
    if (!status || status.uidNext === undefined)
      throw new Error(`${label}: server did not report UIDNEXT`);
    return status.uidNext;
  }

  /**
   * Whether `move` sends one MOVE for many messages. That needs UIDPLUS
   * (RFC 4315), which reports what was moved; without it, messages move one
   * at a time, which is much slower.
   */
  get movesInBatches(): boolean {
    return (
      this.#client.capabilities.has('UIDPLUS') && !this.#options.ignoreUidPlus
    );
  }

  /**
   * Moves messages and returns the UIDs that were moved; a UID that isn't in
   * `from` is left out. The target must be a sorting folder; Archive,
   * Unsubscribe or any other path is refused.
   */
  async move(uids: number[], from: FolderLabel, to: Folder): Promise<number[]> {
    if (!isFolder(to))
      throw new Error(`"${String(to)}" is not a target folder`);
    const lock = await this.#client.getMailboxLock(this.#path(from));
    try {
      if (this.movesInBatches) {
        const result = await this.#client.messageMove(
          uids.join(','),
          this.#path(to),
          { uid: true },
        );
        const moved = result ? result.uidMap : undefined;
        if (moved === undefined)
          throw new Error(`moving ${uids.length} messages to ${to} failed`);
        return uids.filter((uid) => moved.has(uid));
      }
      // Without UIDPLUS a MOVE doesn't say what it moved, so check that each
      // message exists, then move it alone.
      const moved: number[] = [];
      for (const uid of uids) {
        const found = await this.#client.search(
          { uid: String(uid) },
          { uid: true },
        );
        if (!found || !found.includes(uid)) continue;
        if (
          await this.#client.messageMove(String(uid), this.#path(to), {
            uid: true,
          })
        )
          moved.push(uid);
      }
      return moved;
    } finally {
      lock.release();
    }
  }

  /**
   * Calls `onNewMail` whenever the inbox grows. Uses its own connection that
   * only IDLEs on the inbox.
   */
  async watchInbox(onNewMail: () => void): Promise<void> {
    // This connection only ever IDLEs, so start IDLE after 1s instead of
    // imapflow's default 15s.
    this.#watcher ??= await openClient(this.#account, this.#options, {
      autoIdleDelay: 1000,
    });
    const inbox = this.#path('inbox');
    this.#watcher.on(
      'exists',
      (event: { path: string; count: number; prevCount: number }) => {
        if (event.path === inbox && event.count > event.prevCount) onNewMail();
      },
    );
    await this.#watcher.mailboxOpen(inbox, { readOnly: true });
  }

  async close(): Promise<void> {
    await Promise.allSettled([this.#client.logout(), this.#watcher?.logout()]);
  }

  /** The folder flagged \Sent (RFC 6154), else one named "Sent". */
  async #sentPath(): Promise<string | undefined> {
    const folders = await this.#client.list();
    return (
      folders.find((f) => f.specialUse === '\\Sent') ??
      folders.find((f) => f.path === 'Sent')
    )?.path;
  }

  async #missingFolders(): Promise<string[]> {
    const existing = new Set(
      (await this.#client.list()).map((mailbox) => mailbox.path),
    );
    return Object.values(this.#account.folders)
      .filter((path) => !existing.has(path))
      .toSorted();
  }

  #path(label: FolderLabel): string {
    const path = this.#account.folders[label];
    if (path === undefined)
      throw new Error(
        `folder "${label}" is not configured for ${this.#account.name}`,
      );
    return path;
  }
}

async function openClient(
  account: AccountConfig,
  options: ConnectOptions,
  tuning: { autoIdleDelay?: number } = {},
): Promise<ImapFlow> {
  const client = new ImapFlow({
    ...tuning,
    host: account.host,
    port: account.port,
    secure: true,
    auth: { user: account.username, pass: account.password },
    logger: false,
    ...(options.tls === undefined ? {} : { tls: options.tls }),
  });
  // Without a listener, a dropped connection would crash the process.
  // Reconnecting comes with the watcher.
  client.on('error', (error: Error) =>
    console.error(`imap ${account.name}: ${error.message}`),
  );
  await client.connect();
  try {
    requireCapabilities(client.capabilities, account.name);
  } catch (error) {
    await client.logout();
    throw error;
  }
  return client;
}

/**
 * Throws unless the server has MOVE (RFC 6851). Without it imapflow would
 * copy, flag \Deleted and expunge.
 */
export function requireCapabilities(
  capabilities: ReadonlyMap<string, unknown>,
  account: string,
): void {
  if (!capabilities.has('MOVE'))
    throw new Error(
      `${account}: the IMAP server does not support the MOVE extension`,
    );
}
