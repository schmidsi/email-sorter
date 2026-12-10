import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  AuditLog,
  chainEntry,
  GENESIS_HASH,
  verifyChain,
} from '../src/audit.ts';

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
});
