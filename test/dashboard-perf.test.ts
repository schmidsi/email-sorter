import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { chainEntry, GENESIS_HASH } from '../src/audit.ts';
import { createDashboard } from '../src/dashboard.ts';

const io = vi.hoisted(() => ({ bytes: 0, wholeReads: [] as string[] }));
vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return {
    ...fs,
    readSync: ((...args: Parameters<typeof fs.readSync>) => {
      const read = (fs.readSync as (...a: unknown[]) => number)(...args);
      io.bytes += read;
      return read;
    }) as typeof fs.readSync,
    readFileSync: ((path: string, ...rest: never[]) => {
      io.wholeReads.push(path);
      return (fs.readFileSync as (...a: unknown[]) => unknown)(path, ...rest);
    }) as typeof fs.readFileSync,
  };
});

const LINES = 25_000;

function generate(path: string): void {
  const out: string[] = [];
  let prev = GENESIS_HASH;
  const push = (entry: Record<string, unknown>) => {
    const line = chainEntry(prev, entry);
    prev = JSON.parse(line).hash;
    out.push(line);
  };
  for (let i = 0; out.length < LINES; i++) {
    const folder = ['newsletter', 'inbox', 'spam'][i % 3]!;
    push({
      event: 'decision',
      at: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
      dry_run: false,
      account: i % 5 === 0 ? 'b' : 'a',
      uid: i,
      message_id: `<m${i}@example.com>`,
      from: `sender${i % 700}@example.com`,
      subject: `Subject number ${i}`,
      folder,
      reason: {
        kind: 'rule',
        ruleId: `r${i % 40}`,
        source: 'community/x.yaml',
      },
    });
    if (folder !== 'inbox')
      push({
        event: 'moved',
        at: new Date(Date.UTC(2026, 0, 1) + i * 1000 + 500).toISOString(),
        account: i % 5 === 0 ? 'b' : 'a',
        uid: i,
        message_id: `<m${i}@example.com>`,
        folder,
      });
  }
  writeFileSync(path, `${out.join('\n')}\n`);
}

test('a 25,000-line log is read once; later requests read nothing and are fast', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dashboard-perf-'));
  const auditPath = join(root, 'audit.jsonl');
  generate(auditPath);
  mkdirSync(join(root, 'p'));
  mkdirSync(join(root, 'c'));
  const app = createDashboard({
    personalDir: join(root, 'p'),
    communityDir: join(root, 'c'),
    auditPath,
    requestsDir: join(root, 'requests'),
  });
  const get = async (path: string) => (await app.request(path)).json();

  const cold = performance.now();
  const summary = (await get('/api/summary')) as { tally: { total: number } };
  expect(performance.now() - cold).toBeLessThan(1000);
  expect(summary.tally.total).toBeGreaterThan(8000);

  io.bytes = 0;
  io.wholeReads.length = 0;
  const paths = [
    '/api/messages?limit=50',
    '/api/messages?q=number%2012&limit=50',
    '/api/senders?limit=50',
    '/api/summary',
    '/api/runs',
    '/api/log?limit=50',
  ];
  const times: Record<string, number> = {};
  for (const path of paths) {
    const start = performance.now();
    await get(path);
    times[path] = performance.now() - start;
  }
  expect(io.bytes).toBe(0);
  expect(io.wholeReads).not.toContain(auditPath);
  console.log('warm request ms', times);
  for (const ms of Object.values(times)) expect(ms).toBeLessThan(100);
}, 20_000);
