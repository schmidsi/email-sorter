import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AuditLog } from '../src/audit.ts';
import type { Decision } from '../src/domain.ts';
import { execute, type Sorted } from '../src/executor.ts';
import { MoveTracker } from '../src/move-tracker.ts';

const at = new Date('2026-12-10T08:00:00Z');
const toNewsletter: Decision = {
  folder: 'newsletter',
  reason: { kind: 'rule', ruleId: 'news', source: 'community' },
};
const toInbox: Decision = { folder: 'inbox', reason: { kind: 'default' } };

function sorted(decision: Decision): Sorted {
  return {
    uid: 7,
    messageKey: '<m7@example.org>',
    messageId: '<m7@example.org>',
    from: 'news@example.org',
    subject: 'Weekly news',
    auth: {
      dkim: 'pass',
      spf: 'pass',
      dmarc: 'pass',
      alignedDomain: 'example.org',
    },
    decision,
  };
}

function setup(
  move: (
    uid: number,
    from: string,
    to: string,
  ) => Promise<void> = async () => {},
) {
  const path = join(mkdtempSync(join(tmpdir(), 'executor-')), 'audit.jsonl');
  const audit = AuditLog.open(path);
  const tracker = MoveTracker.open(':memory:');
  const lines = (): Record<string, unknown>[] =>
    readFileSync(path, 'utf8')
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l));
  const moves: [number, string, string][] = [];
  const mailbox = {
    move: async (uid: number, from: string, to: string) => {
      moves.push([uid, from, to]);
      await move(uid, from, to);
    },
  };
  return {
    audit,
    tracker,
    lines,
    moves,
    mailbox,
    base: { account: 'test', audit, now: () => at },
  };
}

describe('execute', () => {
  test('moves the message out of the inbox and audits the decision and the move', async () => {
    const { base, tracker, mailbox, moves, lines } = setup();
    await execute(
      { ...base, live: { mailbox, tracker } },
      sorted(toNewsletter),
    );

    expect(moves).toEqual([[7, 'inbox', 'newsletter']]);
    expect(lines()).toEqual([
      expect.objectContaining({
        event: 'decision',
        at: at.toISOString(),
        dry_run: false,
        account: 'test',
        uid: 7,
        message_id: '<m7@example.org>',
        from: 'news@example.org',
        subject: 'Weekly news',
        auth: {
          dkim: 'pass',
          spf: 'pass',
          dmarc: 'pass',
          aligned_domain: 'example.org',
        },
        folder: 'newsletter',
        reason: toNewsletter.reason,
      }),
      expect.objectContaining({
        event: 'moved',
        account: 'test',
        uid: 7,
        message_id: '<m7@example.org>',
        folder: 'newsletter',
      }),
    ]);
  });

  test('audits the decision and records the placement before it moves', async () => {
    const seen: unknown[] = [];
    const s = setup(async () => {
      seen.push(
        s.lines().map((l) => l.event),
        s.tracker.get('test', '<m7@example.org>'),
      );
    });
    await execute(
      { ...s.base, live: { mailbox: s.mailbox, tracker: s.tracker } },
      sorted(toNewsletter),
    );

    expect(seen).toEqual([
      ['decision'],
      { folder: 'newsletter', placedBy: 'system', placedAt: at },
    ]);
  });

  test('a message that stays in the inbox is audited and tracked, not moved', async () => {
    const { base, tracker, mailbox, moves, lines } = setup();
    await execute({ ...base, live: { mailbox, tracker } }, sorted(toInbox));

    expect(moves).toEqual([]);
    expect(lines().map((l) => l.event)).toEqual(['decision']);
    expect(tracker.get('test', '<m7@example.org>')).toEqual({
      folder: 'inbox',
      placedBy: 'system',
      placedAt: at,
    });
  });

  test('a dry run only audits the decision', async () => {
    const { base, tracker, moves, lines } = setup();
    await execute(base, sorted(toNewsletter));

    expect(moves).toEqual([]);
    expect(lines()).toEqual([
      expect.objectContaining({
        event: 'decision',
        dry_run: true,
        folder: 'newsletter',
      }),
    ]);
    expect(tracker.get('test', '<m7@example.org>')).toBeUndefined();
  });

  test('a failed move is audited, tracked back to the inbox and rethrown', async () => {
    const { base, tracker, mailbox, lines } = setup(async () => {
      throw new Error('UID 7 not found in inbox');
    });
    await expect(
      execute({ ...base, live: { mailbox, tracker } }, sorted(toNewsletter)),
    ).rejects.toThrow('UID 7 not found');

    expect(lines().map((l) => l.event)).toEqual(['decision', 'move-failed']);
    expect(lines()[1]).toMatchObject({
      uid: 7,
      folder: 'newsletter',
      error: 'UID 7 not found in inbox',
    });
    expect(tracker.get('test', '<m7@example.org>')).toEqual({
      folder: 'inbox',
      placedBy: 'system',
      placedAt: at,
    });
  });
});
