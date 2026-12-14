import { describe, expect, test } from 'vitest';
import type { MessageRow } from '../src/log-index.ts';
import { previewRule } from '../src/rule-preview.ts';
import { RuleStoreError, type RuleInput } from '../src/rule-store.ts';

const auth = (aligned: string | null) => ({
  dkim: 'pass',
  spf: 'pass',
  dmarc: 'pass',
  aligned_domain: aligned,
});

function row(id: number, extra: Partial<MessageRow> = {}): MessageRow {
  return {
    id,
    at: `2026-12-01T10:00:${String(id).padStart(2, '0')}.000Z`,
    account: 'a',
    uid: id,
    messageId: `<m${id}@example.com>`,
    from: `s${id}@news.example.com`,
    subject: `Hello ${id}`,
    auth: auth('news.example.com'),
    folder: 'inbox',
    status: 'kept',
    ...extra,
  };
}

const draft = (match: RuleInput['match'], extra: Partial<RuleInput> = {}) => ({
  id: 'draft',
  match,
  action: 'newsletter' as const,
  ...extra,
});

describe('previewRule', () => {
  const rows = [
    row(1),
    row(2, { from: 'x@other.example.org', auth: auth('other.example.org') }),
    row(3, { subject: 'Invoice 3' }),
    row(4, { folder: 'newsletter' }),
  ];

  test('counts the past messages the draft would match, newest examples first', () => {
    const preview = previewRule(
      rows,
      draft({ from_domain: 'news.example.com' }),
    );
    expect(preview).toMatchObject({
      matches: 3,
      considered: 4,
      sameFolder: 1,
      ignored: [],
      skippedNoAuth: 0,
      evaluable: true,
    });
    expect(preview.examples.map((e) => e.id)).toEqual([4, 3, 1]);
    expect(preview.examples[0]).toMatchObject({
      from: 's4@news.example.com',
      subject: 'Hello 4',
      folder: 'newsletter',
    });
  });

  test('limits the examples to five', () => {
    const many = Array.from({ length: 9 }, (_, i) => row(i + 1));
    const preview = previewRule(many, draft({ from_domain: 'example.com' }));
    expect(preview.matches).toBe(9);
    expect(preview.examples).toHaveLength(5);
  });

  test('uses the sorter rule matching: subject regex, sender, auth', () => {
    expect(
      previewRule(rows, draft({ subject_regex: '^invoice' })).matches,
    ).toBe(1);
    expect(
      previewRule(rows, draft({ from: 'x@other.example.org' })).matches,
    ).toBe(1);
    const forged = [row(1, { auth: auth(null) })];
    expect(
      previewRule(forged, draft({ from_domain: 'example.com' })).matches,
    ).toBe(0);
    expect(
      previewRule(
        forged,
        draft({ from_domain: 'example.com' }, { requireAuth: false }),
      ).matches,
    ).toBe(1);
  });

  test('rows without an auth verdict are skipped when the draft requires auth', () => {
    const old = [row(1, { auth: undefined } as Partial<MessageRow>)];
    const strict = previewRule(old, draft({ from_domain: 'example.com' }));
    expect(strict).toMatchObject({ matches: 0, skippedNoAuth: 1 });
    expect(
      previewRule(
        old,
        draft({ from_domain: 'example.com' }, { requireAuth: false }),
      ).matches,
    ).toBe(1);
  });

  test('conditions the log cannot check are ignored and named', () => {
    const preview = previewRule(
      rows,
      draft({
        from_domain: 'news.example.com',
        list_id: 'x.example.com',
        headers: { 'x-mailer': 'y' },
      }),
    );
    expect(preview.ignored).toEqual(['list_id', 'headers']);
    expect(preview.matches).toBe(3);
  });

  test('a draft with only ignored conditions matches nothing', () => {
    const preview = previewRule(rows, draft({ list_id: 'x.example.com' }));
    expect(preview).toMatchObject({
      matches: 0,
      evaluable: false,
      ignored: ['list_id'],
    });
  });

  test('counts a message once, by its latest decision', () => {
    const twice = [
      row(1),
      row(2, { messageId: '<m1@example.com>', folder: 'spam' }),
    ];
    const preview = previewRule(twice, draft({ from_domain: 'example.com' }));
    expect(preview).toMatchObject({ considered: 1, matches: 1 });
    expect(preview.examples[0]!.id).toBe(2);
  });

  test('rejects an invalid draft like the rule routes do', () => {
    expect(() => previewRule(rows, draft({ subject_regex: '(' }))).toThrow(
      RuleStoreError,
    );
    expect(() => previewRule(rows, draft({}))).toThrow(RuleStoreError);
    expect(() =>
      previewRule(rows, {
        ...draft({ from: 'a@example.com' }),
        action: 'archive' as never,
      }),
    ).toThrow(RuleStoreError);
  });

  test('a draft without an id is fine', () => {
    const { id: _, ...noId } = draft({ from_domain: 'example.com' });
    expect(previewRule(rows, noId as RuleInput).matches).toBe(4);
  });

  test('writes nothing and does not change the rows', () => {
    const copy = structuredClone(rows);
    previewRule(rows, draft({ from_domain: 'example.com' }));
    expect(rows).toEqual(copy);
  });
});
