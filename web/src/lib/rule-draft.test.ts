import { describe, expect, it } from 'vitest';
import type { RulePreview, RuleView } from '../../../src/dashboard.ts';
import { emptyForm } from './rules.ts';
import {
  overrideForm,
  previewLines,
  senderForm,
  suggestId,
  switchMatch,
} from './rule-draft.ts';

describe('suggestId', () => {
  it('is readable and derived from the sender', () => {
    expect(suggestId('News@Mail.Example.com', [])).toBe(
      'news-mail-example-com',
    );
    expect(suggestId('example.com', [])).toBe('example-com');
  });

  it('stays unique among existing ids', () => {
    expect(suggestId('a@example.com', ['a-example-com'])).toBe(
      'a-example-com-2',
    );
    expect(
      suggestId('a@example.com', ['a-example-com', 'a-example-com-2']),
    ).toBe('a-example-com-3');
  });

  it('cleans odd characters and never returns nothing', () => {
    expect(suggestId('a+tag@example.com', [])).toBe('a-tag-example-com');
    expect(suggestId('', [])).toBe('rule');
  });
});

describe('senderForm', () => {
  it('matches the exact address and keeps the folder', () => {
    expect(senderForm('a@example.com', 'spam', [], 'address')).toEqual({
      ...emptyForm,
      id: 'a-example-com',
      from: 'a@example.com',
      action: 'spam',
    });
  });

  it('can match the whole domain', () => {
    const form = senderForm('a@mail.example.com', 'inbox', [], 'domain');
    expect(form).toMatchObject({
      id: 'mail-example-com',
      from: '',
      from_domain: 'mail.example.com',
    });
  });
});

describe('switchMatch', () => {
  it('swaps the sender condition and the generated id only', () => {
    const form = {
      ...senderForm('a@example.com', 'spam', [], 'address'),
      subject_regex: 'sale',
    };
    expect(switchMatch(form, 'a@example.com', 'domain', [])).toMatchObject({
      id: 'example-com',
      from: '',
      from_domain: 'example.com',
      subject_regex: 'sale',
      action: 'spam',
    });
  });

  it('keeps an id the user typed', () => {
    const form = {
      ...senderForm('a@example.com', 'spam', [], 'address'),
      id: 'mine',
    };
    expect(switchMatch(form, 'a@example.com', 'domain', []).id).toBe('mine');
  });
});

describe('overrideForm', () => {
  const rule: RuleView = {
    id: 'default-x',
    match: { from_domain: 'example.com' },
    requireAuth: false,
    action: 'newsletter',
    file: 'defaults.yaml',
    scope: 'community',
    source: 'community/defaults.yaml',
    editable: false,
  };

  it('copies the match under a new, unique id', () => {
    expect(overrideForm(rule, ['default-x-mine'])).toMatchObject({
      id: 'default-x-mine-2',
      from_domain: 'example.com',
      requireAuth: false,
      action: 'newsletter',
    });
  });
});

describe('previewLines', () => {
  const preview = (fields: Partial<RulePreview>): RulePreview => ({
    matches: 12,
    considered: 340,
    sameFolder: 4,
    examples: [],
    ignored: [],
    skippedNoAuth: 0,
    evaluable: true,
    ...fields,
  });

  it('counts the matches and those already in the folder', () => {
    expect(previewLines(preview({}), 'newsletter')).toEqual([
      'Would have matched 12 of 340 past messages (4 already went to newsletter).',
    ]);
  });

  it('keeps it short for no matches', () => {
    expect(
      previewLines(preview({ matches: 0, sameFolder: 0 }), 'spam'),
    ).toEqual(['Would not have matched any of 340 past messages.']);
  });

  it('says what the log cannot check', () => {
    const lines = previewLines(
      preview({ ignored: ['list_id', 'headers'], skippedNoAuth: 3 }),
      'spam',
    );
    expect(lines).toContain(
      'The log does not record list_id, headers, so those conditions are not checked.',
    );
    expect(lines).toContain(
      '3 messages without a recorded auth verdict were skipped.',
    );
  });

  it('explains an unevaluable draft', () => {
    expect(
      previewLines(
        preview({ evaluable: false, ignored: ['headers'] }),
        'spam',
      )[0],
    ).toBe(
      'Nothing to check against the log: it only knows sender and subject.',
    );
  });
});
