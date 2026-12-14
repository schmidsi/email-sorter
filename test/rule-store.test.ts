import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AuditLog, verifyChain } from '../src/audit.ts';
import {
  RuleStore,
  RuleStoreError,
  type RuleInput,
} from '../src/rule-store.ts';

const at = new Date('2026-12-14T09:00:00Z');

const MANUAL = `# My hand-written rules.
- id: bank
  # keep this comment
  match:
    from_domain: bank.example.com
  action: papertrail

# Newsletters I like.
- id: news
  match:
    from: news@example.org
  action: newsletter
`;

const LEARNED = `# Learned from your moves. Edit or delete freely.
- id: learned-shop
  match:
    from: shop@example.net
    require_auth: true
  action: notifications
  learned: 2026-12-01T10:00:00.000Z
- id: learned-other
  match:
    from: other@example.net
  action: ignore
  learned: 2026-12-02T10:00:00.000Z
`;

const COMMUNITY = `- id: community-receipts
  language: en
  match:
    subject_regex: receipt
  action: papertrail
`;

function setup(files: { manual?: string; learned?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'rule-store-'));
  const personalDir = join(root, 'personal');
  const communityDir = join(root, 'community');
  mkdirSync(personalDir);
  mkdirSync(communityDir);
  if (files.manual)
    writeFileSync(join(personalDir, 'manual.yaml'), files.manual);
  if (files.learned)
    writeFileSync(join(personalDir, 'learned.yaml'), files.learned);
  writeFileSync(join(communityDir, 'defaults.yaml'), COMMUNITY);
  const auditPath = join(root, 'audit.jsonl');
  const store = new RuleStore({
    personalDir,
    communityDir,
    audit: AuditLog.open(auditPath),
    now: () => at,
  });
  const read = (file: string) => readFileSync(join(personalDir, file), 'utf8');
  const audit = () =>
    existsSync(auditPath)
      ? readFileSync(auditPath, 'utf8')
          .trimEnd()
          .split('\n')
          .map((l) => JSON.parse(l))
      : [];
  return { store, read, audit, personalDir, auditPath };
}

const input: RuleInput = {
  id: 'new-rule',
  match: { from: 'a@example.com' },
  action: 'newsletter',
};

describe('RuleStore.list', () => {
  test('lists personal and community rules with their metadata', () => {
    const { store } = setup({ manual: MANUAL, learned: LEARNED });
    const rules = store.list();
    expect(rules.map((r) => [r.source, r.id, r.editable])).toEqual([
      ['personal/learned.yaml', 'learned-shop', true],
      ['personal/learned.yaml', 'learned-other', true],
      ['personal/manual.yaml', 'bank', true],
      ['personal/manual.yaml', 'news', true],
      ['community/defaults.yaml', 'community-receipts', false],
    ]);
    expect(rules[0]).toEqual({
      file: 'learned.yaml',
      scope: 'personal',
      source: 'personal/learned.yaml',
      editable: true,
      id: 'learned-shop',
      match: { from: 'shop@example.net' },
      requireAuth: true,
      action: 'notifications',
      learned: '2026-12-01T10:00:00.000Z',
    });
    expect(rules[2]).not.toHaveProperty('learned');
    expect(rules[4]).toMatchObject({ scope: 'community', language: 'en' });
  });

  test('works when the directories do not exist', () => {
    const store = new RuleStore({
      personalDir: '/nonexistent/p',
      communityDir: '/nonexistent/c',
      audit: AuditLog.open(
        join(mkdtempSync(join(tmpdir(), 'rule-store-')), 'a.jsonl'),
      ),
    });
    expect(store.list()).toEqual([]);
  });
});

