import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
} from 'node:fs';

export const GENESIS_HASH = '0'.repeat(64);

export interface ChainBreak {
  /** 1-based line number. */
  readonly line: number;
  readonly error: string;
}

export interface ChainResult {
  /** Hash to link the next entry to. */
  readonly lastHash: string;
  readonly breaks: readonly ChainBreak[];
}

/**
 * One JSONL line: the fields, then `prev_hash`, then `hash` = sha256 over the
 * line without `hash`. Changing, removing or reordering any line breaks the
 * chain from that point on.
 */
export function chainEntry(
  prevHash: string,
  fields: Readonly<Record<string, unknown>>,
): string {
  if ('hash' in fields || 'prev_hash' in fields)
    throw new Error('audit fields must not use hash or prev_hash');
  const body = JSON.stringify({ ...fields, prev_hash: prevHash });
  return JSON.stringify({ ...fields, prev_hash: prevHash, hash: sha256(body) });
}

/**
 * Check every line's hash and link, and report every break. After a bad line,
 * verification resyncs: an unparseable or self-inconsistent line is skipped; a
 * valid line with a wrong link starts a new chain.
 */
export function verifyChain(lines: readonly string[]): ChainResult {
  let prev = GENESIS_HASH;
  const breaks: ChainBreak[] = [];
  for (const [index, line] of lines.entries()) {
    const entry = parseJson(line);
    if (entry === undefined) {
      breaks.push({ line: index + 1, error: 'not valid JSON' });
      continue;
    }
    const { hash, ...rest } = entry;
    if (typeof hash !== 'string' || hash !== sha256(JSON.stringify(rest))) {
      breaks.push({ line: index + 1, error: 'hash does not match the entry' });
      continue;
    }
    if (rest.prev_hash !== prev)
      breaks.push({
        line: index + 1,
        error: 'prev_hash does not match the previous entry',
      });
    prev = hash;
  }
  return { lastHash: prev, breaks };
}

export interface AuditOptions {
  /** A lock file older than this is left over from a crashed writer. */
  readonly staleMs?: number;
  /** How long `append` waits for the lock before it throws. */
  readonly timeoutMs?: number;
}

/**
 * Append-only audit log file. Only ever appends (O_APPEND), so it works with
 * `chattr +a` on the host. Opening verifies the whole chain. Each break not yet
 * recorded gets a `chain-break` entry, so tampering or a crash mid-write stays
 * visible without stopping the service.
 *
 * Several processes (the sorter, the dashboard) may append to one file. Each
 * append holds a lock file (`<log>.lock`, created exclusively) and reads the
 * last hash from the file under it, so the chain never forks.
 */
export class AuditLog {
  /** Every break found when the log was opened. */
  readonly breaks: readonly ChainBreak[];
  private readonly path: string;
  private readonly staleMs: number;
  private readonly timeoutMs: number;

  private constructor(
    path: string,
    breaks: readonly ChainBreak[],
    { staleMs = 10_000, timeoutMs = 5_000 }: AuditOptions,
  ) {
    this.path = path;
    this.breaks = breaks;
    this.staleMs = staleMs;
    this.timeoutMs = timeoutMs;
  }

  static open(path: string, options: AuditOptions = {}): AuditLog {
    const { lines } = readLog(path);
    const { breaks } = verifyChain(lines);

    const log = new AuditLog(path, breaks, options);
    const recorded = new Set(
      lines
        .map(parseJson)
        .filter((e) => e?.event === 'chain-break')
        .map((e) => e?.broken_line),
    );
    for (const { line, error } of breaks) {
      if (!recorded.has(line))
        log.append({
          event: 'chain-break',
          at: new Date().toISOString(),
          broken_line: line,
          error,
        });
    }
    return log;
  }

  append(fields: Readonly<Record<string, unknown>>): void {
    this.withLock(() => {
      const { lines, endsCleanly } = readLog(this.path);
      const line = chainEntry(verifyChain(lines).lastHash, fields);
      appendFileSync(this.path, `${endsCleanly ? '' : '\n'}${line}\n`, {
        flag: 'a',
        mode: 0o600,
      });
    });
  }

  private withLock(action: () => void): void {
    const lock = `${this.path}.lock`;
    const deadline = Date.now() + this.timeoutMs;
    for (;;) {
      try {
        closeSync(openSync(lock, 'wx', 0o600));
        break;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        if (isStale(lock, this.staleMs)) {
          rmSync(lock, { force: true });
          continue;
        }
        if (Date.now() > deadline)
          throw new Error(`audit log is locked: ${lock}`, { cause: error });
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      }
    }
    try {
      action();
    } finally {
      rmSync(lock, { force: true });
    }
  }
}

/** The log's lines, and whether the last one is complete (crash safety). */
function readLog(path: string): { lines: string[]; endsCleanly: boolean } {
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return { lines, endsCleanly: text === '' || text.endsWith('\n') };
}

function isStale(lock: string, staleMs: number): boolean {
  try {
    return Date.now() - statSync(lock).mtimeMs > staleMs;
  } catch {
    return false; // released meanwhile: just try again
  }
}

function parseJson(line: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}
