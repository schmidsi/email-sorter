import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AuditLog } from '../src/audit.ts';
import type { SentMail } from '../src/imap.ts';
import { MoveTracker } from '../src/move-tracker.ts';
import { scanSent, type SentSource } from '../src/replied.ts';

const at = new Date('2026-12-15T08:00:00Z');

function sent(uid: number, date: string, ...recipients: string[]): SentMail {
  return { uid, date: new Date(date), recipients };
}

/** Fake Sent folder, UIDs ascending. */
function folder(mails: SentMail[]): SentSource {
  return {
    fetchSent: async (afterUid, limit) =>
      mails.filter((m) => m.uid > afterUid).slice(0, limit),
  };
}

function setup() {
  const path = join(mkdtempSync(join(tmpdir(), 'replied-')), 'audit.jsonl');
  const deps = {
    tracker: MoveTracker.open(':memory:'),
    audit: AuditLog.open(path),
    now: () => at,
  };
  const lines = () =>
    readFileSync(path, 'utf8')
      .trim()
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l));
  return { deps, lines };
}

describe('scanSent', () => {
  test('records each address once, with the date of the first sent mail', async () => {
    const { deps, lines } = setup();
    const found = await scanSent(
      folder([
        sent(1, '2026-01-02T10:00:00Z', 'Anna@Example.org', 'bob@example.org'),
        sent(2, '2026-03-04T10:00:00Z', 'anna@example.org'),
      ]),
      'test',
      deps,
    );

    expect(found).toEqual(['anna@example.org', 'bob@example.org']);
    expect(lines()).toEqual([
      expect.objectContaining({
        event: 'replied',
        at: at.toISOString(),
        account: 'test',
        to: 'anna@example.org',
        replied_at: '2026-01-02T10:00:00.000Z',
      }),
      expect.objectContaining({ event: 'replied', to: 'bob@example.org' }),
    ]);
    expect(deps.tracker.repliedTo('test')).toEqual(
      new Set(['anna@example.org', 'bob@example.org']),
    );
  });

  test('a later scan reads only new sent mail and records only new addresses', async () => {
    const { deps, lines } = setup();
    const mails = [sent(1, '2026-01-02T10:00:00Z', 'anna@example.org')];
    await scanSent(folder(mails), 'test', deps);
    mails.push(
      sent(5, '2026-02-02T10:00:00Z', 'anna@example.org', 'carl@example.org'),
    );

    expect(await scanSent(folder(mails), 'test', deps)).toEqual([
      'carl@example.org',
    ]);
    expect(lines().map((l) => l.to)).toEqual([
      'anna@example.org',
      'carl@example.org',
    ]);
    expect(deps.tracker.lastUid('test', 'sent')).toBe(5);
  });

  test('reads a big Sent folder in batches', async () => {
    const { deps } = setup();
    const mails = Array.from({ length: 450 }, (_, i) =>
      sent(i + 1, '2026-01-01T00:00:00Z', `p${i}@example.org`),
    );
    expect(await scanSent(folder(mails), 'test', deps)).toHaveLength(450);
  });

  test('a sent mail without a date still counts', async () => {
    const { deps, lines } = setup();
    await scanSent(
      folder([{ uid: 1, date: undefined, recipients: ['anna@example.org'] }]),
      'test',
      deps,
    );
    expect(lines()[0]).not.toHaveProperty('replied_at');
    expect(deps.tracker.repliedTo('test')).toEqual(
      new Set(['anna@example.org']),
    );
  });

  test('accounts are separate', async () => {
    const { deps } = setup();
    await scanSent(
      folder([sent(1, '2026-01-02T10:00:00Z', 'anna@example.org')]),
      'test',
      deps,
    );
    expect(deps.tracker.repliedTo('other')).toEqual(new Set());
  });
});
