import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AuditLog } from '../src/audit.ts';
import type { AccountConfig } from '../src/config.ts';
import { sortInbox, type InboxSource } from '../src/sort.ts';
import type { RawMessage } from '../src/imap.ts';
import { MoveTracker } from '../src/move-tracker.ts';
import type { PipelineContext } from '../src/pipeline.ts';
import { parseRules } from '../src/rules.ts';

const account: AccountConfig = {
  name: 'test',
  host: 'imap.example.net',
  port: 993,
  username: 'me@example.net',
  password: 'secret',
  authservId: 'mx.example.net',
  folders: {
    inbox: 'INBOX',
    newsletter: 'Newsletter',
    papertrail: 'Papertrail',
    notifications: 'Notifications',
    ignore: 'Ignore',
    spam: 'Spam',
  },
};

const context: PipelineContext = {
  personalRules: [],
  communityRules: parseRules(
    '- id: news\n  match: { from_domain: news.example.org }\n  action: newsletter\n',
    'community',
  ),
  protectedBrands: [],
};

function raw(
  uid: number,
  from: string,
  authResults?: string,
  date?: string,
): RawMessage {
  const lines = [
    ...(date === undefined ? [] : [`Date: ${date}`]),
    ...(authResults === undefined
      ? []
      : [`Authentication-Results: ${authResults}`]),
    `From: ${from}`,
    `Subject: Message ${uid}`,
    `Message-ID: <m${uid}@example.org>`,
    '',
    'Body',
    '',
  ];
  return { uid, source: Buffer.from(lines.join('\r\n')) };
}

/** Fake inbox. Note it has no move method: a dry run can't move anything. */
function inbox(messages: RawMessage[], fetches: number[] = []): InboxSource {
  return {
    uidNext: async () => Math.max(0, ...messages.map((m) => m.uid)) + 1,
    fetchSince: async (_label, afterUid, limit) => {
      const batch = messages.filter((m) => m.uid > afterUid).slice(0, limit);
      fetches.push(batch.length);
      return batch;
    },
  };
}

const passing =
  'mx.example.net; dkim=pass header.d=news.example.org; dmarc=pass header.from=news.example.org';

const messages = [
  raw(1, 'a@example.org'),
  raw(2, 'b@example.org'),
  raw(3, 'Example News <hello@news.example.org>', passing),
  // Unauthenticated: the rule requires auth.
  raw(4, 'Example News <hello@news.example.org>'),
];

function audit(): { log: AuditLog; lines: () => Record<string, unknown>[] } {
  const path = join(mkdtempSync(join(tmpdir(), 'dry-run-')), 'audit.jsonl');
  const log = AuditLog.open(path);
  return {
    log,
    lines: () =>
      readFileSync(path, 'utf8')
        .trim()
        .split('\n')
        .map((l) => JSON.parse(l)),
  };
}

