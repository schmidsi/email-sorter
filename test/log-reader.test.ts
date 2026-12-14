import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AuditLog } from '../src/audit.ts';
import { LogReader } from '../src/log-reader.ts';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'log-reader-'));
  const path = join(dir, 'audit.jsonl');
  const audit = AuditLog.open(path);
  const reader = new LogReader(path);
  const decision = (uid: number) =>
    audit.append({
      event: 'decision',
      at: '2026-12-01T10:00:00.000Z',
      dry_run: true,
      account: 'a',
      uid,
      from: `s${uid}@example.com`,
      folder: 'inbox',
    });
  const uids = () =>
    reader
      .refresh()
      .messages({ limit: 100 })
      .messages.map((m) => m.uid);
  return { dir, path, audit, reader, decision, uids };
}

describe('LogReader', () => {
  test('a missing file is an empty index', () => {
    const { reader } = setup();
    expect(reader.refresh().messages({ limit: 9 }).messages).toEqual([]);
  });

  test('reads what grew since the last refresh', () => {
    const { decision, uids, reader } = setup();
    decision(1);
    decision(2);
    expect(uids()).toEqual([2, 1]);
    const index = reader.refresh();
    decision(3);
    expect(reader.refresh()).toBe(index);
    expect(uids()).toEqual([3, 2, 1]);
  });

  test('reads only the new bytes', () => {
    const { decision, reader, path } = setup();
    decision(1);
    reader.refresh();
    const before = reader.bytesRead;
    expect(before).toBeGreaterThan(0);
    reader.refresh();
    expect(reader.bytesRead).toBe(before);
    decision(2);
    reader.refresh();
    const line = Buffer.byteLength(
      lastLine(path),
    );
    expect(reader.bytesRead - before).toBe(line + 1);
  });

  test('keeps a partial last line until its newline arrives', () => {
    const { path, audit, reader, decision, uids } = setup();
    decision(1);
    reader.refresh();
    const whole = lastLine(path);
    decision(2);
    const second = lastLine(path);
    truncateSync(path, Buffer.byteLength(whole) + 1);
    appendFileSync(path, second.slice(0, 40));
    expect(uids()).toEqual([1]);
    appendFileSync(path, second.slice(40));
    expect(uids()).toEqual([1]);
    appendFileSync(path, '\n');
    expect(uids()).toEqual([2, 1]);
    audit.append({ event: 'x' });
    expect(reader.refresh().breaks).toEqual([]);
  });

  test('starts over when the file shrank', () => {
    const { path, reader, decision, uids } = setup();
    decision(1);
    decision(2);
    expect(uids()).toEqual([2, 1]);
    truncateSync(path, 0);
    expect(uids()).toEqual([]);
    decision(3);
    expect(uids()).toEqual([3]);
  });

  test('starts over when the file was replaced', () => {
    const { dir, path, reader, uids } = setup();
    const other = AuditLog.open(join(dir, 'other.jsonl'));
    for (const uid of [7, 8, 9])
      other.append({
        event: 'decision',
        at: '2026-12-01T10:00:00.000Z',
        dry_run: true,
        account: 'a',
        uid,
        from: 'z@example.com',
        folder: 'inbox',
      });
    writeFileSync(path, '');
    expect(uids()).toEqual([]);
    renameSync(join(dir, 'other.jsonl'), path);
    expect(uids()).toEqual([9, 8, 7]);
    expect(reader.refresh().breaks).toEqual([]);
  });

  test('is gone when the file is deleted', () => {
    const { path, decision, uids } = setup();
    decision(1);
    expect(uids()).toEqual([1]);
    renameSync(path, `${path}.old`);
    expect(uids()).toEqual([]);
  });
});

function lastLine(path: string): string {
  return readFileSync(path, 'utf8').trimEnd().split('\n').at(-1)!;
}
