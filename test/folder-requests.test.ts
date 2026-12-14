import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  isAccountName,
  listFolderRequests,
  removeFolderRequest,
  writeFolderRequest,
} from '../src/folder-requests.ts';

const at = new Date('2026-12-15T08:00:00Z');
const dir = () => join(mkdtempSync(join(tmpdir(), 'requests-')), 'requests');

describe('folder requests', () => {
  test('writes a marker atomically with private modes', () => {
    const requests = dir();
    expect(writeFolderRequest(requests, 'work', at)).toEqual({
      account: 'work',
      at: at.toISOString(),
    });
    expect(readdirSync(requests)).toEqual(['create-folders.work']);
    expect(statSync(requests).mode & 0o777).toBe(0o700);
    expect(statSync(join(requests, 'create-folders.work')).mode & 0o777).toBe(
      0o600,
    );
  });

  test('lists pending requests and ignores unreadable files', () => {
    const requests = dir();
    expect(listFolderRequests(requests)).toEqual([]);
    writeFolderRequest(requests, 'b', at);
    writeFolderRequest(requests, 'a', at);
    writeFileSync(join(requests, 'create-folders.broken'), '{nope');
    writeFileSync(join(requests, 'create-folders.wrong'), '{"account":"x"}');
    writeFileSync(join(requests, 'unrelated.txt'), 'x');
    expect(listFolderRequests(requests)).toEqual([
      { account: 'a', at: at.toISOString() },
      { account: 'b', at: at.toISOString() },
    ]);
  });

  test('removes a request, and removing a missing one is fine', () => {
    const requests = dir();
    writeFolderRequest(requests, 'a', at);
    removeFolderRequest(requests, 'a');
    removeFolderRequest(requests, 'a');
    expect(listFolderRequests(requests)).toEqual([]);
  });

  test('rejects account names that could build another path', () => {
    const requests = dir();
    mkdirSync(requests);
    for (const name of ['', '.', '..', 'a/b', '../x', 'a b', 'a\\0', 'é'])
      expect(isAccountName(name)).toBe(false);
    for (const name of ['work', 'a.b-c_d', 'A1'])
      expect(isAccountName(name)).toBe(true);
    expect(() => writeFolderRequest(requests, '../x', at)).toThrow(/account/);
    expect(() => removeFolderRequest(requests, '..')).toThrow(/account/);
    expect(existsSync(join(requests, '..', 'create-folders...x'))).toBe(false);
  });
});
