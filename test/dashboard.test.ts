import {
  chmodSync,
  mkdirSync,
  existsSync,
  mkdtempSync,
  rmSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AuditLog } from '../src/audit.ts';
import { createDashboard } from '../src/dashboard.ts';

/** The parsed JSON body, loosely typed: the tests assert its shape. */
const json = (res: Response): Promise<any> => res.json();

const JSON_HEADERS = { 'content-type': 'application/json' };

function setup(
  options: { webDir?: boolean; seed?: (audit: AuditLog) => void } = {},
) {
  const root = mkdtempSync(join(tmpdir(), 'dashboard-'));
  const personalDir = join(root, 'personal');
  const communityDir = join(root, 'community');
  const webDir = join(root, 'web');
  const auditPath = join(root, 'audit.jsonl');
  const requestsDir = join(root, 'requests');
  mkdirSync(personalDir);
  mkdirSync(communityDir);
  writeFileSync(
    join(communityDir, 'defaults.yaml'),
    '- id: c1\n  match:\n    subject_regex: receipt\n  action: papertrail\n',
  );
  writeFileSync(
    join(personalDir, 'manual.yaml'),
    '# mine\n- id: m1\n  match:\n    from: a@example.com\n  action: ignore\n',
  );
  if (options.webDir) {
    mkdirSync(join(webDir, 'assets'), { recursive: true });
    writeFileSync(join(webDir, 'index.html'), '<html>spa</html>');
    writeFileSync(join(webDir, 'assets', 'app.js'), 'console.log(1)');
  }
  if (options.seed) options.seed(AuditLog.open(auditPath));
  const app = createDashboard({
    personalDir,
    communityDir,
    auditPath,
    requestsDir,
    webDir,
  });
  const send = (method: string, path: string, body?: unknown) =>
    app.request(path, {
      method,
      ...(body !== undefined && {
        headers: JSON_HEADERS,
        body: JSON.stringify(body),
      }),
    });
  return { app, send, personalDir, auditPath, requestsDir, root };
}

const newRule = {
  id: 'r-new',
  match: { from_domain: 'example.org' },
  action: 'newsletter',
};

