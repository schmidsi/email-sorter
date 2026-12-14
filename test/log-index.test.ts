import { describe, expect, test } from 'vitest';
import { chainEntry, GENESIS_HASH, verifyChain } from '../src/audit.ts';
import { LogIndex } from '../src/log-index.ts';

type Entry = Record<string, unknown>;

function lines(entries: readonly Entry[]): string[] {
  let prev = GENESIS_HASH;
  return entries.map((entry) => {
    const line = chainEntry(prev, entry);
    prev = JSON.parse(line).hash;
    return line;
  });
}

function build(entries: readonly Entry[]): LogIndex {
  const index = new LogIndex();
  for (const line of lines(entries)) index.push(line);
  return index;
}

const time = (n: number) =>
  `2026-12-01T10:${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}.000Z`;

const rule = (ruleId = 'r1', source = 'community/defaults.yaml') => ({
  kind: 'rule',
  ruleId,
  source,
});

const decision = (uid: number, extra: Entry = {}): Entry => ({
  event: 'decision',
  at: time(uid),
  dry_run: false,
  account: 'a',
  uid,
  message_id: `<m${uid}@example.com>`,
  from: `s${uid}@example.com`,
  subject: `Subject ${uid}`,
  folder: 'newsletter',
  reason: rule(),
  ...extra,
});

const moved = (uid: number, extra: Entry = {}): Entry => ({
  event: 'moved',
  at: time(uid + 30),
  account: 'a',
  uid,
  message_id: `<m${uid}@example.com>`,
  folder: 'newsletter',
  ...extra,
});

const failed = (uid: number, extra: Entry = {}): Entry => ({
  ...moved(uid),
  event: 'move-failed',
  error: 'boom',
  ...extra,
});

const statuses = (index: LogIndex) =>
  Object.fromEntries(
    index.messages({ limit: 100 }).messages.map((m) => [m.uid, m.status]),
  );

describe('messages: decisions joined with their outcome', () => {
  test('moved, kept, failed, dry-run and pending', () => {
    const index = build([
      decision(1),
      decision(2, { folder: 'inbox', reason: { kind: 'default' } }),
      decision(3),
      decision(4, { dry_run: true }),
      decision(5),
      moved(1),
      failed(3),
    ]);
    expect(statuses(index)).toEqual({
      1: 'moved',
      2: 'kept',
      3: 'failed',
      4: 'dry-run',
      5: 'pending',
    });
    const row = index.messages({ limit: 10 }).messages.find((m) => m.uid === 3);
    expect(row).toMatchObject({ error: 'boom', outcomeLine: 7 });
  });

  test('rows carry what was analyzed and are newest first', () => {
    const auth = {
      dkim: 'pass',
      spf: 'pass',
      dmarc: 'pass',
      aligned_domain: 'example.com',
    };
    const index = build([
      decision(1, { auth, date: '2026-11-30T08:00:00.000Z', run: 'r9' }),
      decision(2),
    ]);
    const { messages } = index.messages({ limit: 10 });
    expect(messages.map((m) => m.uid)).toEqual([2, 1]);
    expect(messages[1]).toEqual({
      id: 1,
      at: time(1),
      date: '2026-11-30T08:00:00.000Z',
      account: 'a',
      uid: 1,
      messageId: '<m1@example.com>',
      from: 's1@example.com',
      subject: 'Subject 1',
      auth,
      folder: 'newsletter',
      reason: rule(),
      run: 'r9',
      status: 'pending',
    });
  });

  test('a batch: all decisions first, outcomes after, joined by uid', () => {
    const index = build([
      decision(1),
      decision(2),
      decision(3),
      moved(3),
      moved(1),
      failed(2),
    ]);
    expect(statuses(index)).toEqual({ 1: 'moved', 2: 'failed', 3: 'moved' });
  });

  test('the same uid sorted twice is two rows; an outcome joins the latest open one', () => {
    const index = build([
      decision(1, { dry_run: true }),
      decision(1),
      moved(1),
      decision(1),
    ]);
    const { messages } = index.messages({ limit: 10 });
    expect(messages.map((m) => [m.id, m.status])).toEqual([
      [4, 'pending'],
      [2, 'moved'],
      [1, 'dry-run'],
    ]);
  });

  test('an outcome without a decision is ignored', () => {
    const index = build([moved(9), decision(1)]);
    expect(index.messages({ limit: 10 }).messages).toHaveLength(1);
  });

  test('pages with the before cursor', () => {
    const index = build([1, 2, 3, 4, 5].map((n) => decision(n)));
    const first = index.messages({ limit: 2 });
    expect(first.messages.map((m) => m.uid)).toEqual([5, 4]);
    expect(first.nextBefore).toBe(4);
    const second = index.messages({ limit: 2, before: first.nextBefore! });
    expect(second.messages.map((m) => m.uid)).toEqual([3, 2]);
    const last = index.messages({ limit: 2, before: second.nextBefore! });
    expect(last.messages.map((m) => m.uid)).toEqual([1]);
    expect(last.nextBefore).toBeNull();
  });
});

