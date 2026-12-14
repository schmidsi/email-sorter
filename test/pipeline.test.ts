import { describe, expect, test } from 'vitest';
import { decide, type PipelineContext } from '../src/pipeline.ts';
import { parseRules } from '../src/rules.ts';
import { authenticated, message, unauthenticated } from './fixtures.ts';

const context: PipelineContext = {
  personalRules: parseRules(
    `
- id: p-news
  match: { from: news@shop.com }
  action: ignore
- id: p-apple
  match: { from: no_reply@email.apple.com }
  action: notifications
`,
    'personal',
  ),
  communityRules: parseRules(
    `
- id: c-news
  match: { from: news@shop.com }
  action: newsletter
- id: c-receipts
  match: { from_domain: shop.com }
  action: papertrail
`,
    'community:shops',
  ),
  protectedBrands: ['apple.com', 'paypal.com'],
};

describe('decide', () => {
  test('personal rules beat community rules', () => {
    const decision = decide(
      message({ from: 'news@shop.com' }),
      authenticated('shop.com'),
      context,
    );
    expect(decision).toEqual({
      folder: 'ignore',
      reason: { kind: 'rule', ruleId: 'p-news', source: 'personal' },
    });
  });

  test('community rules apply when no personal rule matches', () => {
    const decision = decide(
      message({ from: 'orders@shop.com' }),
      authenticated('shop.com'),
      context,
    );
    expect(decision).toEqual({
      folder: 'papertrail',
      reason: { kind: 'rule', ruleId: 'c-receipts', source: 'community:shops' },
    });
  });

  test('a community rule matching more specifically does not beat a personal rule', () => {
    const ctx: PipelineContext = {
      ...context,
      personalRules: parseRules(
        '- id: p\n  match: { from_domain: shop.com }\n  action: inbox',
        'personal',
      ),
    };
    expect(
      decide(message({ from: 'news@shop.com' }), authenticated('shop.com'), ctx)
        .folder,
    ).toBe('inbox');
  });

  describe('forged brands', () => {
    test('unauthenticated mail from a protected brand domain is spam', () => {
      const decision = decide(
        message({ from: 'security@apple.com' }),
        unauthenticated,
        context,
      );
      expect(decision).toEqual({
        folder: 'spam',
        reason: { kind: 'forged-brand', brand: 'apple.com' },
      });
    });

    test('subdomains of a protected brand count too', () => {
      expect(
        decide(message({ from: 'x@id.apple.com' }), unauthenticated, context)
          .folder,
      ).toBe('spam');
    });

    test('the forged-brand check runs before personal rules', () => {
      const ctx: PipelineContext = {
        ...context,
        personalRules: parseRules(
          '- id: p\n  match: { from: no_reply@email.apple.com, require_auth: false }\n  action: inbox',
          'personal',
        ),
      };
      expect(
        decide(
          message({ from: 'no_reply@email.apple.com' }),
          unauthenticated,
          ctx,
        ).folder,
      ).toBe('spam');
    });

    test('authenticated mail from the brand passes through to the rules', () => {
      const decision = decide(
        message({ from: 'no_reply@email.apple.com' }),
        authenticated('apple.com'),
        context,
      );
      expect(decision.folder).toBe('notifications');
    });

    test('lookalike domains are not treated as the brand', () => {
      expect(
        decide(message({ from: 'x@notapple.com' }), unauthenticated, context)
          .folder,
      ).toBe('inbox');
    });
  });

  describe('email address in the display name', () => {
    const auth = authenticated('random.ru');

    test("a protected brand's address in the display name is spam, even when authenticated", () => {
      const msg = message({
        from: 'x@random.ru',
        fromName: 'support@apple.com',
      });
      expect(decide(msg, auth, context)).toEqual({
        folder: 'spam',
        reason: { kind: 'display-name-address', address: 'support@apple.com' },
      });
    });

    test('also when the address is embedded in other text', () => {
      const msg = message({
        from: 'x@random.ru',
        fromName: 'PayPal Service (Service@PayPal.com)',
      });
      expect(decide(msg, auth, context).reason).toEqual({
        kind: 'display-name-address',
        address: 'service@paypal.com',
      });
    });

    test("also a brand subdomain's address", () => {
      const msg = message({
        from: 'x@random.ru',
        fromName: 'billing@mail.paypal.com',
      });
      expect(decide(msg, auth, context).reason).toEqual({
        kind: 'display-name-address',
        address: 'billing@mail.paypal.com',
      });
    });

    test('any other address in the display name of an unauthenticated sender is spam', () => {
      const msg = message({ from: 'x@random.ru', fromName: 'admin@bank.com' });
      expect(decide(msg, unauthenticated, context)).toEqual({
        folder: 'spam',
        reason: { kind: 'display-name-address', address: 'admin@bank.com' },
      });
    });

    test('an authenticated sender may show another address ("X via platform")', () => {
      const msg = message({
        from: 'no-reply@eversports.com',
        fromName: "A'Lab info@alabzurich.com via Eversports",
      });
      expect(decide(msg, authenticated('eversports.com'), context)).toEqual({
        folder: 'inbox',
        reason: { kind: 'default' },
      });
    });

    test("the sender's own address in the display name is fine", () => {
      const msg = message({
        from: 'friend@home.net',
        fromName: 'Friend@Home.net',
      });
      expect(decide(msg, authenticated('home.net'), context).folder).toBe(
        'inbox',
      );
    });

    test('a display name without an address is fine', () => {
      const msg = message({
        from: 'x@random.ru',
        fromName: 'Jane Doe via Calendly',
      });
      expect(decide(msg, auth, context).folder).toBe('inbox');
    });

    test('an authenticated personal rule wins (contact forms)', () => {
      const ctx: PipelineContext = {
        ...context,
        personalRules: parseRules(
          '- id: form\n  match: { from: noreply@webflow.com }\n  action: inbox',
          'personal',
        ),
      };
      const msg = message({
        from: 'noreply@webflow.com',
        fromName: 'jane@gmail.com',
      });
      expect(decide(msg, authenticated('webflow.com'), ctx).reason).toEqual({
        kind: 'rule',
        ruleId: 'form',
        source: 'personal',
      });
    });

    test('a personal rule without require_auth does not override it', () => {
      const ctx: PipelineContext = {
        ...context,
        personalRules: parseRules(
          '- id: p\n  match: { from: x@random.ru, require_auth: false }\n  action: inbox',
          'personal',
        ),
      };
      const msg = message({ from: 'x@random.ru', fromName: 'admin@bank.com' });
      expect(decide(msg, unauthenticated, ctx).folder).toBe('spam');
    });

    test('community rules do not override it', () => {
      const msg = message({
        from: 'orders@shop.com',
        fromName: 'security@paypal.com',
      });
      expect(decide(msg, authenticated('shop.com'), context).folder).toBe(
        'spam',
      );
    });
  });

  describe('protected brand in the display name', () => {
    const auth = authenticated('random.ru');

    test('a brand name from another domain is spam', () => {
      const msg = message({ from: 'x@random.ru', fromName: 'Apple Support' });
      expect(decide(msg, auth, context)).toEqual({
        folder: 'spam',
        reason: { kind: 'display-name-brand', brand: 'apple.com' },
      });
    });

    test('matching ignores case', () => {
      expect(
        decide(
          message({ from: 'x@random.ru', fromName: 'PAYPAL' }),
          auth,
          context,
        ).folder,
      ).toBe('spam');
    });

    test('only whole words count', () => {
      expect(
        decide(
          message({ from: 'x@random.ru', fromName: 'John Appleseed' }),
          auth,
          context,
        ).folder,
      ).toBe('inbox');
    });

    test('the brand itself may use its name', () => {
      const msg = message({
        from: 'no_reply@email.apple.com',
        fromName: 'Apple',
      });
      expect(decide(msg, authenticated('apple.com'), context).folder).toBe(
        'notifications',
      );
    });

    test('an authenticated personal rule wins', () => {
      const ctx: PipelineContext = {
        ...context,
        personalRules: parseRules(
          '- id: p\n  match: { from: x@random.ru }\n  action: papertrail',
          'personal',
        ),
      };
      const msg = message({
        from: 'x@random.ru',
        fromName: 'Apple Store Reseller',
      });
      expect(decide(msg, auth, ctx).folder).toBe('papertrail');
    });
  });

  describe('people you wrote to', () => {
    const ctx: PipelineContext = {
      ...context,
      repliedTo: new Set(['news@shop.com', 'friend@shop.com', 'x@apple.com']),
    };

    test('their mail goes to the inbox, over community rules', () => {
      expect(
        decide(
          message({ from: 'friend@shop.com' }),
          authenticated('shop.com'),
          ctx,
        ),
      ).toEqual({ folder: 'inbox', reason: { kind: 'replied' } });
    });

    test('also when their domain has no DMARC', () => {
      const noDmarc = {
        dkim: 'none',
        spf: 'none',
        dmarc: 'none',
        alignedDomain: null,
      } as const;
      expect(
        decide(message({ from: 'friend@shop.com' }), noDmarc, ctx).reason,
      ).toEqual({ kind: 'replied' });
    });

    test('not when the mail failed DMARC: it may be forged', () => {
      expect(
        decide(message({ from: 'friend@shop.com' }), unauthenticated, ctx)
          .reason,
      ).toMatchObject({ kind: 'rule', ruleId: 'c-receipts' });
    });

    test('your own rules still win', () => {
      expect(
        decide(
          message({ from: 'news@shop.com' }),
          authenticated('shop.com'),
          ctx,
        ).reason,
      ).toMatchObject({ kind: 'rule', ruleId: 'p-news' });
    });

    test('forged brands are still spam', () => {
      expect(
        decide(message({ from: 'x@apple.com' }), unauthenticated, ctx).folder,
      ).toBe('spam');
    });
  });

  test('there are no built-in heuristics: list headers alone mean nothing', () => {
    const msg = message({
      headers: {
        'list-unsubscribe': ['<https://x>'],
        'auto-submitted': ['auto-generated'],
      },
    });
    expect(decide(msg, authenticated('example.com'), context).reason).toEqual({
      kind: 'default',
    });
  });

  test('unknown mail without signals defaults to the inbox', () => {
    expect(
      decide(
        message({ from: 'friend@home.net' }),
        authenticated('home.net'),
        context,
      ),
    ).toEqual({
      folder: 'inbox',
      reason: { kind: 'default' },
    });
  });
});
