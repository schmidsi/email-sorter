import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AuditLog } from '../src/audit.ts';
import {
  clearFolderRequest,
  createMissingFolders,
  createRequestedFolders,
} from '../src/create-folders.ts';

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

describe('createRequestedFolders', () => {
  function setup() {
    const dir = mkdtempSync(join(tmpdir(), 'requests-'));
    const audit = AuditLog.open(join(dir, 'audit.jsonl'));
    const marker = join(dir, 'requests', 'create-folders.test');
    const request = () => {
      mkdirSync(join(dir, 'requests'), { recursive: true });
      writeFileSync(marker, '{"account":"test","at":"2026-12-15T08:00:00Z"}');
    };
    return { requests: join(dir, 'requests'), audit, marker, request };
  }

  test('a requested account gets its folders and the request is done', async () => {
    const { requests, audit, marker, request } = setup();
    request();
    const created = await createRequestedFolders(
      { createFolders: async () => ['Ignore'] },
      'test',
      audit,
      requests,
    );

    expect(created).toEqual(['Ignore']);
    expect(existsSync(marker)).toBe(false);
  });

  test('without a request nothing is created', async () => {
    const { requests, audit } = setup();
    let calls = 0;
    const created = await createRequestedFolders(
      { createFolders: async () => (calls++, []) },
      'test',
      audit,
      requests,
    );

    expect(created).toBeUndefined();
    expect(calls).toBe(0);
  });

  test('a failed creation keeps the request for the next run', async () => {
    const { requests, audit, marker, request } = setup();
    request();
    await expect(
      createRequestedFolders(
        {
          createFolders: async () => {
            throw new Error('NO [CANNOT] mailbox exists');
          },
        },
        'test',
        audit,
        requests,
      ),
    ).rejects.toThrow('CANNOT');
    expect(existsSync(marker)).toBe(true);
  });

  test('another account’s request is left alone', async () => {
    const { requests, audit, marker, request } = setup();
    request();
    await createRequestedFolders(
      { createFolders: async () => [] },
      'other',
      audit,
      requests,
    );
    expect(existsSync(marker)).toBe(true);
  });

  test('clearFolderRequest removes a request, and is fine without one', () => {
    const { requests, marker, request } = setup();
    request();
    clearFolderRequest(requests, 'test');
    expect(existsSync(marker)).toBe(false);
    expect(() => clearFolderRequest(requests, 'test')).not.toThrow();
  });
});
