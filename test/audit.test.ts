import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import {
  AuditLog,
  chainEntry,
  GENESIS_HASH,
  verifyChain,
} from '../src/audit.ts';

const fsSpy = vi.hoisted(() => ({ reads: [] as string[] }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    readFileSync: ((path: string, ...rest: never[]) => {
      fsSpy.reads.push(String(path));
      return (fs.readFileSync as (...a: unknown[]) => unknown)(path, ...rest);
    }) as typeof fs.readFileSync,
  };
});

const decision = {
  event: 'decision',
  messageId: '<m1@example.com>',
  folder: 'newsletter',
};

describe('chainEntry', () => {
  test('links an entry to the previous hash and hashes it', () => {
    const line = chainEntry(GENESIS_HASH, decision);
    const entry = JSON.parse(line);
    expect(entry).toMatchObject({ ...decision, prev_hash: GENESIS_HASH });
    expect(entry.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(line).not.toContain('\n');
  });

  test('is deterministic', () => {
    expect(chainEntry(GENESIS_HASH, decision)).toBe(
      chainEntry(GENESIS_HASH, decision),
    );
  });

  test('rejects reserved keys', () => {
    expect(() => chainEntry(GENESIS_HASH, { hash: 'x' })).toThrow(
      /must not use/,
    );
    expect(() => chainEntry(GENESIS_HASH, { prev_hash: 'x' })).toThrow(
      /must not use/,
    );
  });
});

describe('verifyChain', () => {
  const lines = (() => {
    const result: string[] = [];
    let prev = GENESIS_HASH;
    for (const n of [1, 2, 3]) {
      const line = chainEntry(prev, { ...decision, n });
      result.push(line);
      prev = JSON.parse(line).hash;
    }
    return result;
  })();

  test('accepts an intact chain and an empty log', () => {
    expect(verifyChain(lines)).toEqual({
      lastHash: JSON.parse(lines[2]!).hash,
      breaks: [],
    });
    expect(verifyChain([])).toEqual({ lastHash: GENESIS_HASH, breaks: [] });
  });

  const brokenLines = (input: string[]) =>
    verifyChain(input).breaks.map((b) => b.line);

  test('detects a modified entry', () => {
    const tampered = [...lines];
    tampered[1] = tampered[1]!.replace('newsletter', 'inbox');
    expect(brokenLines(tampered)).toEqual([2, 3]);
  });

  test('detects a deleted entry', () => {
    expect(brokenLines([lines[0]!, lines[2]!])).toEqual([2]);
  });

  test('detects reordered entries', () => {
    expect(brokenLines([lines[1]!, lines[0]!, lines[2]!])).toEqual([1, 2, 3]);
  });

  test('detects a rewritten entry with a recomputed hash', () => {
    const forged = chainEntry(JSON.parse(lines[0]!).hash, {
      ...decision,
      n: 2,
      folder: 'inbox',
    });
    expect(brokenLines([lines[0]!, forged, lines[2]!])).toEqual([3]);
  });

  test('skips a line that is not JSON and resyncs on the next one', () => {
    expect(verifyChain([lines[0]!, 'garbage', lines[1]!, lines[2]!])).toEqual({
      lastHash: JSON.parse(lines[2]!).hash,
      breaks: [{ line: 2, error: 'not valid JSON' }],
    });
  });
});

describe('AuditLog', () => {
  const tempFile = () =>
    join(mkdtempSync(join(tmpdir(), 'audit-')), 'audit.jsonl');
  const readLines = (path: string) =>
    readFileSync(path, 'utf8').trimEnd().split('\n');

  test('appends chained lines and continues the chain after reopening', () => {
    const path = tempFile();
    const log = AuditLog.open(path);
    log.append({ ...decision, n: 1 });
    log.append({ ...decision, n: 2 });
    AuditLog.open(path).append({ ...decision, n: 3 });

    expect(readLines(path)).toHaveLength(3);
    expect(verifyChain(readLines(path)).breaks).toEqual([]);
  });

  test('records a break in the chain and keeps working', () => {
    const path = tempFile();
    AuditLog.open(path).append(decision);
    writeFileSync(
      path,
      readFileSync(path, 'utf8').replace('newsletter', 'inbox'),
    );

    const log = AuditLog.open(path);
    expect(log.breaks).toEqual([
      { line: 1, error: 'hash does not match the entry' },
    ]);
    expect(JSON.parse(readLines(path)[1]!)).toMatchObject({
      event: 'chain-break',
      broken_line: 1,
      error: 'hash does not match the entry',
    });

    log.append({ ...decision, n: 2 });
    expect(verifyChain(readLines(path)).breaks.map((b) => b.line)).toEqual([1]);
  });

  test('records each break only once', () => {
    const path = tempFile();
    writeFileSync(path, 'garbage\n');
    AuditLog.open(path);
    AuditLog.open(path);
    expect(
      readLines(path).filter((line) => line.includes('chain-break')),
    ).toHaveLength(1);
  });

  test('a half-written last line (crash) does not swallow the next entry', () => {
    const path = tempFile();
    AuditLog.open(path).append({ ...decision, n: 1 });
    writeFileSync(path, `${readFileSync(path, 'utf8')}{"event":"decis`);

    AuditLog.open(path).append({ ...decision, n: 2 });
    const lines = readLines(path);
    expect(lines).toHaveLength(4);
    expect(verifyChain(lines).breaks.map((b) => b.line)).toEqual([2]);
  });

  test('two instances on one file interleave without forking the chain', () => {
    const path = tempFile();
    const a = AuditLog.open(path);
    const b = AuditLog.open(path);
    for (let n = 0; n < 10; n++) {
      a.append({ ...decision, who: 'a', n });
      b.append({ ...decision, who: 'b', n });
    }
    expect(readLines(path)).toHaveLength(20);
    expect(verifyChain(readLines(path)).breaks).toEqual([]);
  });

  test('two processes appending at once do not fork the chain', async () => {
    const path = tempFile();
    const audit = new URL('../src/audit.ts', import.meta.url).href;
    const script = `import { AuditLog } from ${JSON.stringify(audit)};
      const log = AuditLog.open(process.argv[1]);
      for (let n = 0; n < 40; n++) log.append({ event: 'x', n });`;
    const run = () =>
      new Promise<number | null>((resolve) =>
        spawn(process.execPath, ['--input-type=module', '-e', script, path], {
          stdio: 'inherit',
        }).on('exit', resolve),
      );
    expect(await Promise.all([run(), run(), run()])).toEqual([0, 0, 0]);
    expect(readLines(path)).toHaveLength(120);
    expect(verifyChain(readLines(path)).breaks).toEqual([]);
  });

  test('removes its lock file after appending', () => {
    const path = tempFile();
    AuditLog.open(path).append(decision);
    expect(existsSync(`${path}.lock`)).toBe(false);
  });

  test('breaks a stale lock', () => {
    const path = tempFile();
    writeFileSync(`${path}.lock`, '');
    const old = new Date(Date.now() - 60_000);
    utimesSync(`${path}.lock`, old, old);
    const log = AuditLog.open(path, { staleMs: 1000 });
    log.append(decision);
    expect(readLines(path)).toHaveLength(1);
    expect(existsSync(`${path}.lock`)).toBe(false);
  });

  test('gives up when a fresh lock is never released', () => {
    const path = tempFile();
    writeFileSync(`${path}.lock`, '');
    const log = AuditLog.open(path, { staleMs: 60_000, timeoutMs: 50 });
    expect(() => log.append(decision)).toThrow(/lock/);
    expect(existsSync(path)).toBe(false);
  });

  test('an append does not read the whole log', () => {
    const path = tempFile();
    const log = AuditLog.open(path);
    log.append({ ...decision, n: 1 });
    fsSpy.reads.length = 0;
    log.append({ ...decision, n: 2 });
    expect(fsSpy.reads).not.toContain(path);
    expect(verifyChain(readLines(path)).breaks).toEqual([]);
  });

  test('appends after an unparseable last line and keeps the chain', () => {
    const path = tempFile();
    const log = AuditLog.open(path);
    log.append({ ...decision, n: 1 });
    writeFileSync(path, `${readFileSync(path, 'utf8')}garbage\n`);
    log.append({ ...decision, n: 2 });
    const lines = readLines(path);
    expect(lines).toHaveLength(3);
    expect(verifyChain(lines).breaks.map((b) => b.line)).toEqual([2]);
  });

  test('a last line longer than the tail window still chains', () => {
    const path = tempFile();
    const log = AuditLog.open(path);
    log.append({ ...decision, n: 1 });
    log.append({ ...decision, n: 2, subject: 'x'.repeat(200_000) });
    log.append({ ...decision, n: 3 });
    expect(verifyChain(readLines(path)).breaks).toEqual([]);
  });
});
