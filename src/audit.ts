import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  readSync,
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
 * Checks lines one at a time, so a log can be verified as it grows. After a
 * bad line, verification resyncs: an unparseable or self-inconsistent line is
 * skipped; a valid line with a wrong link starts a new chain.
 */
export class ChainVerifier {
  readonly breaks: ChainBreak[] = [];
  private prev = GENESIS_HASH;
  private lines = 0;

  /** Hash to link the next entry to. */
  get lastHash(): string {
    return this.prev;
  }

  push(line: string): void {
    const number = ++this.lines;
    const entry = parseJson(line);
    if (entry === undefined) {
      this.breaks.push({ line: number, error: 'not valid JSON' });
      return;
    }
    const { hash, ...rest } = entry;
    if (typeof hash !== 'string' || hash !== sha256(JSON.stringify(rest))) {
      this.breaks.push({
        line: number,
        error: 'hash does not match the entry',
      });
      return;
    }
    if (rest.prev_hash !== this.prev)
      this.breaks.push({
        line: number,
        error: 'prev_hash does not match the previous entry',
      });
    this.prev = hash;
  }
}

/** Check every line's hash and link, and report every break. */
export function verifyChain(lines: readonly string[]): ChainResult {
  const verifier = new ChainVerifier();
  for (const line of lines) verifier.push(line);
  return { lastHash: verifier.lastHash, breaks: verifier.breaks };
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
      const { lastHash, endsCleanly } = tailState(this.path);
      const line = chainEntry(lastHash, fields);
      appendFileSync(this.path, `${endsCleanly ? '' : '\n'}${line}\n`, {
        flag: 'a',
        mode: 0o600,
      });
    });
  }

  /**
   * A view of this log that adds `fields` to every entry (for example the id
   * of the current run). Same file, same chain.
   */
  withFields(fields: Readonly<Record<string, unknown>>): AuditLog {
    const scoped = Object.create(this) as AuditLog;
    scoped.append = (entry) => this.append({ ...entry, ...fields });
    return scoped;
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

const TAIL_BYTES = 64 * 1024;

/**
 * The hash to link the next entry to, and whether the file ends in a newline.
 * Reads only the end of the file; falls back to verifying the whole log when
 * its last line is not a complete, intact entry.
 */
function tailState(path: string): { lastHash: string; endsCleanly: boolean } {
  if (!existsSync(path)) return { lastHash: GENESIS_HASH, endsCleanly: true };
  const fd = openSync(path, 'r');
  let tail: string;
  let whole: boolean;
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, TAIL_BYTES);
    const buffer = Buffer.alloc(length);
    readSync(fd, buffer, 0, length, size - length);
    tail = buffer.toString('utf8');
    whole = size <= TAIL_BYTES;
  } finally {
    closeSync(fd);
  }
  if (tail === '') return { lastHash: GENESIS_HASH, endsCleanly: true };
  if (tail.endsWith('\n')) {
    const lines = tail.slice(0, -1).split('\n');
    const last = lines.at(-1)!;
    // The first line of a partial tail may be cut off.
    if (whole || lines.length > 1) {
      const entry = parseJson(last);
      const { hash, ...rest } = entry ?? {};
      if (typeof hash === 'string' && hash === sha256(JSON.stringify(rest)))
        return { lastHash: hash, endsCleanly: true };
    }
  }
  const { lines, endsCleanly } = readLog(path);
  return { lastHash: verifyChain(lines).lastHash, endsCleanly };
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
