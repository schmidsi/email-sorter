import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { Message } from '../src/domain.ts';
import { decide } from '../src/pipeline.ts';
import { parseRules, selectLanguages } from '../src/rules.ts';
import { authenticated, message, unauthenticated } from './fixtures.ts';

const defaults = parseRules(
  readFileSync('rules/community/defaults.yaml', 'utf8'),
  'community:defaults',
);
const contextFor = (languages: string[]) => ({
  personalRules: [],
  communityRules: selectLanguages(defaults, languages),
  protectedBrands: [],
});
const context = contextFor(['en', 'de']);
const folderOf = (
  msg: Message,
  auth = authenticated(msg.from.split('@')[1]!),
) => decide(msg, auth, context).folder;

const unsubscribe = { 'list-unsubscribe': ['<https://example.com/u>'] };

describe('default rule pack', () => {
  test('receipts and invoices go to papertrail, even from no-reply senders', () => {
    expect(
      folderOf(
        message({
          from: 'noreply@shop.com',
          subject: 'Your receipt from Shop',
        }),
      ),
    ).toBe('papertrail');
    expect(
      folderOf(
        message({
          from: 'billing@saas.io',
          subject: 'Invoice #123 for December',
        }),
      ),
    ).toBe('papertrail');
    expect(
      folderOf(message({ from: 'shop@example.ch', subject: 'Ihre Rechnung' })),
    ).toBe('papertrail');
    expect(
      folderOf(
        message({
          from: 'shop@example.ch',
          subject: 'Bestellbestätigung 4711',
        }),
      ),
    ).toBe('papertrail');
  });

  test.for<[string, string, string]>([
    ['en', 'Your invoice for December', 'Ihre Rechnung'],
    ['de', 'Ihre Rechnung', 'Votre facture'],
    ['de', 'Zahlungsbestätigung', 'Votre facture'],
    ['fr', 'Votre facture n° 42', 'Ihre Rechnung'],
    ['fr', 'Confirmation de commande', 'La tua fattura'],
    ['it', 'La tua fattura', 'Votre facture'],
    ['it', "Conferma d'ordine 99", 'Ihre Rechnung'],
  ])(
    'receipt subjects in %s: "%s" matches, "%s" does not',
    ([language, hit, miss]) => {
      const ctx = contextFor([language]);
      const auth = authenticated('shop.com');
      expect(
        decide(message({ from: 'shop@shop.com', subject: hit }), auth, ctx)
          .folder,
      ).toBe('papertrail');
      expect(
        decide(message({ from: 'shop@shop.com', subject: miss }), auth, ctx)
          .folder,
      ).toBe('inbox');
    },
  );

  test('reservation confirmations go to papertrail, even when sent as bulk mail', () => {
    expect(
      folderOf(
        message({
          from: 'info@restaurant.com',
          subject:
            'Your reservation at RESTAURANT Wood Fire Pizza is confirmed',
          headers: { ...unsubscribe, precedence: ['bulk'] },
        }),
      ),
    ).toBe('papertrail');
  });

  test.for<[string, string]>([
    ['en', 'Booking confirmation: table for 2'],
    ['en', 'Reservation confirmed'],
    ['en', 'Your booking has been confirmed'],
    ['de', 'Reservierungsbestätigung'],
    ['de', 'Ihre Buchung im Hotel Krone wurde bestätigt'],
    ['fr', 'Confirmation de votre réservation'],
    ['fr', 'Votre réservation est confirmée'],
    ['it', 'Conferma della prenotazione'],
    ['it', 'La tua prenotazione è confermata'],
  ])('reservation subjects in %s: "%s" matches', ([language, subject]) => {
    const msg = message({ from: 'info@restaurant.com', subject });
    const folder = (languages: string[]) =>
      decide(msg, authenticated('restaurant.com'), contextFor(languages))
        .folder;
    expect(folder([language])).toBe('papertrail');
    expect(folder([])).toBe('inbox');
  });

  test('a reservation that is not confirmed yet is not for the papertrail', () => {
    for (const subject of [
      'Confirm your reservation',
      'Your reservation is waiting: confirm now',
      'Bitte bestätigen Sie Ihre Reservierung',
      'Reservations are open',
    ])
      expect(folderOf(message({ from: 'info@restaurant.com', subject }))).toBe(
        'inbox',
      );
  });

  test('"statement" alone is not a receipt, an account or bank statement is', () => {
    expect(
      folderOf(
        message({
          from: 'connect@shop.com',
          subject: 'Every collection needs a statement piece',
        }),
      ),
    ).toBe('inbox');
    expect(
      folderOf(
        message({ from: 'press@corp.com', subject: 'Statement on the outage' }),
      ),
    ).toBe('inbox');
    for (const subject of [
      'Your account statement is ready',
      'Bank statement for November',
      'Your statement is available',
      'Credit card statement',
    ]) {
      expect(
        folderOf(message({ from: 'service@bank.com', subject })),
        subject,
      ).toBe('papertrail');
    }
  });

  test('address verification and password mail stays in the inbox, even from no-reply senders', () => {
    for (const [from, subject] of [
      ['noreply@github.com', '[GitHub] Please verify your email address.'],
      [
        'noreply@emailverification.info',
        'Final Request for email address validation',
      ],
      [
        'support@registrar.com',
        'Action Required: Verify your contact email address',
      ],
      ['no-reply@app.io', 'Confirm your email address'],
      ['no-reply@app.io', 'Reset your password'],
      ['no-reply@app.ch', 'Bitte bestätigen Sie Ihre E-Mail-Adresse'],
      ['no-reply@app.ch', 'Passwort zurücksetzen'],
    ] as const) {
      expect(
        folderOf(message({ from, subject, headers: unsubscribe })),
        subject,
      ).toBe('inbox');
    }
    expect(
      folderOf(
        message({
          from: 'no-reply@app.io',
          subject: 'Your profile was updated',
        }),
      ),
    ).toBe('notifications');
  });

  test('one-time codes are notifications, whoever sends them', () => {
    for (const [from, subject] of [
      ['hello@getredo.com', 'One-time passcode to Cadence'],
      ['orders@shop.com', '668160 is your code'],
      ['noreply@shop.app', '434485 is your Shop sign-in code'],
      ['info@ether.fi', 'Email confirmation Code'],
      ['noreply@notifications.ens.domains', 'Your ENS email verification code'],
      ['no-reply@id.bayut.com', 'Your verification code is 4327'],
      ['hello@godaddy.com', "Here's your one-time sign-in code."],
      ['login@app.io', 'Your one-time password (OTP)'],
      ['login@app.ch', 'Ihr Bestätigungscode'],
      ['login@app.ch', 'Dein Einmalcode für die Anmeldung'],
    ] as const) {
      expect(folderOf(message({ from, subject })), subject).toBe(
        'notifications',
      );
    }
    expect(
      folderOf(
        message({
          from: 'hello@shop.com',
          subject: 'Your promo code is inside',
        }),
      ),
    ).toBe('inbox');
    expect(
      folderOf(
        message({ from: 'dev@friend.com', subject: 'Can you review my code?' }),
      ),
    ).toBe('inbox');
  });

  test('Auto-Submitted mail is a notification, Auto-Submitted: no is not', () => {
    expect(
      folderOf(message({ headers: { 'auto-submitted': ['auto-generated'] } })),
    ).toBe('notifications');
    expect(folderOf(message({ headers: { 'auto-submitted': ['no'] } }))).toBe(
      'inbox',
    );
  });

  test('notification senders are notifications, even with List-Unsubscribe', () => {
    for (const from of [
      'notifications@github.com',
      'noreply@slack.com',
      'no-reply@x.io',
      'alerts@bank.com',
    ]) {
      expect(folderOf(message({ from, headers: unsubscribe })), from).toBe(
        'notifications',
      );
    }
  });

  test('no-reply and notification words anywhere in the local part are notifications', () => {
    for (const from of [
      'google-noreply@google.com',
      'drive-shares-dm-noreply@google.com',
      'noreply-accounts@google.com',
      'do_not_reply@bank.com',
      'no_reply@x.io',
      'github-notifications@x.io',
      'account.alerts@bank.com',
      'noreply+bounce@x.io',
    ]) {
      expect(folderOf(message({ from })), from).toBe('notifications');
    }
  });

  test('notification words must stand alone in the local part', () => {
    for (const from of [
      'snoreply@x.io',
      'alertsmith@x.io',
      'reply@x.io',
      'jane@noreply.example.com',
    ]) {
      expect(folderOf(message({ from })), from).toBe('inbox');
    }
  });

  test('Instagram mail is a notification, even with bulk markers', () => {
    const bulk = { ...unsubscribe, 'feedback-id': ['abc:instagram'] };
    expect(
      folderOf(
        message({
          from: 'unread-messages@mail.instagram.com',
          subject: 'someone messaged you.',
          headers: bulk,
        }),
      ),
    ).toBe('notifications');
    expect(
      folderOf(message({ from: 'security@mail.instagram.com', headers: bulk })),
    ).toBe('notifications');
  });

  test('bulk mail from a no-reply sender is a notification: better a newsletter there than a notification in Newsletter', () => {
    const feedback = { ...unsubscribe, 'feedback-id': ['1:campaign:brand'] };
    const oneClick = {
      ...unsubscribe,
      'list-unsubscribe-post': ['List-Unsubscribe=One-Click'],
    };
    expect(
      folderOf(
        message({ from: 'noreply@marketing.shop.com', headers: feedback }),
      ),
    ).toBe('notifications');
    expect(
      folderOf(message({ from: 'noreply@e.paper.com', headers: oneClick })),
    ).toBe('notifications');
    expect(
      folderOf(
        message({
          from: 'noreply@e.paper.com',
          headers: { ...unsubscribe, precedence: ['bulk'] },
        }),
      ),
    ).toBe('notifications');
    expect(folderOf(message({ from: 'noreply-news@paper.com' }))).toBe(
      'notifications',
    );
  });

  test('GitHub mail is a notification, although it is sent as list mail', () => {
    const list = {
      ...unsubscribe,
      precedence: ['list'],
      'list-unsubscribe-post': ['List-Unsubscribe=One-Click'],
    };
    expect(
      folderOf(message({ from: 'notifications@github.com', headers: list })),
    ).toBe('notifications');
  });

  test('news and newsletter senders are newsletters', () => {
    for (const from of [
      'newsletter@news.brunchelectronik.com',
      'news@brand.com',
      'xyz-newsletter@brand.com',
      'newsletters.de@brand.com',
      'news+promo@brand.com',
    ]) {
      expect(folderOf(message({ from })), from).toBe('newsletter');
    }
  });

  test('news words must stand alone in the local part', () => {
    for (const from of [
      'newsroom@paper.com',
      'goodnews@x.io',
      'jane@news.example.com',
    ]) {
      expect(folderOf(message({ from })), from).toBe('inbox');
    }
  });

  test('List-Unsubscribe alone is not enough for newsletter', () => {
    expect(
      folderOf(message({ from: 'hello@brand.com', headers: unsubscribe })),
    ).toBe('inbox');
  });

  test('List-Unsubscribe plus a bulk marker is a newsletter', () => {
    const bulk = { ...unsubscribe, precedence: ['bulk'] };
    const feedback = { ...unsubscribe, 'feedback-id': ['1:campaign:brand'] };
    expect(folderOf(message({ from: 'news@brand.com', headers: bulk }))).toBe(
      'newsletter',
    );
    expect(
      folderOf(message({ from: 'news@brand.com', headers: feedback })),
    ).toBe('newsletter');
  });

  test('one-click unsubscribe (RFC 8058) is a newsletter without any other bulk marker', () => {
    const oneClick = {
      ...unsubscribe,
      'list-unsubscribe-post': ['List-Unsubscribe=One-Click'],
    };
    expect(
      folderOf(message({ from: 'hello@shop.com', headers: oneClick })),
    ).toBe('newsletter');
    expect(
      folderOf(
        message({
          from: 'hello@shop.com',
          subject: 'Confirm your email address',
          headers: oneClick,
        }),
      ),
    ).toBe('inbox');
  });

  test('known newsletter platforms are newsletters', () => {
    expect(folderOf(message({ from: 'writer@substack.com' }))).toBe(
      'newsletter',
    );
    const mailchimp = { 'list-id': ['Brand <abc123.list-id.mcsv.net>'] };
    expect(
      folderOf(message({ from: 'hello@brand.com', headers: mailchimp })),
    ).toBe('newsletter');
  });

  test('bulk-mail headers make a newsletter even when the sender is unauthenticated', () => {
    // Newsletter platforms often sign with their own domain, not the sender's.
    // These rules trust no sender identity, so alignment adds nothing.
    const bulk = [
      { ...unsubscribe, precedence: ['bulk'] },
      { ...unsubscribe, 'feedback-id': ['123:campaign:esp'] },
      {
        ...unsubscribe,
        'list-unsubscribe-post': ['List-Unsubscribe=One-Click'],
      },
    ];
    for (const headers of bulk)
      expect(
        decide(
          message({ from: 'hello@club.ch', headers }),
          unauthenticated,
          context,
        ).folder,
      ).toBe('newsletter');
  });

  test('unauthenticated mail does not match the defaults', () => {
    expect(
      decide(
        message({ from: 'noreply@shop.com', subject: 'Your receipt' }),
        unauthenticated,
        context,
      ).folder,
    ).toBe('inbox');
  });
});
