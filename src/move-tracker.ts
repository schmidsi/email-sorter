import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { FolderMap } from './config.ts';
import type { Message } from './domain.ts';

export type PlacedBy = 'system' | 'user';

export interface Placement {
  readonly folder: keyof FolderMap;
  readonly placedBy: PlacedBy;
  readonly placedAt: Date;
}

/**
 * Remembers the last known folder of every message. Our own moves are recorded
 * before they happen, so a message found anywhere else was moved by the user.
 */
export class MoveTracker {
  readonly #db: DatabaseSync;

  private constructor(db: DatabaseSync) {
    this.#db = db;
  }

  /**
   * Opens (or creates) the SQLite file at `path`; ":memory:" keeps it in
   * memory.
   */
  static open(path: string): MoveTracker {
    const db = new DatabaseSync(path);
    db.exec(`CREATE TABLE IF NOT EXISTS placements (
      account TEXT NOT NULL,
      message_key TEXT NOT NULL,
      folder TEXT NOT NULL,
      placed_by TEXT NOT NULL CHECK (placed_by IN ('system', 'user')),
      placed_at TEXT NOT NULL,
      PRIMARY KEY (account, message_key)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS folder_scans (
      account TEXT NOT NULL,
      folder TEXT NOT NULL,
      last_uid INTEGER NOT NULL,
      PRIMARY KEY (account, folder)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS replied (
      account TEXT NOT NULL,
      address TEXT NOT NULL,
      PRIMARY KEY (account, address)
    ) STRICT`);
    return new MoveTracker(db);
  }

  record(
    account: string,
    key: string,
    folder: keyof FolderMap,
    placedBy: PlacedBy,
    at: Date,
  ): void {
    this.#db
      .prepare(
        'INSERT OR REPLACE INTO placements (account, message_key, folder, placed_by, placed_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(account, key, folder, placedBy, at.toISOString());
  }

  get(account: string, key: string): Placement | undefined {
    const row = this.#db
      .prepare(
        'SELECT folder, placed_by, placed_at FROM placements WHERE account = ? AND message_key = ?',
      )
      .get(account, key);
    if (row === undefined) return undefined;
    return {
      folder: row.folder as keyof FolderMap,
      placedBy: row.placed_by as PlacedBy,
      placedAt: new Date(row.placed_at as string),
    };
  }

  /** The highest UID already scanned in a folder; 0 if none. */
  lastUid(account: string, folder: string): number {
    const row = this.#db
      .prepare(
        'SELECT last_uid FROM folder_scans WHERE account = ? AND folder = ?',
      )
      .get(account, folder);
    return row === undefined ? 0 : Number(row.last_uid);
  }

  setLastUid(account: string, folder: string, uid: number): void {
    this.#db
      .prepare(
        'INSERT OR REPLACE INTO folder_scans (account, folder, last_uid) VALUES (?, ?, ?)',
      )
      .run(account, folder, uid);
  }

  /**
   * Remembers that the user wrote to this address. True the first time,
   * false if it was known.
   */
  markReplied(account: string, address: string): boolean {
    const { changes } = this.#db
      .prepare('INSERT OR IGNORE INTO replied (account, address) VALUES (?, ?)')
      .run(account, address);
    return changes > 0;
  }

  /** Every address the user wrote to from this account. */
  repliedTo(account: string): Set<string> {
    return new Set(
      this.#db
        .prepare('SELECT address FROM replied WHERE account = ?')
        .all(account)
        .map((row) => row.address as string),
    );
  }

  close(): void {
    this.#db.close();
  }
}

/**
 * Identifies a message across folders: its Message-ID, or a hash of the raw
 * message if it has none.
 */
export function messageKey(message: Message, source: Buffer): string {
  return message.messageId !== ''
    ? message.messageId
    : `sha256:${createHash('sha256').update(source).digest('hex')}`;
}
