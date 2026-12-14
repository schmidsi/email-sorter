import { describe, expect, it } from 'vitest';
import type { RuleView } from '../../../src/dashboard.ts';
import {
  emptyForm,
  findRule,
  formOf,
  matchSummary,
  toInput,
  type RuleForm,
} from './rules.ts';

const view = (fields: Partial<RuleView> & { id: string }): RuleView => ({
  match: { from: 'a@example.com' },
  requireAuth: true,
  action: 'inbox',
  file: 'manual.yaml',
  scope: 'personal',
  source: 'personal/manual.yaml',
  editable: true,
  ...fields,
});

describe('matchSummary', () => {
  it('lists every condition on one line', () => {
    expect(
      matchSummary({
        from: 'a@example.com',
        from_domain: 'example.com',
        list_id: 'news.example.com',
        from_regex: '^x',
        subject_regex: 'sale',
        headers: { 'x-a': 'one', 'x-b': 'two' },
      }),
    ).toEqual([
      'from a@example.com',
      'domain example.com',
      'list-id news.example.com',
      'from ~ ^x',
      'subject ~ sale',
      'x-a ~ one',
      'x-b ~ two',
    ]);
  });

  it('is empty for an empty match', () => {
    expect(matchSummary({})).toEqual([]);
  });
});

describe('findRule', () => {
  const rules = [
    view({ id: 'r1', file: 'learned.yaml', source: 'personal/learned.yaml' }),
    view({ id: 'r1' }),
    view({ id: 'c1', scope: 'community', source: 'community/defaults.yaml' }),
  ];

  it('matches source and id', () => {
    expect(findRule(rules, { id: 'r1', source: 'personal/manual.yaml' })).toBe(
      rules[1],
    );
    expect(
      findRule(rules, { id: 'c1', source: 'community/defaults.yaml' }),
    ).toBe(rules[2]);
  });

  it('finds nothing for a deleted rule', () => {
    expect(findRule(rules, { id: 'r1', source: 'personal/gone.yaml' })).toBe(
      undefined,
    );
    expect(findRule(rules, { id: 'zzz' })).toBe(undefined);
  });

  it('prefers a learned rule when only the id is known', () => {
    expect(findRule(rules, { id: 'r1' })).toBe(rules[0]);
  });
});

describe('rule form', () => {
  it('starts with auth required and a blank header row', () => {
    expect(emptyForm.requireAuth).toBe(true);
    expect(emptyForm.headers).toEqual([{ name: '', value: '' }]);
  });

  it('turns a rule into a form and back', () => {
    const rule = view({
      id: 'r1',
      match: {
        from: 'a@example.com',
        subject_regex: 'x',
        headers: { 'x-a': 'one', 'x-b': 'two' },
      },
      requireAuth: false,
      action: 'spam',
      language: 'de',
    });
    const form = formOf(rule);
    expect(form.headers).toEqual([
      { name: 'x-a', value: 'one' },
      { name: 'x-b', value: 'two' },
    ]);
    expect(toInput(form)).toEqual({
      id: 'r1',
      match: {
        from: 'a@example.com',
        subject_regex: 'x',
        headers: { 'x-a': 'one', 'x-b': 'two' },
      },
      requireAuth: false,
      action: 'spam',
      language: 'de',
    });
  });

  it('drops blank fields and blank header rows', () => {
    const form: RuleForm = {
      ...emptyForm,
      id: ' r2 ',
      from_domain: ' Example.com ',
      list_id: '  ',
      language: '',
      action: 'newsletter',
    };
    expect(toInput(form)).toEqual({
      id: 'r2',
      match: { from_domain: 'Example.com' },
      requireAuth: true,
      action: 'newsletter',
    });
  });
});
