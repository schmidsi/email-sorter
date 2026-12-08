import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { Message } from '../src/domain.ts';
import { decide } from '../src/pipeline.ts';
import { parseRules, selectLanguages } from '../src/rules.ts';
import { authenticated, message, unauthenticated } from './fixtures.ts';

const defaults = parseRules(readFileSync('rules/community/defaults.yaml', 'utf8'), 'community:defaults');
const contextFor = (languages: string[]) => ({
  personalRules: [],
  communityRules: selectLanguages(defaults, languages),
  protectedBrands: [],
});
const context = contextFor(['en', 'de']);
const folderOf = (msg: Message, auth = authenticated(msg.from.split('@')[1]!)) => decide(msg, auth, context).folder;

const unsubscribe = { 'list-unsubscribe': ['<https://example.com/u>'] };

describe('default rule pack', () => {
  test('receipts and invoices go to papertrail, even from no-reply senders', () => {
    expect(folderOf(message({ from: 'noreply@shop.com', subject: 'Your receipt from Shop' }))).toBe('papertrail');
    expect(folderOf(message({ from: 'billing@saas.io', subject: 'Invoice #123 for December' }))).toBe('papertrail');
    expect(folderOf(message({ from: 'shop@example.ch', subject: 'Ihre Rechnung' }))).toBe('papertrail');
    expect(folderOf(message({ from: 'shop@example.ch', subject: 'Bestellbestätigung 4711' }))).toBe('papertrail');
  });

  test.for<[string, string, string]>([
    ['en', 'Your invoice for December', 'Ihre Rechnung'],
    ['de', 'Ihre Rechnung', 'Votre facture'],
    ['de', 'Zahlungsbestätigung', 'Votre facture'],
    ['fr', 'Votre facture n° 42', 'Ihre Rechnung'],
    ['fr', 'Confirmation de commande', 'La tua fattura'],
    ['it', 'La tua fattura', 'Votre facture'],
    ['it', "Conferma d'ordine 99", 'Ihre Rechnung'],
  ])('receipt subjects in %s: "%s" matches, "%s" does not', ([language, hit, miss]) => {
    const ctx = contextFor([language]);
    const auth = authenticated('shop.com');
    expect(decide(message({ from: 'shop@shop.com', subject: hit }), auth, ctx).folder).toBe('papertrail');
    expect(decide(message({ from: 'shop@shop.com', subject: miss }), auth, ctx).folder).toBe('inbox');
  });

  test('Auto-Submitted mail is a notification, Auto-Submitted: no is not', () => {
    expect(folderOf(message({ headers: { 'auto-submitted': ['auto-generated'] } }))).toBe('notifications');
    expect(folderOf(message({ headers: { 'auto-submitted': ['no'] } }))).toBe('inbox');
  });

  test('notification senders are notifications, even with List-Unsubscribe', () => {
    for (const from of ['notifications@github.com', 'noreply@slack.com', 'no-reply@x.io', 'alerts@bank.com']) {
      expect(folderOf(message({ from, headers: unsubscribe })), from).toBe('notifications');
    }
  });

  test('List-Unsubscribe alone is not enough for newsletter', () => {
    expect(folderOf(message({ from: 'news@brand.com', headers: unsubscribe }))).toBe('inbox');
  });

  test('List-Unsubscribe plus a bulk marker is a newsletter', () => {
    const bulk = { ...unsubscribe, precedence: ['bulk'] };
    const feedback = { ...unsubscribe, 'feedback-id': ['1:campaign:brand'] };
    expect(folderOf(message({ from: 'news@brand.com', headers: bulk }))).toBe('newsletter');
    expect(folderOf(message({ from: 'news@brand.com', headers: feedback }))).toBe('newsletter');
  });

  test('known newsletter platforms are newsletters', () => {
    expect(folderOf(message({ from: 'writer@substack.com' }))).toBe('newsletter');
    const mailchimp = { 'list-id': ['Brand <abc123.list-id.mcsv.net>'] };
    expect(folderOf(message({ from: 'hello@brand.com', headers: mailchimp }))).toBe('newsletter');
  });

  test('unauthenticated mail does not match the defaults', () => {
    expect(decide(message({ from: 'noreply@shop.com', subject: 'Your receipt' }), unauthenticated, context).folder).toBe(
      'inbox',
    );
  });
});