describe('RuleStore.create', () => {
  test('creates manual.yaml for the first rule and audits it', () => {
    const { store, read, audit } = setup();
    const view = store.create(input);
    expect(view).toMatchObject({
      file: 'manual.yaml',
      id: 'new-rule',
      editable: true,
      requireAuth: true,
    });
    expect(read('manual.yaml')).toContain('id: new-rule');
    expect(audit()).toEqual([
      expect.objectContaining({
        event: 'rule-created',
        at: at.toISOString(),
        file: 'manual.yaml',
        id: 'new-rule',
        after: {
          id: 'new-rule',
          match: { from: 'a@example.com' },
          requireAuth: true,
          action: 'newsletter',
        },
      }),
    ]);
  });

  test('keeps the comments of manual.yaml', () => {
    const { store, read } = setup({ manual: MANUAL });
    store.create({ ...input, requireAuth: false, language: 'DE' });
    const text = read('manual.yaml');
    expect(text.startsWith(MANUAL)).toBe(true);
    expect(store.list().find((r) => r.id === 'new-rule')).toMatchObject({
      requireAuth: false,
      language: 'de',
    });
  });

  test('rejects what parseRules rejects, and writes and audits nothing', () => {
    const { store, read, audit } = setup({ manual: MANUAL });
    const bad: unknown[] = [
      { ...input, action: 'archive' },
      { ...input, match: { subject_regex: '(' } },
      { ...input, match: {} },
      { ...input, match: { bogus: 'x' } },
      { ...input, id: 'bank' },
      { ...input, id: '' },
      { ...input, requireAuth: 'yes' },
      null,
      'text',
    ];
    for (const rule of bad)
      expect(() => store.create(rule as RuleInput)).toThrow(RuleStoreError);
    expect(read('manual.yaml')).toBe(MANUAL);
    expect(audit()).toEqual([]);
  });

  test('accepts ids with odd characters', () => {
    const { store } = setup();
    store.create({ ...input, id: 'a/b c%d#e?f: "g"' });
    expect(store.list()[0]!.id).toBe('a/b c%d#e?f: "g"');
  });
});

describe('RuleStore.update', () => {
  test('edits a manual rule in place, keeping the comments', () => {
    const { store, read, audit } = setup({ manual: MANUAL });
    store.update('manual.yaml', 'bank', {
      id: 'bank',
      match: { from_domain: 'bank.example.com', subject_regex: 'statement' },
      action: 'papertrail',
    });
    const text = read('manual.yaml');
    expect(text).toContain('# My hand-written rules.');
    expect(text).toContain('# keep this comment');
    expect(text).toContain('# Newsletters I like.');
    expect(text).toContain('subject_regex: statement');
    expect(text.indexOf('id: bank')).toBeLessThan(text.indexOf('id: news'));
    const [entry] = audit();
    expect(entry).toMatchObject({
      event: 'rule-updated',
      file: 'manual.yaml',
      id: 'bank',
      before: { id: 'bank', match: { from_domain: 'bank.example.com' } },
      after: { match: { subject_regex: 'statement' } },
    });
  });

  test('can rename the id and drop the language', () => {
    const { store, read } = setup({
      manual:
        '- id: x\n  language: de\n  match:\n    from: x@example.com\n  action: ignore\n',
    });
    store.update('manual.yaml', 'x', {
      id: 'y',
      match: { from: 'x@example.com' },
      action: 'ignore',
    });
    expect(read('manual.yaml')).not.toContain('language');
    expect(store.list()[0]!.id).toBe('y');
  });

  test('moves an edited learned rule to manual.yaml', () => {
    const { store, read, audit } = setup({ manual: MANUAL, learned: LEARNED });
    const view = store.update('learned.yaml', 'learned-shop', {
      id: 'learned-shop',
      match: { from: 'shop@example.net' },
      action: 'newsletter',
    });
    expect(view.file).toBe('manual.yaml');
    expect(view).not.toHaveProperty('learned');
    expect(read('learned.yaml')).not.toContain('learned-shop');
    expect(read('learned.yaml')).toContain('# Learned from your moves.');
    expect(read('learned.yaml')).toContain('learned-other');
    expect(read('manual.yaml')).toContain('# My hand-written rules.');
    expect(audit()[0]).toMatchObject({
      event: 'rule-updated',
      file: 'manual.yaml',
      from_file: 'learned.yaml',
      id: 'learned-shop',
      before: { action: 'notifications', learned: '2026-12-01T10:00:00.000Z' },
      after: { action: 'newsletter' },
    });
  });

  test('a clash in manual.yaml rejects the move and changes nothing', () => {
    const { store, read, audit } = setup({
      manual:
        '- id: same\n  match:\n    from: a@example.com\n  action: ignore\n',
      learned:
        '- id: same\n  match:\n    from: b@example.com\n  action: ignore\n',
    });
    const before = [read('manual.yaml'), read('learned.yaml')];
    expect(() =>
      store.update('learned.yaml', 'same', {
        id: 'same',
        match: { from: 'b@example.com' },
        action: 'spam',
      }),
    ).toThrow(RuleStoreError);
    expect([read('manual.yaml'), read('learned.yaml')]).toEqual(before);
    expect(audit()).toEqual([]);
  });

  test('rejects invalid input and unknown rules', () => {
    const { store, read } = setup({ manual: MANUAL });
    expect(() =>
      store.update('manual.yaml', 'bank', {
        ...input,
        action: 'archive' as never,
      }),
    ).toThrow(expect.objectContaining({ kind: 'invalid' }));
    expect(read('manual.yaml')).toBe(MANUAL);
    expect(() => store.update('manual.yaml', 'nope', input)).toThrow(
      expect.objectContaining({ kind: 'not-found' }),
    );
    expect(() => store.update('missing.yaml', 'bank', input)).toThrow(
      expect.objectContaining({ kind: 'not-found' }),
    );
  });

  test('community rules cannot be edited', () => {
    const { store } = setup();
    expect(() =>
      store.update('defaults.yaml', 'community-receipts', input),
    ).toThrow(expect.objectContaining({ kind: 'not-found' }));
  });
});

