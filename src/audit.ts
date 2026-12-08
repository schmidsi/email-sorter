import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

export const GENESIS_HASH = '0'.repeat(64);

export type ChainResult = { ok: true; lastHash: string } | { ok: false; line: number; error: string };

/**
 * One JSONL line: the fields, then `prev_hash`, then `hash` = sha256 over the line without `hash`.
 * Changing, removing or reordering any line breaks the chain from that point on.
 */
export function chainEntry(prevHash: string, fields: Readonly<Record<string, unknown>>): string {
  if ('hash' in fields || 'prev_hash' in fields) throw new Error('audit fields must not use hash or prev_hash');
  const body = JSON.stringify({ ...fields, prev_hash: prevHash });
  return JSON.stringify({ ...fields, prev_hash: prevHash, hash: sha256(body) });
}

/** Check every line's hash and link. Line numbers in errors are 1-based. */
export function verifyChain(lines: readonly string[]): ChainResult {
  let prev = GENESIS_HASH;
  for (const [index, line] of lines.entries()) {
    const fail = (error: string): ChainResult => ({ ok: false, line: index + 1, error });
    let entry: Record<string, unknown>;
    try {
      entry = JSON.parse(line);
    } catch {
      return fail('not valid JSON');
    }
    const { hash, ...rest } = entry;
    if (rest.prev_hash !== prev) return fail('prev_hash does not match the previous entry');
    if (hash !== sha256(JSON.stringify(rest))) return fail('hash does not match the entry');
    prev = hash;
  }
  return { ok: true, lastHash: prev };
}

/**
 * Append-only audit log file. Only ever appends (O_APPEND), so it works with `chattr +a` on the host.
 * Opening verifies the whole chain: a tampered log stops the service instead of being extended.
 */
export class AuditLog {
  private readonly path: string;
  private lastHash: string;

  private constructor(path: string, lastHash: string) {
    this.path = path;
    this.lastHash = lastHash;
  }

  static open(path: string): AuditLog {
    const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
    const result = verifyChain(text.split('\n').filter((line) => line !== ''));
    if (!result.ok) throw new Error(`audit log ${path} is corrupt at line ${result.line}: ${result.error}`);
    return new AuditLog(path, result.lastHash);
  }

  append(fields: Readonly<Record<string, unknown>>): void {
    const line = chainEntry(this.lastHash, fields);
    appendFileSync(this.path, `${line}\n`, { flag: 'a', mode: 0o600 });
    this.lastHash = JSON.parse(line).hash;
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