describe('GET /api/log', () => {
  const seed = (audit: AuditLog) => {
    audit.append({
      event: 'decision',
      account: 'a',
      folder: 'newsletter',
      n: 1,
      reason: { kind: 'rule', ruleId: 'r1', source: 'personal/manual.yaml' },
    });
    audit.append({ event: 'moved', account: 'a', folder: 'newsletter', n: 2 });
    audit.append({
      event: 'decision',
      account: 'b',
      folder: 'inbox',
      n: 3,
      reason: { kind: 'default' },
    });
    audit.append({
      event: 'user-move',
      account: 'b',
      folder: 'spam',
      from_folder: 'inbox',
      rule: 'r2',
      n: 4,
    });
    audit.append({
      event: 'rule-updated',
      file: 'manual.yaml',
      id: 'r1',
      n: 5,
    });
  };
  const get = async (query = '', options = { seed }) => {
    const { send } = setup(options);
    const res = await send('GET', `/api/log${query}`);
    return { res, body: await json(res) };
  };
  const ns = (body: { entries: { entry: { n: number } }[] }) =>
    body.entries.map((e) => e.entry.n);

  test('returns entries newest first with their line number', async () => {
    const { res, body } = await get();
    expect(res.status).toBe(200);
    expect(ns(body)).toEqual([5, 4, 3, 2, 1]);
    expect(body.entries[0].line).toBe(5);
    expect(body.entries[0].entry).toMatchObject({ event: 'rule-updated' });
    expect(body.nextBefore).toBeNull();
    expect(body.breaks).toEqual([]);
  });

  test('pages with limit and the before cursor', async () => {
    const first = (await get('?limit=2')).body;
    expect(ns(first)).toEqual([5, 4]);
    expect(first.nextBefore).toBe(4);
    const { send } = setup({ seed });
    const second = await json(
      await send('GET', `/api/log?limit=2&before=${first.nextBefore}`),
    );
    expect(ns(second)).toEqual([3, 2]);
    const last = await json(
      await send('GET', `/api/log?limit=2&before=${second.nextBefore}`),
    );
    expect(ns(last)).toEqual([1]);
    expect(last.nextBefore).toBeNull();
  });

  test('filters by account, event, folder and rule', async () => {
    expect(ns((await get('?account=b')).body)).toEqual([4, 3]);
    expect(ns((await get('?event=decision')).body)).toEqual([3, 1]);
    expect(ns((await get('?folder=newsletter')).body)).toEqual([2, 1]);
    expect(ns((await get('?rule=r1')).body)).toEqual([5, 1]);
    expect(ns((await get('?rule=r2')).body)).toEqual([4]);
    expect(ns((await get('?account=a&event=decision')).body)).toEqual([1]);
  });

  test('filters apply before paging', async () => {
    const { body } = await get('?event=decision&limit=1');
    expect(ns(body)).toEqual([3]);
    expect(body.nextBefore).toBe(3);
  });

  test('reports chain breaks, whatever the filter', async () => {
    const { send, auditPath } = setup({ seed });
    writeFileSync(
      auditPath,
      readFileSync(auditPath, 'utf8').replace('"n":2', '"n":9'),
    );
    const body = await json(await send('GET', '/api/log?event=moved'));
    expect(body.breaks.map((b: { line: number }) => b.line)).toEqual([2, 3]);
  });

  test('an absent log is empty', async () => {
    const { send } = setup();
    expect(await json(await send('GET', '/api/log'))).toEqual({
      entries: [],
      nextBefore: null,
      breaks: [],
    });
  });

  test('rejects bad paging parameters and clamps a huge limit', async () => {
    for (const query of ['?limit=0', '?limit=x', '?before=-1', '?before=a'])
      expect((await get(query)).res.status).toBe(400);
    expect((await get('?limit=100000')).res.status).toBe(200);
  });
});

