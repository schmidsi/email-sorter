import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AuditLog } from '../src/audit.ts';
import type { AccountConfig } from '../src/config.ts';
import type { FolderLabel, RawMessage } from '../src/imap.ts';
import {
  learnFromMoves,
  startTracking,
  type FolderSource,
} from '../src/learn.ts';
import { MoveTracker } from '../src/move-tracker.ts';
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
    archive: 'Archive',
  },
};

const at = new Date('2026-12-14T08:00:00Z');

function raw(uid: number, id: string, from: string, dmarc = 'none') {
  const lines = [
    `Authentication-Results: mx.example.net; dmarc=${dmarc}`,
    `From: ${from}`,
    `Subject: ${id}`,
    `Message-ID: <${id}@example.org>`,
    '',
    'Body',
    '',
  ];
  return { uid, source: Buffer.from(lines.join('\r\n')) };
}

/** Fake mailbox: each folder holds its messages, UIDs ascending. */
function mailbox(
  folders: Partial<Record<FolderLabel, RawMessage[]>>,
): FolderSource {
  return {
    fetchSince: async (label, afterUid, limit) =>
      (folders[label] ?? []).filter((m) => m.uid > afterUid).slice(0, limit),
  };
}

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'learn-'));
  const auditPath = join(dir, 'audit.jsonl');
  const rulesPath = join(dir, 'rules', 'learned.yaml');
  const deps = {
    tracker: MoveTracker.open(':memory:'),
    audit: AuditLog.open(auditPath),
    rulesPath,
    now: () => at,
  };
  const rules = () =>
    existsSync(rulesPath)
      ? parseRules(readFileSync(rulesPath, 'utf8'), 'personal/learned.yaml')
      : [];
  const audit = () =>
    readFileSync(auditPath, 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
  return { deps, rules, audit };
}

describe('learnFromMoves', () => {
  test('a message the user moved out of the inbox becomes a rule', async () => {
    const { deps, rules, audit } = setup();
    deps.tracker.record('test', '<m1@example.org>', 'inbox', 'system', at);
    deps.tracker.record('test', '<m2@example.org>', 'newsletter', 'system', at);

    const moves = await learnFromMoves(
      mailbox({
        newsletter: [
          raw(10, 'm1', 'Radio <info@radio.example>'),
          raw(11, 'm2', 'news@other.example'),
        ],
      }),
      account,
      deps,
    );

    expect(moves).toMatchObject([
      {
        uid: 10,
        from: 'info@radio.example',
        fromFolder: 'inbox',
        folder: 'newsletter',
        rule: { id: 'learned-info@radio.example' },
      },
    ]);
    expect(rules()).toEqual([
      {
        id: 'learned-info@radio.example',
        match: { from: 'info@radio.example' },
        requireAuth: false,
        action: 'newsletter',
        source: 'personal/learned.yaml',
      },
    ]);
    expect(deps.tracker.get('test', '<m1@example.org>')).toEqual({
      folder: 'newsletter',
      placedBy: 'user',
      placedAt: at,
    });
    expect(audit()).toEqual([
      expect.objectContaining({
        event: 'user-move',
        account: 'test',
        uid: 10,
        message_id: '<m1@example.org>',
        from: 'info@radio.example',
        from_folder: 'inbox',
        folder: 'newsletter',
        rule: 'learned-info@radio.example',
      }),
    ]);
  });

  test('each folder is scanned only past the last UID seen', async () => {
    const { deps } = setup();
    deps.tracker.record('test', '<m1@example.org>', 'inbox', 'system', at);
    const box = mailbox({ newsletter: [raw(10, 'm1', 'info@radio.example')] });

    expect(await learnFromMoves(box, account, deps)).toHaveLength(1);
    expect(deps.tracker.lastUid('test', 'newsletter')).toBe(10);
    expect(await learnFromMoves(box, account, deps)).toEqual([]);
  });

  test('a later move of the same sender replaces its rule', async () => {
    const { deps, rules } = setup();
    deps.tracker.record('test', '<m1@example.org>', 'inbox', 'system', at);
    deps.tracker.record('test', '<m2@example.org>', 'inbox', 'system', at);
    deps.tracker.record('test', '<m3@example.org>', 'inbox', 'system', at);

    await learnFromMoves(
      mailbox({
        newsletter: [raw(10, 'm1', 'info@radio.example')],
        papertrail: [raw(5, 'm3', 'bills@shop.example')],
      }),
      account,
      deps,
    );
    await learnFromMoves(
      mailbox({ ignore: [raw(20, 'm2', 'info@radio.example')] }),
      account,
      deps,
    );

    expect(rules().map((r) => [r.id, r.action])).toEqual([
      ['learned-info@radio.example', 'ignore'],
      ['learned-bills@shop.example', 'papertrail'],
    ]);
  });

  test('mail found where it was never seen is remembered, not learned', async () => {
    const { deps, rules } = setup();
    const old = raw(3, 'm4', 'friend@example.com');

    expect(
      await learnFromMoves(mailbox({ ignore: [old] }), account, deps),
    ).toEqual([]);
    expect(deps.tracker.get('test', '<m4@example.org>')?.folder).toBe('ignore');

    // Moving it out later is a user move.
    const moved = await learnFromMoves(
      mailbox({ inbox: [raw(30, 'm4', 'friend@example.com')] }),
      account,
      deps,
    );
    expect(moved).toMatchObject([{ fromFolder: 'ignore', folder: 'inbox' }]);
    expect(rules().map((r) => r.action)).toEqual(['inbox']);
  });

  test('new mail in the inbox is left for the sorter to remember', async () => {
    const { deps } = setup();
    await learnFromMoves(
      mailbox({ inbox: [raw(3, 'm5', 'friend@example.com')] }),
      account,
      deps,
    );
    expect(deps.tracker.get('test', '<m5@example.org>')).toBeUndefined();
    expect(deps.tracker.lastUid('test', 'inbox')).toBe(3);
  });

  test('a move is audited without a rule when nothing can be learned', async () => {
    const { deps, rules, audit } = setup();
    deps.tracker.record('test', '<m1@example.org>', 'inbox', 'system', at);
    deps.tracker.record('test', '<m2@example.org>', 'inbox', 'system', at);

    const moves = await learnFromMoves(
      mailbox({
        spam: [raw(10, 'm1', 'ceo@bank.example', 'fail')],
        archive: [raw(11, 'm2', 'friend@example.com')],
      }),
      account,
      deps,
    );

    expect(moves.map((m) => [m.folder, m.rule])).toEqual([
      ['spam', undefined],
      ['archive', undefined],
    ]);
    expect(rules()).toEqual([]);
    expect(audit().map((l) => [l.event, l.folder, l.rule])).toEqual([
      ['user-move', 'spam', undefined],
      ['user-move', 'archive', undefined],
    ]);
  });
});

describe('startTracking', () => {
  test('a folder seen for the first time is scanned from its end', async () => {
    const { deps } = setup();
    deps.tracker.setLastUid('test', 'spam', 7);
    const uidNext = async (label: FolderLabel) =>
      label === 'archive' ? 68_660 : 101;

    await startTracking({ uidNext }, account, deps.tracker);

    expect(deps.tracker.lastUid('test', 'archive')).toBe(68_659);
    expect(deps.tracker.lastUid('test', 'newsletter')).toBe(100);
    expect(deps.tracker.lastUid('test', 'spam')).toBe(7);
  });
});