describe('messages: filters', () => {
  const index = build([
    decision(1, { from: 'shop@example.com', subject: 'Your Order' }),
    decision(2, { account: 'b', folder: 'spam', reason: { kind: 'default' } }),
    decision(3, { run: 'r1', reason: rule('x', 'personal/manual.yaml') }),
    decision(4, { run: 'r2', dry_run: true }),
    moved(1),
    moved(3, { account: 'a' }),
  ]);
  const uids = (filter: Parameters<LogIndex['messages']>[0]) =>
    index
      .messages(filter)
      .messages.map((m) => m.uid)
      .toSorted((a, b) => a - b);

  test('q matches sender or subject, case-insensitively', () => {
    expect(uids({ limit: 9, q: 'SHOP@' })).toEqual([1]);
    expect(uids({ limit: 9, q: 'your order' })).toEqual([1]);
    expect(uids({ limit: 9, q: 'nothing' })).toEqual([]);
  });

  test('account, folder, status and sender', () => {
    expect(uids({ limit: 9, account: 'b' })).toEqual([2]);
    expect(uids({ limit: 9, folder: 'spam' })).toEqual([2]);
    expect(uids({ limit: 9, status: 'moved' })).toEqual([1, 3]);
    expect(uids({ limit: 9, status: 'dry-run' })).toEqual([4]);
    expect(uids({ limit: 9, sender: 'shop@example.com' })).toEqual([1]);
  });

  test('run by id or last', () => {
    expect(uids({ limit: 9, run: 'r1' })).toEqual([3]);
    expect(uids({ limit: 9, run: 'nope' })).toEqual([]);
  });

  test('rule by id, or by source plus id', () => {
    expect(uids({ limit: 9, rule: 'r1' })).toEqual(
      [1, 2, 4].filter((u) => u !== 2),
    );
    expect(uids({ limit: 9, rule: 'x' })).toEqual([3]);
    expect(
      uids({ limit: 9, rule: 'r1', ruleSource: 'personal/manual.yaml' }),
    ).toEqual([]);
    expect(
      uids({ limit: 9, rule: 'x', ruleSource: 'personal/manual.yaml' }),
    ).toEqual([3]);
  });
});

