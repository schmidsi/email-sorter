import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AuditLog, verifyChain } from '../src/audit.ts';
import { recordRun } from '../src/run.ts';

const at = new Date('2026-12-14T10:00:00Z');

function setup() {
  const path = join(mkdtempSync(join(tmpdir(), 'run-')), 'audit.jsonl');
  const audit = AuditLog.open(path);
  const lines = () =>
    readFileSync(path, 'utf8')
      .trimEnd()
      .split('\n')
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  return { audit, path, lines };
}

describe('AuditLog.withFields', () => {
  test('adds the fields to every entry and keeps one chain', () => {
    const { audit, path, lines } = setup();
    const scoped = audit.withFields({ run: 'r1' });
    audit.append({ event: 'a' });
    scoped.append({ event: 'b' });
    audit.append({ event: 'c' });
    expect(lines().map((l) => l.run)).toEqual([undefined, 'r1', undefined]);
    const text = readFileSync(path, 'utf8').trimEnd().split('\n');
    expect(verifyChain(text).breaks).toEqual([]);
  });
});

describe('recordRun', () => {
  const result = (folder: string, error?: string) => ({
    decision: { folder },
    ...(error !== undefined && { error }),
  });

  test('brackets the work with run-started and run-finished', async () => {
    const { audit, lines } = setup();
    const results = await recordRun(
      audit,
      { account: 'a', live: true, last: 20, now: () => at },
      async (runAudit) => {
        runAudit.append({ event: 'decision', uid: 1 });
        return [
          result('newsletter'),
          result('newsletter'),
          result('inbox'),
          result('spam', 'boom'),
        ];
      },
    );
    expect(results).toHaveLength(4);
    const [started, decision, finished] = lines();
    const run = started!.run;
    expect(run).toMatch(/^[0-9a-f]{12}$/);
    expect(started).toMatchObject({
      event: 'run-started',
      at: at.toISOString(),
      account: 'a',
      live: true,
      last: 20,
    });
    expect(started).not.toHaveProperty('all');
    expect(decision).toMatchObject({ event: 'decision', run });
    expect(finished).toMatchObject({
      event: 'run-finished',
      run,
      account: 'a',
      live: true,
      counts: { newsletter: 2, inbox: 1, spam: 1 },
      failures: 1,
    });
    expect(finished).not.toHaveProperty('error');
  });

  test('records all instead of last for a whole-inbox run', async () => {
    const { audit, lines } = setup();
    await recordRun(
      audit,
      { account: 'a', live: false, all: true },
      async () => [],
    );
    expect(lines()[0]).toMatchObject({ live: false, all: true });
    expect(lines()[0]).not.toHaveProperty('last');
  });

  test('run-finished is written when the work throws, and the error rethrown', async () => {
    const { audit, lines } = setup();
    await expect(
      recordRun(audit, { account: 'a', live: true, last: 5 }, async () => {
        throw new Error('connection lost');
      }),
    ).rejects.toThrow('connection lost');
    expect(lines().map((l) => l.event)).toEqual([
      'run-started',
      'run-finished',
    ]);
    expect(lines()[1]).toMatchObject({
      counts: {},
      failures: 0,
      error: 'connection lost',
    });
  });

  test('two runs get different ids', async () => {
    const { audit, lines } = setup();
    const info = { account: 'a', live: false, last: 1 };
    await recordRun(audit, info, async () => []);
    await recordRun(audit, info, async () => []);
    const ids = lines().map((l) => l.run);
    expect(new Set(ids).size).toBe(2);
  });
});
