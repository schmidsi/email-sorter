import { describe, expect, test } from 'vitest';
import {
  findMatchingRule,
  parseRules,
  RuleParseError,
  selectLanguages,
} from '../src/rules.ts';
import { authenticated, message, unauthenticated } from './fixtures.ts';

describe('parseRules', () => {
  test('parses a rule with defaults', () => {
    const rules = parseRules(
      `
- id: r1
  match:
    from: News@Example.com
  action: newsletter
`,
      'personal',
    );
    expect(rules).toEqual([
      {
        id: 'r1',
        match: { from: 'news@example.com' },
        requireAuth: true,
        action: 'newsletter',
        source: 'personal',
      },
    ]);
  });

  test('keeps require_auth: false and all match keys', () => {
    const [rule] = parseRules(
      `
- id: r2
  match:
    from_domain: Example.COM
    list_id: Weekly.Example.com
    subject_regex: "^Your receipt"
    require_auth: false
  action: papertrail
`,
      'community:shops',
    );
    expect(rule).toEqual({
      id: 'r2',
      match: {
        from_domain: 'example.com',
        list_id: 'weekly.example.com',
        subject_regex: '^Your receipt',
      },
      requireAuth: false,
      action: 'papertrail',
      source: 'community:shops',
    });
  });

  test('an empty file has no rules', () => {
    expect(parseRules('', 'personal')).toEqual([]);
  });

  test.for<[string, string]>([
    ['not a list', 'id: r1'],
    ['missing id', '- match: { from: a@b.c }\n  action: inbox'],
    ['unknown action', '- id: r1\n  match: { from: a@b.c }\n  action: archive'],
    ['empty match', '- id: r1\n  match: {}\n  action: inbox'],
    ['unknown match key', '- id: r1\n  match: { to: a@b.c }\n  action: inbox'],
    [
      'invalid regex',
      '- id: r1\n  match: { subject_regex: "(" }\n  action: inbox',
    ],
    [
      'duplicate id',
      '- id: r1\n  match: { from: a@b.c }\n  action: inbox\n- id: r1\n  match: { from: x@y.z }\n  action: spam',
    ],
  ])('rejects %s', ([, text]) => {
    expect(() => parseRules(text, 'personal')).toThrow(RuleParseError);
  });
});

describe('findMatchingRule', () => {
  const rules = parseRules(
    `
- id: domain
  match: { from_domain: shop.com }
  action: notifications
- id: sender
  match: { from: orders@shop.com }
  action: papertrail
- id: sender-and-list
  match: { from: orders@shop.com, list_id: deals.shop.com }
  action: newsletter
- id: subject
  match: { from_domain: bank.com, subject_regex: "statement" }
  action: papertrail
- id: unauthenticated-ok
  match: { from: legacy@old.org, require_auth: false }
  action: ignore
`,
    'personal',
  );

  test('matches by sender address', () => {
    const msg = message({ from: 'orders@shop.com' });
    expect(findMatchingRule(rules, msg, authenticated('shop.com'))?.id).toBe(
      'sender',
    );
  });

  test('sender + list_id beats sender', () => {
    const msg = message({
      from: 'orders@shop.com',
      headers: { 'list-id': ['Shop deals <deals.shop.com>'] },
    });
    expect(findMatchingRule(rules, msg, authenticated('shop.com'))?.id).toBe(
      'sender-and-list',
    );
  });

  test('domain rule matches other senders and subdomains', () => {
    expect(
      findMatchingRule(
        rules,
        message({ from: 'info@shop.com' }),
        authenticated('shop.com'),
      )?.id,
    ).toBe('domain');
    expect(
      findMatchingRule(
        rules,
        message({ from: 'a@mail.shop.com' }),
        authenticated('shop.com'),
      )?.id,
    ).toBe('domain');
  });

  test('domain rule does not match a lookalike domain', () => {
    expect(
      findMatchingRule(
        rules,
        message({ from: 'a@evilshop.com' }),
        authenticated('evilshop.com'),
      ),
    ).toBeUndefined();
  });

  test('subject regex (case-insensitive) must match too', () => {
    const auth = authenticated('bank.com');
    expect(
      findMatchingRule(
        rules,
        message({ from: 'x@bank.com', subject: 'Your Statement' }),
        auth,
      )?.id,
    ).toBe('subject');
    expect(
      findMatchingRule(
        rules,
        message({ from: 'x@bank.com', subject: 'Hi' }),
        auth,
      ),
    ).toBeUndefined();
  });

  test('rules requiring auth do not match unauthenticated mail', () => {
    expect(
      findMatchingRule(
        rules,
        message({ from: 'orders@shop.com' }),
        unauthenticated,
      ),
    ).toBeUndefined();
  });

  test('alignment must be for the From domain', () => {
    expect(
      findMatchingRule(
        rules,
        message({ from: 'orders@shop.com' }),
        authenticated('attacker.com'),
      ),
    ).toBeUndefined();
  });

  test('require_auth: false matches unauthenticated mail', () => {
    expect(
      findMatchingRule(
        rules,
        message({ from: 'legacy@old.org' }),
        unauthenticated,
      )?.id,
    ).toBe('unauthenticated-ok');
  });

  test('no rule matches an unknown sender', () => {
    expect(
      findMatchingRule(
        rules,
        message({ from: 'friend@home.net' }),
        authenticated('home.net'),
      ),
    ).toBeUndefined();
  });
});

