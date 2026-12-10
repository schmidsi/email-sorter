import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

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

/**
 * Append-only audit log file. Only ever appends (O_APPEND), so it works with
 * `chattr +a` on the host. Opening verifies the whole chain. Each break not yet
 * recorded gets a `chain-break` entry, so tampering or a crash mid-write stays
 * visible without stopping the service.
 */
export class AuditLog {
  /** Every break found when the log was opened. */
  readonly breaks: readonly ChainBreak[];
  private readonly path: string;
  private lastHash: string;
  private needsNewline: boolean;

  private constructor(
    path: string,
    lastHash: string,
    breaks: readonly ChainBreak[],
    needsNewline: boolean,
  ) {
    this.path = path;
    this.lastHash = lastHash;
    this.breaks = breaks;
    this.needsNewline = needsNewline;
  }

  static open(path: string): AuditLog {
    const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
    const lines = text.split('\n');
    if (lines.at(-1) === '') lines.pop();
    const { lastHash, breaks } = verifyChain(lines);

    const log = new AuditLog(
      path,
      lastHash,
      breaks,
      text !== '' && !text.endsWith('\n'),
    );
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
    const line = chainEntry(this.lastHash, fields);
    appendFileSync(this.path, `${this.needsNewline ? '\n' : ''}${line}\n`, {
      flag: 'a',
      mode: 0o600,
    });
    this.needsNewline = false;
    this.lastHash = JSON.parse(line).hash;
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
