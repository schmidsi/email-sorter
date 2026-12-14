import {
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

/**
 * A request to create the configured folders of an account. The dashboard has
 * no mailbox access, so it only records the request; the sorter carries it out
 * on its next live run and then removes it.
 *
 * Stored as `<dir>/create-folders.<account>` holding `{"account", "at"}`.
 */
export interface FolderRequest {
  readonly account: string;
  /** ISO time of the request. */
  readonly at: string;
}

const PREFIX = 'create-folders.';

/** Safe to use as a file name part: no separators, not `.` or `..`. */
export function isAccountName(name: string): boolean {
  return /^[A-Za-z0-9._-]+$/.test(name) && name !== '.' && name !== '..';
}

/** Records the request, replacing a pending one. Atomic (temp + rename). */
export function writeFolderRequest(
  dir: string,
  account: string,
  now: Date = new Date(),
): FolderRequest {
  const request = { account, at: now.toISOString() };
  const path = requestPath(dir, account);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const temp = join(dir, `.tmp-${PREFIX}${account}`);
  writeFileSync(temp, JSON.stringify(request), { mode: 0o600 });
  renameSync(temp, path);
  return request;
}

/** The pending request of the account, if there is a readable one. */
export function readFolderRequest(
  dir: string,
  account: string,
): FolderRequest | undefined {
  try {
    const value: unknown = JSON.parse(
      readFileSync(requestPath(dir, account), 'utf8'),
    );
    const { at, account: named } = value as Partial<FolderRequest>;
    return named === account && typeof at === 'string'
      ? { account, at }
      : undefined;
  } catch {
    return undefined;
  }
}

/** Every pending request, by account name. Unreadable files are ignored. */
export function listFolderRequests(dir: string): FolderRequest[] {
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return [];
  }
  return files
    .filter((file) => file.startsWith(PREFIX))
    .map((file) => file.slice(PREFIX.length))
    .filter(isAccountName)
    .toSorted((a, b) => a.localeCompare(b))
    .flatMap((account) => readFolderRequest(dir, account) ?? []);
}

/** Removes the request once it is done. Fine if there is none. */
export function removeFolderRequest(dir: string, account: string): void {
  rmSync(requestPath(dir, account), { force: true });
}

function requestPath(dir: string, account: string): string {
  if (!isAccountName(account))
    throw new Error(`not a valid account name: ${account}`);
  return join(dir, `${PREFIX}${account}`);
}