describe('RuleStore.delete', () => {
  test('removes the rule, keeps the comments, audits the old rule', () => {
    const { store, read, audit } = setup({ manual: MANUAL });
    store.delete('manual.yaml', 'bank');
    const text = read('manual.yaml');
    expect(text).not.toContain('id: bank');
    expect(text).toContain('# Newsletters I like.');
    expect(audit()).toEqual([
      expect.objectContaining({
        event: 'rule-deleted',
        file: 'manual.yaml',
        id: 'bank',
        before: expect.objectContaining({ id: 'bank', action: 'papertrail' }),
      }),
    ]);
  });

  test('deleting the last rule leaves a valid file', () => {
    const { store, read } = setup({ learned: LEARNED });
    store.delete('learned.yaml', 'learned-shop');
    store.delete('learned.yaml', 'learned-other');
    expect(read('learned.yaml')).toContain('# Learned from your moves.');
    expect(store.list().filter((r) => r.scope === 'personal')).toEqual([]);
  });

  test('unknown rules are not found', () => {
    const { store } = setup({ manual: MANUAL });
    expect(() => store.delete('manual.yaml', 'nope')).toThrow(
      expect.objectContaining({ kind: 'not-found' }),
    );
  });
});

describe('file names', () => {
  test('anything but a plain *.yaml basename is rejected', () => {
    const { store, personalDir } = setup({ manual: MANUAL });
    writeFileSync(join(personalDir, '..', 'outside.yaml'), '[]');
    for (const file of [
      '../outside.yaml',
      '../community/defaults.yaml',
      'a/b.yaml',
      '..\\x.yaml',
      'manual.txt',
      '.yaml',
      '',
      'x\0.yaml',
      '/etc/passwd',
    ]) {
      expect(() => store.update(file, 'bank', input)).toThrow(
        expect.objectContaining({ kind: 'invalid' }),
      );
      expect(() => store.delete(file, 'bank')).toThrow(
        expect.objectContaining({ kind: 'invalid' }),
      );
    }
  });
});

describe('audit chain', () => {
  test('a sequence of changes leaves a valid chain', () => {
    const { store, auditPath } = setup({ manual: MANUAL });
    store.create(input);
    store.update('manual.yaml', 'new-rule', { ...input, action: 'ignore' });
    store.delete('manual.yaml', 'new-rule');
    const lines = readFileSync(auditPath, 'utf8').trimEnd().split('\n');
    expect(lines).toHaveLength(3);
    expect(verifyChain(lines).breaks).toEqual([]);
  });
});

describe('audit before write', () => {
  test('a failing audit append leaves the rule files untouched', () => {
    const { store, read, personalDir, auditPath } = setup({
      manual: MANUAL,
      learned: LEARNED,
    });
    const failing = new RuleStore({
      personalDir,
      communityDir: personalDir,
      audit: {
        append: () => {
          throw new Error('audit is locked');
        },
      } as unknown as AuditLog,
    });
    const before = [read('manual.yaml'), read('learned.yaml')];
    const changes = [
      () => failing.create(input),
      () => failing.update('manual.yaml', 'bank', { ...input, id: 'bank' }),
      () => failing.update('learned.yaml', 'learned-shop', input),
      () => failing.delete('manual.yaml', 'bank'),
    ];
    for (const change of changes) expect(change).toThrow('audit is locked');
    expect([read('manual.yaml'), read('learned.yaml')]).toEqual(before);
    expect(existsSync(`${personalDir}/manual.yaml.tmp`)).toBe(false);
    expect(store.list().length).toBeGreaterThan(0);
    expect(existsSync(auditPath)).toBe(false);
  });
});
