import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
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
  return { app, send, personalDir, auditPath, root };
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
