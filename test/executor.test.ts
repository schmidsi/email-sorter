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

function sorted(decision: Decision, uid = 7): Sorted {
  return {
    uid,
    messageKey: `<m${uid}@example.org>`,
    messageId: `<m${uid}@example.org>`,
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

type Move = (uids: number[], from: string, to: string) => Promise<number[]>;

/** By default the server moves every UID it is asked to. */
function setup(move: Move = async (uids) => uids) {
  const path = join(mkdtempSync(join(tmpdir(), 'executor-')), 'audit.jsonl');
  const audit = AuditLog.open(path);
  const tracker = MoveTracker.open(':memory:');
  const lines = (): Record<string, unknown>[] =>
    readFileSync(path, 'utf8')
      .split('\n')
      .filter((l) => l !== '')
      .map((l) => JSON.parse(l));
  const moves: [number[], string, string][] = [];
  const mailbox = {
    move: async (uids: number[], from: string, to: string) => {
      moves.push([uids, from, to]);
      return move(uids, from, to);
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

const toSpam: Decision = {
  folder: 'spam',
  reason: { kind: 'forged-brand', brand: 'paypal.com' },
};

describe('execute', () => {
  test('moves the message out of the inbox and audits the decision and the move', async () => {
    const { base, tracker, mailbox, moves, lines } = setup();
    const errors = await execute({ ...base, live: { mailbox, tracker } }, [
      sorted(toNewsletter),
    ]);

    expect(errors).toEqual(new Map());
    expect(moves).toEqual([[[7], 'inbox', 'newsletter']]);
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

  test('a batch is moved with one command per target folder', async () => {
    const { base, tracker, mailbox, moves, lines } = setup();
    await execute({ ...base, live: { mailbox, tracker } }, [
      sorted(toNewsletter, 1),
      sorted(toSpam, 2),
      sorted(toInbox, 3),
      sorted(toNewsletter, 4),
    ]);

    expect(moves).toEqual([
      [[1, 4], 'inbox', 'newsletter'],
      [[2], 'inbox', 'spam'],
    ]);
    expect(lines().map((l) => [l.event, l.uid])).toEqual([
      ['decision', 1],
      ['decision', 2],
      ['decision', 3],
      ['decision', 4],
      ['moved', 1],
      ['moved', 4],
      ['moved', 2],
    ]);
  });

  test('audits the decisions and records the placements before it moves', async () => {
    const seen: unknown[] = [];
    const s = setup(async (uids) => {
      seen.push(
        s.lines().map((l) => l.event),
        s.tracker.get('test', '<m7@example.org>'),
      );
      return uids;
    });
    await execute(
      { ...s.base, live: { mailbox: s.mailbox, tracker: s.tracker } },
      [sorted(toNewsletter)],
    );

    expect(seen).toEqual([
      ['decision'],
      { folder: 'newsletter', placedBy: 'system', placedAt: at },
    ]);
  });

  test('a message that stays in the inbox is audited and tracked, not moved', async () => {
    const { base, tracker, mailbox, moves, lines } = setup();
    await execute({ ...base, live: { mailbox, tracker } }, [sorted(toInbox)]);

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
    await execute(base, [sorted(toNewsletter)]);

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

  test('a UID the server did not move is audited and tracked back to the inbox', async () => {
    const { base, tracker, mailbox, lines } = setup(async (uids) =>
      uids.filter((uid) => uid !== 7),
    );
    const errors = await execute({ ...base, live: { mailbox, tracker } }, [
      sorted(toNewsletter, 7),
      sorted(toNewsletter, 8),
    ]);

    expect(errors).toEqual(new Map([[7, 'UID 7 not found in inbox']]));
    expect(lines().map((l) => [l.event, l.uid])).toEqual([
      ['decision', 7],
      ['decision', 8],
      ['move-failed', 7],
      ['moved', 8],
    ]);
    expect(lines()[2]).toMatchObject({
      folder: 'newsletter',
      error: 'UID 7 not found in inbox',
    });
    expect(tracker.get('test', '<m7@example.org>')).toEqual({
      folder: 'inbox',
      placedBy: 'system',
      placedAt: at,
    });
    expect(tracker.get('test', '<m8@example.org>')?.folder).toBe('newsletter');
  });

  test('a failed move command fails its folder only', async () => {
    const { base, tracker, mailbox, lines } = setup(async (uids, _from, to) => {
      if (to === 'spam') throw new Error('Connection not available');
      return uids;
    });
    const errors = await execute({ ...base, live: { mailbox, tracker } }, [
      sorted(toSpam, 1),
      sorted(toNewsletter, 2),
    ]);

    expect(errors).toEqual(new Map([[1, 'Connection not available']]));
    expect(lines().map((l) => [l.event, l.uid])).toEqual([
      ['decision', 1],
      ['decision', 2],
      ['move-failed', 1],
      ['moved', 2],
    ]);
    expect(tracker.get('test', '<m1@example.org>')?.folder).toBe('inbox');
  });

  test('audits the mail date when the message has one', async () => {
    const { base, lines } = setup();
    await execute(base, [
      { ...sorted(toInbox, 1), date: '2026-12-01T08:30:00.000Z' },
      sorted(toInbox, 2),
    ]);
    const [first, second] = lines();
    expect(first).toMatchObject({ date: '2026-12-01T08:30:00.000Z' });
    expect(second).not.toHaveProperty('date');
  });
});
