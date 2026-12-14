import { describe, expect, it } from 'vitest';
import type { MessageRow, RuleView } from '../../../src/dashboard.ts';
import {
  authText,
  messageTime,
  outcome,
  reasonLabel,
  reasonParts,
} from './message-row.ts';

const row = (fields: Partial<MessageRow>): MessageRow => ({
  id: 5,
  at: '2026-12-14T09:00:00Z',
  account: 'main',
  uid: 1,
  from: 'a@example.com',
  folder: 'newsletter',
  status: 'moved',
  ...fields,
});

const rule: RuleView = {
  id: 'r1',
  match: { from: 'a@example.com', subject_regex: 'sale' },
  requireAuth: true,
  action: 'newsletter',
  file: 'manual.yaml',
  scope: 'personal',
  source: 'personal/manual.yaml',
  editable: true,
};
const reason = {
  kind: 'rule',
  ruleId: 'r1',
  source: 'personal/manual.yaml',
};

describe('messageTime', () => {
  it('prefers the mail date and says which time it is', () => {
    expect(messageTime(row({ date: '2026-12-13T08:00:00Z' }))).toEqual({
      iso: '2026-12-13T08:00:00Z',
      kind: 'mail date',
    });
  });

  it('falls back to the sorting time', () => {
    expect(messageTime(row({}))).toEqual({
      iso: '2026-12-14T09:00:00Z',
      kind: 'sorted at',
    });
  });
});

describe('reasonParts', () => {
  it('names the rule and what it matches on', () => {
    const ref = { id: 'r1', source: 'personal/manual.yaml' };
    expect(reasonParts(row({ reason }), rule)).toEqual([
      'Matched your rule ',
      ref,
      ': from a@example.com, subject ~ sale.',
    ]);
  });

  it('calls a community rule by its scope', () => {
    const community = { ...rule, scope: 'community' as const };
    expect(reasonParts(row({ reason }), community)[0]).toBe(
      'Matched the community rule ',
    );
  });

  it('admits a rule that is gone', () => {
    expect(reasonParts(row({ reason }), undefined)).toEqual([
      'Matched the rule ',
      { id: 'r1', source: 'personal/manual.yaml' },
      ', which no longer exists.',
    ]);
  });

  it('explains the other reasons in a sentence', () => {
    const say = (r: Record<string, unknown>) =>
      reasonParts(row({ reason: r }), undefined);
    expect(say({ kind: 'default' })).toEqual([
      'No rule matched, so it went to the default folder.',
    ]);
    expect(say({ kind: 'forged-brand', brand: 'Acme' })).toEqual([
      'It claims to come from Acme but did not pass authentication.',
    ]);
    expect(say({ kind: 'display-name-address', address: 'a@b.c' })).toEqual([
      'The display name shows another address (a@b.c).',
    ]);
    expect(say({ kind: 'display-name-brand', brand: 'Acme' })).toEqual([
      'The display name uses the brand Acme, but the sender is not Acme.',
    ]);
    expect(reasonParts(row({}), undefined)).toEqual([
      'The reason was not recorded.',
    ]);
  });

  it('explains mail from a sender you wrote to', () => {
    expect(
      reasonParts(row({ reason: { kind: 'replied' } }), undefined),
    ).toEqual([
      'It stays in the Inbox because you have written to this sender.',
    ]);
  });

  it('shows an unknown reason by its kind', () => {
    expect(
      reasonParts(row({ reason: { kind: 'llm-guess' } }), undefined),
    ).toEqual(['Reason recorded as "llm-guess".']);
  });
});

describe('reasonLabel', () => {
  it('is the rule id for a rule, else the kind', () => {
    expect(reasonLabel(row({ reason }))).toBe('r1');
    expect(reasonLabel(row({ reason: { kind: 'replied' } }))).toBe('replied');
    expect(reasonLabel(row({ reason: { kind: 'llm-guess' } }))).toBe(
      'llm-guess',
    );
    expect(reasonLabel(row({}))).toBe('');
  });
});

describe('outcome', () => {
  it('says what happened to the mail', () => {
    expect(outcome(row({}))).toBe('Moved to newsletter.');
    expect(outcome(row({ status: 'kept', folder: 'inbox' }))).toBe(
      'Kept in the inbox.',
    );
    expect(outcome(row({ status: 'failed', error: 'no such folder' }))).toBe(
      'The move to newsletter failed: no such folder.',
    );
    expect(outcome(row({ status: 'dry-run' }))).toBe(
      'Dry run: nothing was moved.',
    );
    expect(outcome(row({ status: 'pending' }))).toBe(
      'The move is not recorded yet.',
    );
  });
});

describe('authText', () => {
  it('lists the verdict', () => {
    expect(
      authText({
        dkim: 'pass',
        spf: 'fail',
        dmarc: 'none',
        aligned_domain: 'example.com',
      }),
    ).toBe('dkim pass, spf fail, dmarc none, aligned domain example.com');
    expect(authText({ dkim: 'pass', aligned_domain: null })).toBe(
      'dkim pass, aligned domain none',
    );
  });

  it('says when nothing was recorded', () => {
    expect(authText(undefined)).toBe('not recorded');
  });
});