describe('runs', () => {
  const index = build([
    {
      event: 'run-started',
      at: time(1),
      run: 'r1',
      account: 'a',
      live: true,
      last: 20,
    },
    decision(1, { run: 'r1' }),
    decision(2, { run: 'r1', folder: 'inbox', reason: { kind: 'default' } }),
    moved(1, { run: 'r1' }),
    {
      event: 'run-finished',
      at: time(9),
      run: 'r1',
      account: 'a',
      live: true,
      counts: { newsletter: 1, inbox: 1 },
      failures: 0,
    },
    {
      event: 'run-started',
      at: time(20),
      run: 'r2',
      account: 'b',
      live: false,
      all: true,
    },
    decision(3, { run: 'r2', account: 'b', dry_run: true }),
  ]);

  test('newest first, with state and counts per folder and status', () => {
    const { runs } = index.runs({ limit: 10 });
    expect(runs.map((r) => r.run)).toEqual(['r2', 'r1']);
    expect(runs[1]).toMatchObject({
      run: 'r1',
      account: 'a',
      live: true,
      last: 20,
      startedAt: time(1),
      finishedAt: time(9),
      running: false,
      failures: 0,
      tally: {
        total: 2,
        folders: { newsletter: 1, inbox: 1 },
        statuses: { moved: 1, kept: 1 },
      },
    });
    expect(runs[0]).toMatchObject({
      running: true,
      all: true,
      live: false,
      tally: { total: 1, statuses: { 'dry-run': 1 } },
    });
    expect(runs[0]).not.toHaveProperty('finishedAt');
  });

  test('a run that threw shows its error', () => {
    const crashed = build([
      {
        event: 'run-started',
        at: time(1),
        run: 'x',
        account: 'a',
        live: true,
        last: 1,
      },
      {
        event: 'run-finished',
        at: time(2),
        run: 'x',
        account: 'a',
        live: true,
        counts: {},
        failures: 0,
        error: 'lost',
      },
    ]);
    expect(crashed.runs({ limit: 5 }).runs[0]).toMatchObject({
      running: false,
      error: 'lost',
    });
  });

  test('last resolves to the most recently started run', () => {
    expect(
      index.messages({ limit: 9, run: 'last' }).messages.map((m) => m.uid),
    ).toEqual([3]);
    expect(index.log({ limit: 9, run: 'last' }).entries.length).toBe(2);
  });

  test('pages and filters by account', () => {
    expect(index.runs({ limit: 1 }).nextBefore).toBe(6);
    expect(
      index.runs({ limit: 5, account: 'a' }).runs.map((r) => r.run),
    ).toEqual(['r1']);
  });
});

