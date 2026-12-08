import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AuditLog, chainEntry, GENESIS_HASH, verifyChain } from '../src/audit.ts';

const decision = { event: 'decision', messageId: '<m1@example.com>', folder: 'newsletter' };

describe('chainEntry', () => {
  test('links an entry to the previous hash and hashes it', () => {
    const line = chainEntry(GENESIS_HASH, decision);
    const entry = JSON.parse(line);
    expect(entry).toMatchObject({ ...decision, prev_hash: GENESIS_HASH });
    expect(entry.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(line).not.toContain('\n');
  });

  test('is deterministic', () => {
    expect(chainEntry(GENESIS_HASH, decision)).toBe(chainEntry(GENESIS_HASH, decision));
  });

  test('rejects reserved keys', () => {
    expect(() => chainEntry(GENESIS_HASH, { hash: 'x' })).toThrow();
    expect(() => chainEntry(GENESIS_HASH, { prev_hash: 'x' })).toThrow();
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
    expect(verifyChain(lines)).toEqual({ ok: true, lastHash: JSON.parse(lines[2]!).hash });
    expect(verifyChain([])).toEqual({ ok: true, lastHash: GENESIS_HASH });
  });

  test('detects a modified entry', () => {
    const tampered = [...lines];
    tampered[1] = tampered[1]!.replace('newsletter', 'inbox');
    expect(verifyChain(tampered)).toMatchObject({ ok: false, line: 2 });
  });

  test('detects a deleted entry', () => {
    expect(verifyChain([lines[0]!, lines[2]!])).toMatchObject({ ok: false, line: 2 });
  });

  test('detects reordered entries', () => {
    expect(verifyChain([lines[1]!, lines[0]!, lines[2]!])).toMatchObject({ ok: false, line: 1 });
  });

  test('detects a rewritten entry with a recomputed hash', () => {
    const forged = chainEntry(JSON.parse(lines[0]!).hash, { ...decision, n: 2, folder: 'inbox' });
    expect(verifyChain([lines[0]!, forged, lines[2]!])).toMatchObject({ ok: false, line: 3 });
  });

  test('reports a line that is not JSON', () => {
    expect(verifyChain([lines[0]!, '{"truncated'])).toMatchObject({ ok: false, line: 2 });
  });
});

describe('AuditLog', () => {
  const tempFile = () => join(mkdtempSync(join(tmpdir(), 'audit-')), 'audit.jsonl');

  test('appends chained lines and continues the chain after reopening', () => {
    const path = tempFile();
    const log = AuditLog.open(path);
    log.append({ ...decision, n: 1 });
    log.append({ ...decision, n: 2 });
    AuditLog.open(path).append({ ...decision, n: 3 });

    const lines = readFileSync(path, 'utf8').trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(verifyChain(lines).ok).toBe(true);
  });

  test('refuses to open a log whose chain is broken', () => {
    const path = tempFile();
    AuditLog.open(path).append(decision);
    writeFileSync(path, readFileSync(path, 'utf8').replace('newsletter', 'inbox'));
    expect(() => AuditLog.open(path)).toThrow(/line 1/);
  });
});