describe('sortInbox', () => {
  test('classifies only the newest messages, oldest first', async () => {
    const results = await sortInbox(
      inbox(messages),
      account,
      context,
      audit().log,
      2,
    );
    expect(results.map((r) => [r.uid, r.decision.folder])).toEqual([
      [3, 'newsletter'],
      [4, 'inbox'],
    ]);
    expect(results[0]).toMatchObject({
      messageId: '<m3@example.org>',
      from: 'hello@news.example.org',
      subject: 'Message 3',
    });
  });

  test('writes one dry-run decision per message to the audit log', async () => {
    const { log, lines } = audit();
    await sortInbox(inbox(messages), account, context, log, 1);
    expect(lines()).toEqual([
      expect.objectContaining({
        event: 'decision',
        dry_run: true,
        account: 'test',
        uid: 4,
        message_id: '<m4@example.org>',
        from: 'hello@news.example.org',
        folder: 'inbox',
        reason: { kind: 'default' },
      }),
    ]);
  });

  test('with a mailbox and a tracker it moves what does not belong in the inbox', async () => {
    const { log, lines } = audit();
    const moves: unknown[] = [];
    const tracker = MoveTracker.open(':memory:');
    const mailbox = {
      move: async (uids: number[], from: string, to: string) => {
        moves.push([uids, from, to]);
        return uids;
      },
    };
    await sortInbox(inbox(messages), account, context, log, 2, {
      mailbox,
      tracker,
    });

    expect(moves).toEqual([[[3], 'inbox', 'newsletter']]);
    expect(lines().map((l) => [l.event, l.uid, l.dry_run])).toEqual([
      ['decision', 3, false],
      ['decision', 4, false],
      ['moved', 3, undefined],
    ]);
    expect(tracker.get('test', '<m3@example.org>')?.folder).toBe('newsletter');
    expect(tracker.get('test', '<m4@example.org>')?.folder).toBe('inbox');
  });

  test('with onlyNew it leaves mail alone that is known to be in the inbox', async () => {
    const { log, lines } = audit();
    const moves: unknown[] = [];
    const tracker = MoveTracker.open(':memory:');
    // The user moved 3 back to the inbox; 5 is new.
    tracker.record('test', '<m3@example.org>', 'inbox', 'user', new Date());
    const mailbox = {
      move: async (uids: number[]) => {
        moves.push(uids);
        return uids;
      },
    };
    const all = [
      ...messages,
      raw(5, 'Example News <hello@news.example.org>', passing),
    ];
    const live = { mailbox, tracker, onlyNew: true };
    await sortInbox(inbox(all), account, context, log, 3, live);
    expect(moves).toEqual([[5]]);
    expect(lines().map((l) => [l.event, l.uid])).toEqual([
      ['decision', 4],
      ['decision', 5],
      ['moved', 5],
    ]);

    // 4 stayed in the inbox: it is not decided and logged again.
    await sortInbox(inbox(all.slice(0, 4)), account, context, log, 3, live);
    expect(lines()).toHaveLength(3);
  });

  test('Infinity sorts the whole inbox, reading it in batches', async () => {
    const many = Array.from({ length: 120 }, (_, i) => raw(i + 1, 'a@b.org'));
    const fetches: number[] = [];
    const results = await sortInbox(
      inbox(many, fetches),
      account,
      context,
      audit().log,
      Infinity,
    );

    expect(results.map((r) => r.uid)).toEqual(many.map((m) => m.uid));
    expect(fetches).toEqual([50, 50, 20, 0]);
  });

  test('a failed move is reported and the run goes on', async () => {
    const { log, lines } = audit();
    const again = [
      ...messages,
      raw(5, 'Example News <hello@news.example.org>', passing),
    ];
    const tracker = MoveTracker.open(':memory:');
    const mailbox = {
      // The server moves 5 but not 3.
      move: async (uids: number[]) => uids.filter((uid) => uid !== 3),
    };
    const results = await sortInbox(inbox(again), account, context, log, 3, {
      mailbox,
      tracker,
    });

    expect(results.map((r) => [r.uid, r.error])).toEqual([
      [3, 'UID 3 not found in inbox'],
      [4, undefined],
      [5, undefined],
    ]);
    expect(lines().map((l) => [l.event, l.uid])).toEqual([
      ['decision', 3],
      ['decision', 4],
      ['decision', 5],
      ['move-failed', 3],
      ['moved', 5],
    ]);
  });

  test('handles an empty inbox', async () => {
    expect(
      await sortInbox(inbox([]), account, context, audit().log, 10),
    ).toEqual([]);
  });

  test('audits the mail date as ISO, and leaves it out when unusable', async () => {
    const { log, lines } = audit();
    const dated = [
      raw(1, 'a@example.org', undefined, 'Tue, 01 Dec 2026 09:30:00 +0100'),
      raw(2, 'b@example.org', undefined, 'not a date'),
      raw(3, 'c@example.org'),
    ];
    await sortInbox(inbox(dated), account, context, log, 3);
    const entries = lines();
    expect(entries[0]).toMatchObject({ date: '2026-12-01T08:30:00.000Z' });
    expect(entries[1]).not.toHaveProperty('date');
    expect(entries[2]).not.toHaveProperty('date');
  });
});