describe('rules API', () => {
  test('GET /api/rules lists personal and community rules', async () => {
    const { send } = setup();
    const res = await send('GET', '/api/rules');
    expect(res.status).toBe(200);
    const { rules } = await json(res);
    expect(
      rules.map((r: { source: string; id: string }) => [r.source, r.id]),
    ).toEqual([
      ['personal/manual.yaml', 'm1'],
      ['community/defaults.yaml', 'c1'],
    ]);
    expect(rules[0].editable).toBe(true);
    expect(rules[1].editable).toBe(false);
  });

  test('POST creates a rule in manual.yaml', async () => {
    const { send, personalDir } = setup();
    const res = await send('POST', '/api/rules', newRule);
    expect(res.status).toBe(201);
    expect(await json(res)).toMatchObject({
      file: 'manual.yaml',
      id: 'r-new',
      requireAuth: true,
    });
    expect(readFileSync(join(personalDir, 'manual.yaml'), 'utf8')).toContain(
      '# mine',
    );
  });

  test('every change lands in the audit log', async () => {
    const { send } = setup();
    await send('POST', '/api/rules', newRule);
    await send('PUT', '/api/rules/manual.yaml/r-new', {
      ...newRule,
      action: 'ignore',
    });
    await send('DELETE', '/api/rules/manual.yaml/r-new');
    const body = await json(await send('GET', '/api/log'));
    expect(
      body.entries.map((e: { entry: { event: string } }) => e.entry.event),
    ).toEqual(['rule-deleted', 'rule-updated', 'rule-created']);
    expect(body.breaks).toEqual([]);
  });

  test('PUT replaces and DELETE removes', async () => {
    const { send } = setup();
    const put = await send('PUT', '/api/rules/manual.yaml/m1', {
      ...newRule,
      id: 'm1',
    });
    expect(put.status).toBe(200);
    expect(await json(put)).toMatchObject({ id: 'm1', action: 'newsletter' });
    expect((await send('DELETE', '/api/rules/manual.yaml/m1')).status).toBe(
      200,
    );
    expect((await json(await send('GET', '/api/rules'))).rules).toHaveLength(1);
  });

  test('ids with odd characters survive the URL', async () => {
    const { send } = setup();
    const id = 'a/b c%d#e?f';
    await send('POST', '/api/rules', { ...newRule, id });
    const url = `/api/rules/manual.yaml/${encodeURIComponent(id)}`;
    expect((await send('PUT', url, { ...newRule, id })).status).toBe(200);
    expect((await send('DELETE', url)).status).toBe(200);
  });

  test('validation errors are 400 with an error message', async () => {
    const { send } = setup();
    for (const body of [
      { ...newRule, action: 'archive' },
      { ...newRule, id: 'm1' },
      { ...newRule, match: {} },
    ]) {
      const res = await send('POST', '/api/rules', body);
      expect(res.status).toBe(400);
      expect(typeof (await json(res)).error).toBe('string');
    }
    const broken = await setup().app.request('/api/rules', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: '{nope',
    });
    expect(broken.status).toBe(400);
  });

  test('unknown rules are 404, and community rules cannot be reached', async () => {
    const { send } = setup();
    for (const [method, path] of [
      ['PUT', '/api/rules/manual.yaml/nope'],
      ['DELETE', '/api/rules/manual.yaml/nope'],
      ['PUT', '/api/rules/defaults.yaml/c1'],
      ['DELETE', '/api/rules/defaults.yaml/c1'],
    ] as const) {
      const res = await send(method, path, newRule);
      expect(res.status).toBe(404);
      expect(typeof (await json(res)).error).toBe('string');
    }
  });

  test('file names that are not plain yaml basenames are 400', async () => {
    const { send, root } = setup();
    writeFileSync(join(root, 'outside.yaml'), '[]');
    for (const file of [
      '..%2Foutside.yaml',
      'a%2Fb.yaml',
      'manual.txt',
      '.yaml',
    ]) {
      expect((await send('DELETE', `/api/rules/${file}/m1`)).status).toBe(400);
      expect((await send('PUT', `/api/rules/${file}/m1`, newRule)).status).toBe(
        400,
      );
    }
    expect(readFileSync(join(root, 'outside.yaml'), 'utf8')).toBe('[]');
  });

  test('refuses writes that are not JSON or come from another origin', async () => {
    const { app } = setup();
    const post = (headers: Record<string, string>) =>
      app.request('http://dash.test/api/rules', {
        method: 'POST',
        headers,
        body: JSON.stringify(newRule),
      });
    expect((await post({ 'content-type': 'text/plain' })).status).toBe(415);
    expect(
      (await post({ ...JSON_HEADERS, origin: 'http://evil.test' })).status,
    ).toBe(403);
    for (const origin of ['null', 'not a url', ''])
      expect((await post({ ...JSON_HEADERS, origin })).status).toBe(403);
    expect(
      (await post({ ...JSON_HEADERS, origin: 'http://dash.test' })).status,
    ).toBe(201);
  });

  test('unknown API routes are JSON 404s', async () => {
    const { send } = setup({ webDir: true });
    const res = await send('GET', '/api/nope');
    expect(res.status).toBe(404);
    expect(await json(res)).toHaveProperty('error');
  });
});

describe('static files', () => {
  test('serves files and falls back to index.html for app routes', async () => {
    const { send } = setup({ webDir: true });
    expect(await (await send('GET', '/')).text()).toBe('<html>spa</html>');
    expect(await (await send('GET', '/log')).text()).toBe('<html>spa</html>');
    const js = await send('GET', '/assets/app.js');
    expect(await js.text()).toBe('console.log(1)');
    expect(js.headers.get('content-type')).toContain('javascript');
  });

  test('a missing asset is a 404, not index.html', async () => {
    const { send } = setup({ webDir: true });
    expect((await send('GET', '/assets/missing.js')).status).toBe(404);
  });

  test('serves nothing when the web directory is absent', async () => {
    const { send } = setup();
    expect((await send('GET', '/')).status).toBe(404);
  });
});

