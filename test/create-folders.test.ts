import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { AuditLog } from '../src/audit.ts';
import { createMissingFolders } from '../src/create-folders.ts';

test('createMissingFolders creates the missing folders and audits each one', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'audit-')), 'audit.jsonl');
  const created = await createMissingFolders(
    { createFolders: async () => ['Ignore', 'Papertrail'] },
    'test',
    AuditLog.open(path),
  );

  expect(created).toEqual(['Ignore', 'Papertrail']);
  const entries = readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line));
  expect(
    entries.map(({ event, account, folder }) => ({ event, account, folder })),
  ).toEqual([
    { event: 'create-folder', account: 'test', folder: 'Ignore' },
    { event: 'create-folder', account: 'test', folder: 'Papertrail' },
  ]);
  expect(AuditLog.open(path).breaks).toEqual([]);
});

test('createMissingFolders audits nothing when every folder exists', async () => {
  const path = join(mkdtempSync(join(tmpdir(), 'audit-')), 'audit.jsonl');
  expect(
    await createMissingFolders(
      { createFolders: async () => [] },
      'test',
      AuditLog.open(path),
    ),
  ).toEqual([]);
  expect(AuditLog.open(path).breaks).toEqual([]);
});
