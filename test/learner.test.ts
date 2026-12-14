import { describe, expect, test } from 'vitest';
import type { AuthVerdict } from '../src/domain.ts';
import { learnRule } from '../src/learner.ts';
import { findMatchingRule } from '../src/rules.ts';
import { authenticated, message, unauthenticated } from './fixtures.ts';

const news = message({ from: 'info@radio.example' });

/** The sender's domain publishes no DMARC policy, so it can't be verified. */
const unverifiable: AuthVerdict = {
  dkim: 'none',
  spf: 'none',
  dmarc: 'none',
  alignedDomain: null,
};

describe('learnRule', () => {
  test('a move into a folder files the whole sender there', () => {
    const rule = learnRule(news, authenticated('radio.example'), 'newsletter');
    expect(rule).toMatchObject({
      id: 'learned-info@radio.example',
      match: { from: 'info@radio.example' },
      action: 'newsletter',
      source: 'personal/learned.yaml',
    });
    const later = message({ from: 'info@radio.example', subject: 'Other' });
    expect(
      findMatchingRule([rule!], later, authenticated('radio.example')),
    ).toBe(rule);
  });

  test('from an authenticated message, only authenticated mail matches', () => {
    const rule = learnRule(news, authenticated('radio.example'), 'ignore');
    expect(rule?.requireAuth).toBe(true);
    expect(findMatchingRule([rule!], news, unverifiable)).toBeUndefined();
  });

  test('a sender without DMARC is learned without requiring auth', () => {
    const rule = learnRule(news, unverifiable, 'newsletter');
    expect(rule?.requireAuth).toBe(false);
    expect(findMatchingRule([rule!], news, unverifiable)).toBe(rule);
  });

  test('a move back to the inbox is learned too', () => {
    expect(
      learnRule(news, authenticated('radio.example'), 'inbox')?.action,
    ).toBe('inbox');
  });

  test('mail that failed DMARC teaches nothing: it may be forged', () => {
    expect(learnRule(news, unauthenticated, 'spam')).toBeUndefined();
  });

  test('moves to Archive or Unsubscribe teach nothing', () => {
    const auth = authenticated('radio.example');
    expect(learnRule(news, auth, 'archive')).toBeUndefined();
    expect(learnRule(news, auth, 'unsubscribe')).toBeUndefined();
  });

  test('a message without a sender teaches nothing', () => {
    expect(
      learnRule(message({ from: '' }), unverifiable, 'newsletter'),
    ).toBeUndefined();
  });
});