describe('pattern conditions', () => {
  const rules = parseRules(
    `
- id: receipts
  match: { subject_regex: "\\\\breceipt\\\\b" }
  action: papertrail
- id: noreply
  match: { from_regex: "^no-?reply@" }
  action: notifications
- id: bulk
  match:
    headers:
      List-Unsubscribe: "."
      precedence: "^(bulk|list)$"
  action: newsletter
- id: shop
  match: { from_domain: shop.com }
  action: ignore
`,
    'community:defaults',
  );
  const auth = authenticated('example.com');

  test('parses from_regex and headers (header names lowercased)', () => {
    expect(rules[1]?.match).toEqual({ from_regex: '^no-?reply@' });
    expect(rules[2]?.match).toEqual({
      headers: { 'list-unsubscribe': '.', precedence: '^(bulk|list)$' },
    });
  });

  test('from_regex matches the whole address, ignoring case', () => {
    expect(
      findMatchingRule(rules, message({ from: 'NoReply@example.com' }), auth)
        ?.id,
    ).toBe('noreply');
    expect(
      findMatchingRule(
        rules,
        message({ from: 'jane.noreply@example.com' }),
        auth,
      ),
    ).toBeUndefined();
  });

  test('every listed header must be present and match', () => {
    const both = { 'list-unsubscribe': ['<https://x>'], precedence: ['Bulk'] };
    expect(findMatchingRule(rules, message({ headers: both }), auth)?.id).toBe(
      'bulk',
    );
    const onlyOne = { 'list-unsubscribe': ['<https://x>'] };
    expect(
      findMatchingRule(rules, message({ headers: onlyOne }), auth),
    ).toBeUndefined();
  });

  test('pattern conditions do not rank: the earlier rule wins', () => {
    const msg = message({
      from: 'noreply@example.com',
      subject: 'Your receipt',
    });
    expect(findMatchingRule(rules, msg, auth)?.id).toBe('receipts');
  });

  test('identity conditions still beat pattern rules', () => {
    const msg = message({ from: 'noreply@shop.com', subject: 'Your receipt' });
    expect(findMatchingRule(rules, msg, authenticated('shop.com'))?.id).toBe(
      'shop',
    );
  });

  test.for<[string, string]>([
    [
      'invalid from_regex',
      '- id: r\n  match: { from_regex: "[" }\n  action: inbox',
    ],
    [
      'headers not a mapping',
      '- id: r\n  match: { headers: [a] }\n  action: inbox',
    ],
    ['empty headers', '- id: r\n  match: { headers: {} }\n  action: inbox'],
    [
      'invalid header regex',
      '- id: r\n  match: { headers: { x: "(" } }\n  action: inbox',
    ],
  ])('rejects %s', ([, text]) => {
    expect(() => parseRules(text, 'personal')).toThrow(RuleParseError);
  });
});

describe('languages', () => {
  const rules = parseRules(
    `
- id: any
  match: { subject_regex: "receipt" }
  action: papertrail
- id: de
  language: DE
  match: { subject_regex: "rechnung" }
  action: papertrail
- id: fr
  language: fr
  match: { subject_regex: "facture" }
  action: papertrail
`,
    'community:defaults',
  );

  test('parses an optional language code', () => {
    expect(rules.map((rule) => rule.language)).toEqual([undefined, 'de', 'fr']);
  });

  test('selectLanguages keeps untagged rules and the chosen languages', () => {
    expect(selectLanguages(rules, ['en', 'de']).map((rule) => rule.id)).toEqual(
      ['any', 'de'],
    );
  });

  test('rejects a language that is not a two-letter code', () => {
    expect(() =>
      parseRules(
        '- id: r\n  language: german\n  match: { from: a@b.c }\n  action: inbox',
        'x',
      ),
    ).toThrow(RuleParseError);
  });
});