describe('second round: the log index routes', () => {
  const rule = (ruleId: string, source = 'community/defaults.yaml') => ({
    kind: 'rule',
    ruleId,
    source,
  });
  const dec = (uid: number, extra: Record<string, unknown> = {}) => ({
    event: 'decision',
    at: `2026-12-01T10:00:${String(uid).padStart(2, '0')}.000Z`,
    dry_run: false,
    account: 'a',
    uid,
    message_id: `<m${uid}@example.com>`,
    from: `s${uid}@example.com`,
    subject: `Subject ${uid}`,
    folder: 'newsletter',
    reason: rule('c1'),
    ...extra,
  });
  const seed = (audit: AuditLog) => {
    audit.append({
      event: 'run-started',
      at: '2026-12-01T10:00:00.000Z',
      run: 'r1',
      account: 'a',
      live: true,
      last: 5,
    });
    audit.append(dec(1, { run: 'r1' }));
    audit.append(
      dec(2, { run: 'r1', folder: 'inbox', reason: { kind: 'default' } }),
    );
    audit.append({
      event: 'moved',
      at: '2026-12-01T10:01:00.000Z',
      run: 'r1',
      account: 'a',
      uid: 1,
      message_id: '<m1@example.com>',
      folder: 'newsletter',
    });
    audit.append({
      event: 'run-finished',
      at: '2026-12-01T10:02:00.000Z',
      run: 'r1',
      account: 'a',
      live: true,
      counts: { newsletter: 1, inbox: 1 },
      failures: 0,
    });
    audit.append({
      event: 'warning',
      at: '2026-12-01T10:03:00.000Z',
      account: 'a',
      warning: 'no-uidplus',
      message: 'slow',
    });
    audit.append(dec(3, { dry_run: true, from: 's1@example.com' }));
  };

  test('GET /api/messages joins outcomes, filters and pages', async () => {
    const { send } = setup({ seed });
    const all = await json(await send('GET', '/api/messages'));
    expect(
      all.messages.map((m: { uid: number; status: string }) => [
        m.uid,
        m.status,
      ]),
    ).toEqual([
      [3, 'dry-run'],
      [2, 'kept'],
      [1, 'moved'],
    ]);
    expect(all.nextBefore).toBeNull();
    const q = await json(await send('GET', '/api/messages?q=S1@&status=moved'));
    expect(q.messages.map((m: { uid: number }) => m.uid)).toEqual([1]);
    const run = await json(await send('GET', '/api/messages?run=last'));
    expect(run.messages).toHaveLength(2);
    const rules = await json(
      await send(
        'GET',
        '/api/messages?rule=c1&ruleSource=community%2Fdefaults.yaml&limit=1',
      ),
    );
    expect(rules.messages.map((m: { uid: number }) => m.uid)).toEqual([3]);
    expect(rules.nextBefore).toBe(rules.messages[0].id);
  });

  test('bad parameters are 400', async () => {
    const { send } = setup({ seed });
    for (const query of [
      '/api/messages?limit=0',
      '/api/messages?before=x',
      '/api/messages?status=nope',
      '/api/runs?limit=0',
      '/api/senders?sort=nope',
      '/api/senders?offset=-1',
      '/api/senders?limit=0',
    ])
      expect((await send('GET', query)).status).toBe(400);
  });

  test('GET /api/runs, /api/summary, /api/accounts', async () => {
    const { send } = setup({ seed });
    const runs = await json(await send('GET', '/api/runs'));
    expect(runs.runs).toHaveLength(1);
    expect(runs.runs[0]).toMatchObject({
      run: 'r1',
      running: false,
      tally: { total: 2, statuses: { moved: 1, kept: 1 } },
    });
    const summary = await json(await send('GET', '/api/summary?run=r1'));
    expect(summary.tally.total).toBe(2);
    expect(summary.warnings[0]).toMatchObject({ warning: 'no-uidplus' });
    expect(summary.breaks).toEqual([]);
    expect((await json(await send('GET', '/api/summary'))).tally.total).toBe(3);
    const other = await json(await send('GET', '/api/summary?account=zzz'));
    expect(other.tally.total).toBe(0);
    expect(other.warnings).toEqual([]);
    expect(other.lastRuns).toHaveLength(1);
    const accounts = await json(await send('GET', '/api/accounts'));
    expect(accounts.accounts[0]).toMatchObject({
      account: 'a',
      lastRun: { run: 'r1' },
    });
  });

  test('GET /api/senders', async () => {
    const { send } = setup({ seed });
    const body = await json(
      await send('GET', '/api/senders?sort=last&limit=2'),
    );
    expect(body.senders.map((s: { sender: string }) => s.sender)).toEqual([
      's1@example.com',
      's2@example.com',
    ]);
    expect(body.senders[0]).toMatchObject({ count: 2 });
    expect(body.nextOffset).toBeNull();
    const inbox = await json(await send('GET', '/api/senders?folder=inbox'));
    expect(inbox.senders.map((s: { sender: string }) => s.sender)).toEqual([
      's2@example.com',
    ]);
  });

  test('GET /api/log gains the run and ruleSource filters and stays compatible', async () => {
    const { send } = setup({ seed });
    const body = await json(
      await send('GET', '/api/log?run=r1&event=decision'),
    );
    expect(body.entries.map((e: { line: number }) => e.line)).toEqual([3, 2]);
    expect(body).toHaveProperty('nextBefore');
    expect(body).toHaveProperty('breaks');
    const byRule = await json(await send('GET', '/api/log?rule=c1'));
    expect(byRule.entries).toHaveLength(2);
    const none = await json(
      await send('GET', '/api/log?rule=c1&ruleSource=personal%2Fmanual.yaml'),
    );
    expect(none.entries).toEqual([]);
  });

  test('GET /api/log/:line returns one raw entry', async () => {
    const { send } = setup({ seed });
    const one = await json(await send('GET', '/api/log/2'));
    expect(one).toMatchObject({
      line: 2,
      entry: { event: 'decision', uid: 1 },
    });
    expect((await send('GET', '/api/log/999')).status).toBe(404);
    expect((await send('GET', '/api/log/x')).status).toBe(400);
  });

  test('GET /api/rules adds matches and lastMatched', async () => {
    const { send } = setup({ seed });
    const { rules } = await json(await send('GET', '/api/rules'));
    const c1 = rules.find((r: { id: string }) => r.id === 'c1');
    expect(c1).toMatchObject({
      matches: 2,
      lastMatched: '2026-12-01T10:00:03.000Z',
    });
    expect(rules.find((r: { id: string }) => r.id === 'm1').matches).toBe(0);
  });

  test('new entries show up without a restart', async () => {
    const { send, auditPath } = setup({ seed });
    expect((await json(await send('GET', '/api/summary'))).tally.total).toBe(3);
    AuditLog.open(auditPath).append(dec(4));
    expect((await json(await send('GET', '/api/summary'))).tally.total).toBe(4);
  });

  test('POST /api/rules/preview counts matches and writes nothing', async () => {
    const { send, personalDir } = setup({ seed });
    const before = readFileSync(join(personalDir, 'manual.yaml'), 'utf8');
    const res = await send('POST', '/api/rules/preview', {
      match: { from_domain: 'example.com', list_id: 'x.example.com' },
      requireAuth: false,
      action: 'ignore',
    });
    expect(res.status).toBe(200);
    expect(await json(res)).toMatchObject({
      matches: 3,
      considered: 3,
      ignored: ['list_id'],
      evaluable: true,
    });
    expect(readFileSync(join(personalDir, 'manual.yaml'), 'utf8')).toBe(before);
    const bad = await send('POST', '/api/rules/preview', {
      match: {},
      action: 'ignore',
    });
    expect(bad.status).toBe(400);
  });

  test('GET /api/version changes with the log and with rule files', async () => {
    const { send, auditPath, personalDir } = setup({ seed });
    const version = async () =>
      (await json(await send('GET', '/api/version'))).version;
    const first = await version();
    expect(typeof first).toBe('string');
    expect(await version()).toBe(first);
    AuditLog.open(auditPath).append({ event: 'x' });
    const second = await version();
    expect(second).not.toBe(first);
    const manual = join(personalDir, 'manual.yaml');
    writeFileSync(manual, `${readFileSync(manual, 'utf8')}# edit\n`);
    utimesSync(manual, new Date(), new Date(Date.now() + 5000));
    expect(await version()).not.toBe(second);
  });
});

