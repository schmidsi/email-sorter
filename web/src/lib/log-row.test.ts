import { describe, expect, it } from 'vitest';
import type { LogEntry } from '../../../src/dashboard.ts';
import { toRow } from './log-row.ts';

const at = '2026-12-14T09:30:15.000Z';
const entry = (fields: Record<string, unknown>, line = 3): LogEntry => ({
  line,
  entry: { at, ...fields },
});

describe('toRow', () => {
  it('shows a decision with the rule that matched', () => {
    const row = toRow(
      entry({
        event: 'decision',
        account: 'main',
        from: 'news@example.com',
        subject: 'Hello',
        folder: 'newsletter',
        reason: { kind: 'rule', ruleId: 'r1', source: 'personal/manual.yaml' },
        auth: { dkim: 'pass', spf: 'pass', dmarc: 'pass', aligned_domain: 'x' },
      }),
    );
    expect(row).toMatchObject({
      line: 3,
      time: '2026-12-14 09:30',
      event: 'decision',
      account: 'main',
      sender: 'news@example.com',
      subject: 'Hello',
      folder: 'newsletter',
      reason: 'rule r1',
      rule: { id: 'r1', source: 'personal/manual.yaml' },
      auth: { dkim: 'pass', aligned_domain: 'x' },
    });
  });

  it('copes with an old decision without subject and auth', () => {
    const row = toRow(
      entry({ event: 'decision', from: 'a@example.com', folder: 'inbox' }),
    );
    expect(row).toMatchObject({ subject: '', reason: '', folder: 'inbox' });
    expect(row.auth).toBeUndefined();
    expect(row.rule).toBeUndefined();
  });

  it('words the non-rule reasons', () => {
    const reason = (r: object) =>
      toRow(entry({ event: 'decision', reason: r })).reason;
    expect(reason({ kind: 'default' })).toBe('default');
    expect(reason({ kind: 'forged-brand', brand: 'Acme' })).toBe(
      'forged brand Acme',
    );
    expect(reason({ kind: 'display-name-brand', brand: 'Acme' })).toBe(
      'display name claims Acme',
    );
    expect(reason({ kind: 'display-name-address', address: 'a@b.c' })).toBe(
      'display name shows a@b.c',
    );
  });

  it('links a user-move to the rule it taught', () => {
    const row = toRow(
      entry({
        event: 'user-move',
        from: 'a@example.com',
        from_folder: 'inbox',
        folder: 'spam',
        rule: 'learned-1',
      }),
    );
    expect(row.reason).toBe('moved from inbox, rule learned-1');
    expect(row.rule).toEqual({ id: 'learned-1' });
  });

  it('links rule events to their personal file', () => {
    const row = toRow(
      entry({ event: 'rule-deleted', file: 'manual.yaml', id: 'r9' }),
    );
    expect(row.rule).toEqual({ id: 'r9', source: 'personal/manual.yaml' });
    expect(row.reason).toBe('manual.yaml: rule r9');
    expect(
      toRow(
        entry({
          event: 'rule-updated',
          file: 'manual.yaml',
          from_file: 'learned.yaml',
          id: 'r9',
        }),
      ).reason,
    ).toBe('manual.yaml: rule r9 (moved from learned.yaml)');
  });

  it('explains failures and chain breaks', () => {
    expect(
      toRow(entry({ event: 'move-failed', error: 'no such folder' })).reason,
    ).toBe('no such folder');
    expect(
      toRow(entry({ event: 'chain-break', broken_line: 7, error: 'bad' }))
        .reason,
    ).toBe('line 7: bad');
  });

  it('words warnings and runs', () => {
    expect(
      toRow(entry({ event: 'warning', warning: 'no-folder', message: 'gone' }))
        .reason,
    ).toBe('no-folder: gone');
    expect(
      toRow(entry({ event: 'run-started', live: false, account: 'a' })).reason,
    ).toBe('dry run');
    expect(
      toRow(entry({ event: 'run-started', live: true, account: 'a' })).reason,
    ).toBe('live run');
    expect(toRow(entry({ event: 'run-finished', failures: 2 })).reason).toBe(
      '2 failures',
    );
  });

  it('words replied and folder request events, and unknown reasons', () => {
    expect(toRow(entry({ event: 'replied', to: 'a@example.com' })).reason).toBe(
      'to a@example.com',
    );
    expect(toRow(entry({ event: 'folders-requested' })).reason).toBe(
      'requested from the dashboard',
    );
    expect(
      toRow(entry({ event: 'decision', reason: { kind: 'llm-guess' } })).reason,
    ).toBe('llm-guess');
  });
});