describe('summary', () => {
  const index = build([
    {
      event: 'run-started',
      at: time(1),
      run: 'r1',
      account: 'a',
      live: true,
      last: 5,
    },
    decision(1, { run: 'r1' }),
    moved(1, { run: 'r1' }),
    {
      event: 'run-started',
      at: time(2),
      run: 'r2',
      account: 'a',
      live: true,
      last: 5,
    },
    decision(2, { run: 'r2' }),
    {
      event: 'run-started',
      at: time(3),
      run: 'r3',
      account: 'b',
      live: true,
      last: 5,
    },
    {
      event: 'warning',
      at: time(4),
      account: 'a',
      warning: 'no-uidplus',
      message: 'old',
    },
    {
      event: 'warning',
      at: time(5),
      account: 'a',
      warning: 'no-uidplus',
      message: 'new',
    },
    {
      event: 'warning',
      at: time(6),
      account: 'a',
      warning: 'other',
      message: 'o',
    },
    decision(9, { dry_run: true }),
  ]);

  test('counts for everything, or for one run', () => {
    expect(index.summary().tally).toEqual({
      total: 3,
      folders: { newsletter: 3 },
      statuses: { moved: 1, pending: 1, 'dry-run': 1 },
    });
    expect(index.summary('r1').tally.statuses).toEqual({ moved: 1 });
    expect(index.summary('last').tally.total).toBe(0);
    expect(index.summary('nope').tally.total).toBe(0);
  });

  test('last run per account and latest warning per account and code', () => {
    const summary = index.summary();
    expect(
      summary.lastRuns.map((r) => r.run).toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(['r2', 'r3']);
    expect(
      summary.warnings.map((w) => [w.account, w.warning, w.message]),
    ).toEqual([
      ['a', 'other', 'o'],
      ['a', 'no-uidplus', 'new'],
    ]);
    expect(summary.breaks).toEqual([]);
  });
});

describe('senders', () => {
  const index = build([
    decision(1, { from: 'a@example.com', date: '2026-11-01T00:00:00.000Z' }),
    decision(2, {
      from: 'a@example.com',
      date: '2026-12-01T00:00:00.000Z',
      folder: 'inbox',
      reason: { kind: 'default' },
    }),
    decision(3, {
      from: 'a@example.com',
      reason: rule('r2', 'personal/manual.yaml'),
    }),
    decision(4, {
      from: 'b@example.com',
      account: 'b',
      folder: 'spam',
      reason: { kind: 'default' },
    }),
    decision(5, { from: 'c@example.com' }),
    decision(6, { from: 'c@example.com' }),
  ]);

  test('aggregates per sender', () => {
    const { senders } = index.senders({ limit: 10 });
    expect(senders.map((s) => [s.sender, s.count])).toEqual([
      ['a@example.com', 3],
      ['c@example.com', 2],
      ['b@example.com', 1],
    ]);
    expect(senders[0]).toEqual({
      sender: 'a@example.com',
      count: 3,
      folders: { newsletter: 2, inbox: 1 },
      accounts: ['a'],
      firstSeen: '2026-11-01T00:00:00.000Z',
      lastSeen: time(3),
      rules: [
        { source: 'community/defaults.yaml', ruleId: 'r1', count: 1 },
        { source: 'personal/manual.yaml', ruleId: 'r2', count: 1 },
      ],
    });
  });

  test('filters by q, account and folder; sorts by last seen; pages', () => {
    const names = (f: Parameters<LogIndex['senders']>[0]) =>
      index.senders(f).senders.map((s) => s.sender);
    expect(names({ limit: 9, q: 'B@EXAMPLE' })).toEqual(['b@example.com']);
    expect(names({ limit: 9, account: 'b' })).toEqual(['b@example.com']);
    expect(names({ limit: 9, folder: 'inbox' })).toEqual(['a@example.com']);
    expect(names({ limit: 9, sort: 'last' })).toEqual([
      'c@example.com',
      'b@example.com',
      'a@example.com',
    ]);
    const page = index.senders({ limit: 2 });
    expect(page.nextOffset).toBe(2);
    expect(names({ limit: 2, offset: 2 })).toEqual(['b@example.com']);
    expect(index.senders({ limit: 2, offset: 2 }).nextOffset).toBeNull();
  });

  test('account filter counts only that account', () => {
    const both = build([
      decision(1, { from: 'x@example.com' }),
      decision(2, { from: 'x@example.com', account: 'b' }),
    ]);
    expect(both.senders({ limit: 9 }).senders[0]).toMatchObject({
      count: 2,
      accounts: ['a', 'b'],
    });
    expect(both.senders({ limit: 9, account: 'b' }).senders[0]).toMatchObject({
      count: 1,
      accounts: ['b'],
    });
  });
});

describe('accounts and rule usage', () => {
  const index = build([
    { event: 'create-folder', at: time(1), account: 'a', folder: 'newsletter' },
    {
      event: 'run-started',
      at: time(2),
      run: 'r1',
      account: 'a',
      live: true,
      last: 1,
    },
    decision(1, { run: 'r1' }),
    moved(1, { run: 'r1' }),
    decision(2, { account: 'b' }),
    { event: 'warning', at: time(5), account: 'b', warning: 'w', message: 'm' },
    decision(3, { reason: rule('r2', 'personal/manual.yaml') }),
  ]);

  test('per account: counts, last run, folders created, warnings', () => {
    const accounts = index.accounts();
    expect(accounts.map((a) => a.account)).toEqual(['a', 'b']);
    expect(accounts[0]).toMatchObject({
      account: 'a',
      tally: { total: 2, statuses: { moved: 1, pending: 1 } },
      lastRun: { run: 'r1' },
      foldersCreated: [{ folder: 'newsletter', at: time(1) }],
      warnings: [],
    });
    expect(accounts[1]).toMatchObject({
      warnings: [{ warning: 'w', message: 'm' }],
    });
    expect(accounts[1]).not.toHaveProperty('lastRun');
  });

  test('usage counts decisions by source and id', () => {
    expect(index.ruleUsage('community/defaults.yaml', 'r1')).toEqual({
      matches: 2,
      lastMatched: time(2),
    });
    expect(index.ruleUsage('personal/manual.yaml', 'r2').matches).toBe(1);
    expect(index.ruleUsage('personal/manual.yaml', 'zzz')).toEqual({
      matches: 0,
    });
  });
});

describe('log entries', () => {
  const index = build([
    decision(1, { run: 'r1' }),
    {
      event: 'user-move',
      at: time(2),
      account: 'a',
      folder: 'spam',
      rule: 'learned-1',
    },
    { event: 'rule-updated', at: time(3), file: 'manual.yaml', id: 'r1' },
    decision(4),
  ]);

  test('newest first with paging and the rule and run filters', () => {
    expect(index.log({ limit: 2 })).toMatchObject({ nextBefore: 3 });
    expect(
      index.log({ limit: 9, run: 'r1' }).entries.map((e) => e.line),
    ).toEqual([1]);
    expect(
      index.log({ limit: 9, rule: 'r1' }).entries.map((e) => e.line),
    ).toEqual([4, 3, 1]);
    expect(
      index
        .log({ limit: 9, rule: 'r1', ruleSource: 'personal/manual.yaml' })
        .entries.map((e) => e.line),
    ).toEqual([3]);
    expect(
      index
        .log({
          limit: 9,
          rule: 'learned-1',
          ruleSource: 'personal/learned.yaml',
        })
        .entries.map((e) => e.line),
    ).toEqual([2]);
  });

  test('entry returns one line', () => {
    expect(index.entry(2)).toMatchObject({
      line: 2,
      entry: { event: 'user-move' },
    });
    expect(index.entry(99)).toBeUndefined();
  });
});

describe('chain', () => {
  test('breaks equal verifyChain over the whole file', () => {
    const good = lines([decision(1), decision(2), decision(3)]);
    const tampered = [
      good[0]!,
      good[1]!.replace('Subject 2', 'Subject X'),
      'garbage',
      '',
      good[2]!,
    ];
    const index = new LogIndex();
    for (const line of tampered) index.push(line);
    expect(index.breaks).toEqual(verifyChain(tampered).breaks);
    expect(index.breaks.length).toBeGreaterThan(0);
    // Unparseable lines are not entries, but they keep their line numbers.
    expect(index.log({ limit: 9 }).entries.map((e) => e.line)).toEqual([
      5, 2, 1,
    ]);
  });
});

describe('a message sorted several times counts once', () => {
  const index = build([
    {
      event: 'run-started',
      at: time(1),
      run: 'r1',
      account: 'a',
      live: false,
      last: 5,
    },
    decision(1, {
      run: 'r1',
      dry_run: true,
      folder: 'newsletter',
      reason: rule('old'),
    }),
    {
      event: 'run-started',
      at: time(2),
      run: 'r2',
      account: 'a',
      live: true,
      last: 5,
    },
    decision(1, { run: 'r2', folder: 'spam', reason: rule('new') }),
    moved(1, { run: 'r2', folder: 'spam' }),
    // Without a message id, every decision is its own message.
    decision(2, {
      message_id: undefined,
      folder: 'inbox',
      reason: { kind: 'default' },
    }),
    decision(2, {
      message_id: undefined,
      folder: 'inbox',
      reason: { kind: 'default' },
    }),
  ]);

  test('sender, rule, account and global counts use the latest decision', () => {
    const [first] = index.senders({ limit: 9, q: 's1@' }).senders;
    expect(first).toMatchObject({
      count: 1,
      folders: { spam: 1 },
      rules: [{ ruleId: 'new', count: 1 }],
    });
    expect(index.ruleUsage('community/defaults.yaml', 'old')).toEqual({
      matches: 0,
    });
    expect(index.ruleUsage('community/defaults.yaml', 'new').matches).toBe(1);
    expect(index.accounts()[0]!.tally).toEqual({
      total: 3,
      folders: { spam: 1, inbox: 2 },
      statuses: { moved: 1, kept: 2 },
    });
    expect(index.summary().tally.total).toBe(3);
    expect(index.senders({ limit: 9, q: 's2@' }).senders[0]!.count).toBe(2);
  });

  test('the message list and the run tallies still count every row', () => {
    expect(index.messages({ limit: 9 }).messages).toHaveLength(4);
    const runs = index.runs({ limit: 9 }).runs;
    expect(runs.map((r) => [r.run, r.tally.total])).toEqual([
      ['r2', 1],
      ['r1', 1],
    ]);
    expect(index.summary('r1').tally.statuses).toEqual({ 'dry-run': 1 });
  });

  test('first and last seen still span every sorting', () => {
    const agg = build([
      decision(1, { date: '2026-11-01T00:00:00.000Z', dry_run: true }),
      decision(1, { date: '2026-12-05T00:00:00.000Z' }),
    ]).senders({ limit: 9 }).senders[0]!;
    expect([agg.count, agg.firstSeen, agg.lastSeen]).toEqual([
      1,
      '2026-11-01T00:00:00.000Z',
      '2026-12-05T00:00:00.000Z',
    ]);
  });
});

describe('summary for one account', () => {
  const index = build([
    {
      event: 'run-started',
      at: time(1),
      run: 'ra',
      account: 'a',
      live: true,
      last: 5,
    },
    decision(1, { run: 'ra' }),
    {
      event: 'run-started',
      at: time(2),
      run: 'rb',
      account: 'b',
      live: true,
      last: 5,
    },
    decision(2, { run: 'rb', account: 'b', folder: 'spam' }),
    decision(3, { account: 'b', folder: 'spam' }),
    {
      event: 'warning',
      at: time(5),
      account: 'a',
      warning: 'w',
      message: 'wa',
    },
    {
      event: 'warning',
      at: time(6),
      account: 'b',
      warning: 'w',
      message: 'wb',
    },
  ]);

  test('the tally and warnings cover only that account', () => {
    const summary = index.summary(undefined, 'b');
    expect(summary.tally).toEqual({
      total: 2,
      folders: { spam: 2 },
      statuses: { pending: 2 },
    });
    expect(summary.warnings.map((w) => w.message)).toEqual(['wb']);
    expect(index.summary(undefined, 'a').tally.total).toBe(1);
    expect(index.summary(undefined, 'zzz').tally.total).toBe(0);
  });

  test('last runs and breaks stay unfiltered', () => {
    const summary = index.summary(undefined, 'a');
    expect(
      summary.lastRuns.map((r) => r.run).toSorted((x, y) => x.localeCompare(y)),
    ).toEqual(['ra', 'rb']);
    expect(summary.breaks).toEqual([]);
  });

  test('with a run: that run if it belongs to the account, else empty', () => {
    expect(index.summary('rb', 'b').tally.total).toBe(1);
    expect(index.summary('rb', 'a').tally.total).toBe(0);
    expect(index.summary('last', 'b').tally.total).toBe(1);
    expect(index.summary('last', 'a').tally.total).toBe(0);
  });
});

describe('replied senders', () => {
  const replied = (to: string, extra: Entry = {}): Entry => ({
    event: 'replied',
    at: time(40),
    account: 'a',
    to,
    replied_at: '2026-11-20T09:00:00.000Z',
    ...extra,
  });
  const index = build([
    decision(1, { from: 'x@example.com' }),
    decision(2, { from: 'y@example.com' }),
    decision(3, { from: 'z@example.com', account: 'b' }),
    replied('X@Example.com'),
    replied('x@example.com', {
      account: 'b',
      replied_at: '2026-11-10T09:00:00.000Z',
    }),
    replied('y@example.com', { replied_at: undefined }),
    replied('ghost@example.com'),
  ]);
  const row = (sender: string, account?: string) =>
    index
      .senders({ limit: 9, q: sender, ...(account && { account }) })
      .senders.find((s) => s.sender === sender);

  test('a sender row says whether and when the owner replied', () => {
    expect(row('x@example.com')!.replied).toEqual({
      at: '2026-11-10T09:00:00.000Z',
    });
    expect(row('y@example.com')!.replied).toEqual({});
    expect(row('z@example.com')).not.toHaveProperty('replied');
  });

  test('the per-account view uses that account only', () => {
    expect(row('x@example.com', 'a')!.replied).toEqual({
      at: '2026-11-20T09:00:00.000Z',
    });
    expect(row('z@example.com', 'b')).not.toHaveProperty('replied');
  });

  test('replied=yes|no filters, and an address with no mail makes no row', () => {
    const names = (wanted: 'yes' | 'no') =>
      index
        .senders({ limit: 9, replied: wanted })
        .senders.map((s) => s.sender)
        .toSorted((a, b) => a.localeCompare(b));
    expect(names('yes')).toEqual(['x@example.com', 'y@example.com']);
    expect(names('no')).toEqual(['z@example.com']);
    expect(index.senders({ limit: 9, q: 'ghost' }).senders).toEqual([]);
  });

  test('a reply recorded before the mail still shows once the mail is sorted', () => {
    const early = build([
      replied('x@example.com'),
      decision(1, { from: 'x@example.com' }),
    ]);
    expect(early.senders({ limit: 9 }).senders[0]!.replied).toBeDefined();
  });

  test('an unknown date does not hide a known one', () => {
    const mixed = build([
      decision(1, { from: 'x@example.com' }),
      replied('x@example.com', { replied_at: undefined }),
      replied('x@example.com', { account: 'b' }),
    ]);
    expect(mixed.senders({ limit: 9 }).senders[0]!.replied).toEqual({
      at: '2026-11-20T09:00:00.000Z',
    });
  });
});

describe('senders without counted messages', () => {
  const names = (index: LogIndex, account?: string) =>
    index
      .senders({ limit: 9, ...(account && { account }) })
      .senders.map((s) => [s.sender, s.count]);

  test('a sender whose only message now has another sender is not listed', () => {
    const index = build([
      decision(1, {
        from: 'old@example.com',
        message_id: '<same@example.com>',
      }),
      decision(2, {
        from: 'new@example.com',
        message_id: '<same@example.com>',
      }),
    ]);
    expect(names(index)).toEqual([['new@example.com', 1]]);
    expect(names(index, 'a')).toEqual([['new@example.com', 1]]);
    const agg = index.senders({ limit: 9, folder: 'newsletter' }).senders;
    expect(agg.map((s) => s.sender)).toEqual(['new@example.com']);
  });

  test('it comes back, with clean counts, when a decision counts for it again', () => {
    const index = build([
      decision(1, {
        from: 'old@example.com',
        message_id: '<same@example.com>',
      }),
      decision(2, {
        from: 'new@example.com',
        message_id: '<same@example.com>',
      }),
      decision(3, {
        from: 'old@example.com',
        folder: 'spam',
        reason: { kind: 'default' },
      }),
    ]);
    expect(names(index)).toEqual([
      ['new@example.com', 1],
      ['old@example.com', 1],
    ]);
    const old = index.senders({ limit: 9, q: 'old@' }).senders[0]!;
    expect(old.folders).toEqual({ spam: 1 });
    expect(old.rules).toEqual([]);
  });
});