describe('folder requests', () => {
  const seed = (audit: AuditLog) => {
    audit.append({
      event: 'decision',
      at: '2026-12-01T10:00:00.000Z',
      dry_run: true,
      account: 'a',
      uid: 1,
      from: 's@example.com',
      folder: 'inbox',
    });
  };
  const post = (app: { request: Function }, path: string, headers = {}) =>
    app.request(path, { method: 'POST', headers }) as Promise<Response>;

  test('records a marker and an audit entry, with no body and no content type', async () => {
    const { app, requestsDir, send } = setup({ seed });
    const res = await post(app, '/api/accounts/a/folder-request');
    expect(res.status).toBe(200);
    const body = await json(res);
    expect(Object.keys(body).toSorted()).toEqual(['account', 'at']);
    expect(body.account).toBe('a');
    expect(readFileSync(join(requestsDir, 'create-folders.a'), 'utf8')).toBe(
      JSON.stringify(body),
    );
    const log = await json(
      await send('GET', '/api/log?event=folders-requested'),
    );
    expect(log.entries).toHaveLength(1);
    expect(log.entries[0].entry).toMatchObject({ account: 'a', at: body.at });
    expect(log.breaks).toEqual([]);
  });

  test('is idempotent: the pending request comes back, with no second audit entry', async () => {
    const { app, send } = setup({ seed });
    const first = await json(await post(app, '/api/accounts/a/folder-request'));
    const second = await json(
      await post(app, '/api/accounts/a/folder-request'),
    );
    expect(second).toEqual(first);
    const log = await json(
      await send('GET', '/api/log?event=folders-requested'),
    );
    expect(log.entries).toHaveLength(1);
  });

  test('unknown accounts are 404 and bad names 400, writing nothing', async () => {
    const { app, requestsDir } = setup({ seed });
    expect((await post(app, '/api/accounts/nope/folder-request')).status).toBe(
      404,
    );
    for (const name of ['a%2Fb', '%2E%2E%2Fx', 'a%20b', 'a%00', 'a%5Cb']) {
      expect(
        (await post(app, `/api/accounts/${name}/folder-request`)).status,
      ).toBe(400);
    }
    expect(existsSync(requestsDir)).toBe(false);
  });

  test('the origin check still applies', async () => {
    const { app } = setup({ seed });
    const res = await post(
      app,
      'http://dash.test/api/accounts/a/folder-request',
      {
        origin: 'http://evil.test',
      },
    );
    expect(res.status).toBe(403);
  });

  test('a failing audit append leaves no marker', async () => {
    const { app, requestsDir, auditPath } = setup({ seed });
    chmodSync(auditPath, 0o400);
    const original = console.error;
    console.error = () => {};
    const res = await post(app, '/api/accounts/a/folder-request');
    console.error = original;
    expect(res.status).toBe(500);
    expect(existsSync(requestsDir)).toBe(false);
  });

  test('GET /api/accounts shows the pending request; the version changes with it', async () => {
    const { app, send, requestsDir } = setup({ seed });
    const version = async () =>
      (await json(await send('GET', '/api/version'))).version;
    const before = await version();
    const { at } = await json(
      await post(app, '/api/accounts/a/folder-request'),
    );
    const accounts = await json(await send('GET', '/api/accounts'));
    expect(accounts.accounts[0].folderRequest).toEqual({ at });
    const during = await version();
    expect(during).not.toBe(before);
    rmSync(join(requestsDir, 'create-folders.a'));
    expect(await version()).not.toBe(during);
    const gone = await json(await send('GET', '/api/accounts'));
    expect(gone.accounts[0]).not.toHaveProperty('folderRequest');
  });
});
