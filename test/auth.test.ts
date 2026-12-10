import { describe, expect, test } from 'vitest';
import { verdictFromHeaders } from '../src/auth.ts';
import { message } from './fixtures.ts';

const TRUSTED = 'messagingengine.com';
const withResults = (from: string, ...results: string[]) =>
  message({ from, headers: { 'authentication-results': results } });

describe('verdictFromHeaders', () => {
  test('reads DKIM, SPF and DMARC from the trusted server (comments ignored)', () => {
    const msg = withResults(
      'news@example.com',
      'mx3.messagingengine.com; dkim=pass (2048-bit rsa key sha256) header.d=example.com header.i=@example.com header.s=s1; ' +
        'spf=pass smtp.mailfrom=bounce@example.com; dmarc=pass (p=reject) header.from=example.com',
    );
    expect(verdictFromHeaders(msg, TRUSTED)).toEqual({
      dkim: 'pass',
      spf: 'pass',
      dmarc: 'pass',
      alignedDomain: 'example.com',
    });
  });

  test('without a trusted header nothing is authenticated', () => {
    const msg = withResults(
      'a@example.com',
      'mx.attacker.example; dkim=pass header.d=example.com; dmarc=pass header.from=example.com',
    );
    expect(verdictFromHeaders(msg, TRUSTED)).toEqual({
      dkim: 'none',
      spf: 'none',
      dmarc: 'none',
      alignedDomain: null,
    });
  });

  test('a lookalike authserv-id is not trusted', () => {
    const msg = withResults(
      'a@example.com',
      'evilmessagingengine.com; dmarc=pass header.from=example.com',
    );
    expect(verdictFromHeaders(msg, TRUSTED).alignedDomain).toBeNull();
  });

  test('only the topmost trusted header counts (lower ones may be forged)', () => {
    const msg = withResults(
      'a@example.com',
      'mx1.messagingengine.com; dkim=fail header.d=example.com; spf=fail; dmarc=fail header.from=example.com',
      'mx1.messagingengine.com; dkim=pass header.d=example.com; dmarc=pass header.from=example.com',
    );
    expect(verdictFromHeaders(msg, TRUSTED)).toEqual({
      dkim: 'fail',
      spf: 'fail',
      dmarc: 'fail',
      alignedDomain: null,
    });
  });

  test('a forged header above the trusted one is skipped', () => {
    const msg = withResults(
      'a@example.com',
      'mx.attacker.example; dmarc=pass header.from=example.com',
      'mx2.messagingengine.com; dmarc=fail header.from=example.com',
    );
    expect(verdictFromHeaders(msg, TRUSTED).dmarc).toBe('fail');
  });

  describe('ARC-Authentication-Results', () => {
    const lines = (...pairs: [string, string][]) =>
      message({
        from: 'noreply@github.com',
        headerLines: pairs.map(([name, value]) => ({ name, value })),
      });
    const githubPass =
      'ams-mx-02.messagingengine.com; dkim=pass header.d=github.com; dmarc=pass header.from=github.com; spf=pass';

    test('a complete ARC header above the split A-R headers is used (Fastmail layout)', () => {
      const msg = lines(
        [
          'received',
          'from ams-mx-02.messagingengine.com by ams-compute-01.internal',
        ],
        ['arc-authentication-results', `i=1; ${githubPass}`],
        [
          'authentication-results',
          'ams-mx-02.messagingengine.com; x-csa=none; x-me-sender=none',
        ],
        ['authentication-results', 'ams-mx-02.messagingengine.com; bimi=none'],
        [
          'authentication-results',
          'ams-mx-02.messagingengine.com; dkim=pass header.d=github.com; dmarc=pass header.from=github.com',
        ],
        [
          'received',
          'from out-37.smtp.github.com by ams-mx-02.messagingengine.com',
        ],
        ['dkim-signature', 'v=1; d=github.com'],
      );
      expect(verdictFromHeaders(msg, TRUSTED)).toEqual({
        dkim: 'pass',
        spf: 'pass',
        dmarc: 'pass',
        alignedDomain: 'github.com',
      });
    });

    test('the topmost trusted ARC header wins over older ARC sets (forwarded mail)', () => {
      const msg = lines(
        [
          'arc-authentication-results',
          'i=2; mx1.messagingengine.com; dmarc=fail header.from=github.com',
        ],
        [
          'authentication-results',
          'mx1.messagingengine.com; dmarc=fail header.from=github.com',
        ],
        [
          'arc-authentication-results',
          `i=1; ${githubPass.replace('ams-mx-02', 'mx9')}`,
        ],
      );
      expect(verdictFromHeaders(msg, TRUSTED).dmarc).toBe('fail');
    });

    test('an ARC header below the trusted A-R header is ignored (the sender may have added it)', () => {
      const msg = lines(
        [
          'authentication-results',
          'mx1.messagingengine.com; dkim=fail; spf=fail; dmarc=fail header.from=github.com',
        ],
        ['received', 'from attacker.example by mx1.messagingengine.com'],
        ['arc-authentication-results', `i=1; ${githubPass}`],
      );
      expect(verdictFromHeaders(msg, TRUSTED)).toEqual({
        dkim: 'fail',
        spf: 'fail',
        dmarc: 'fail',
        alignedDomain: null,
      });
    });

    test('an ARC header without a trusted A-R header is not used', () => {
      const msg = lines(['arc-authentication-results', `i=1; ${githubPass}`]);
      expect(verdictFromHeaders(msg, TRUSTED).alignedDomain).toBeNull();
    });

    test('an ARC header from another server is not used', () => {
      const msg = lines(
        [
          'arc-authentication-results',
          'i=1; mx.attacker.example; dmarc=pass header.from=github.com',
        ],
        [
          'authentication-results',
          'mx1.messagingengine.com; dmarc=fail header.from=github.com',
        ],
      );
      expect(verdictFromHeaders(msg, TRUSTED).dmarc).toBe('fail');
    });
  });

  test('DMARC pass for a different header.from domain does not authenticate the sender', () => {
    const msg = withResults(
      'a@apple.com',
      'mx1.messagingengine.com; dmarc=pass header.from=evil.example',
    );
    expect(verdictFromHeaders(msg, TRUSTED).alignedDomain).toBeNull();
  });

  test('without DMARC, a DKIM pass aligned with the From domain counts', () => {
    const sub = withResults(
      'a@news.example.com',
      'mx1.messagingengine.com; dkim=pass header.d=example.com; dmarc=none',
    );
    expect(verdictFromHeaders(sub, TRUSTED).alignedDomain).toBe('example.com');
    const parent = withResults(
      'a@example.com',
      'mx1.messagingengine.com; dkim=pass header.d=mail.example.com',
    );
    expect(verdictFromHeaders(parent, TRUSTED).alignedDomain).toBe(
      'example.com',
    );
  });

  test('a DKIM pass for an unrelated domain does not count', () => {
    const msg = withResults(
      'a@example.com',
      'mx1.messagingengine.com; dkim=pass header.d=sendgrid.net; dmarc=none',
    );
    expect(verdictFromHeaders(msg, TRUSTED)).toMatchObject({
      dkim: 'pass',
      alignedDomain: null,
    });
  });

  test('any passing DKIM signature makes dkim pass', () => {
    const msg = withResults(
      'a@example.com',
      'mx1.messagingengine.com; dkim=fail header.d=example.com; dkim=pass header.d=example.com',
    );
    expect(verdictFromHeaders(msg, TRUSTED)).toMatchObject({
      dkim: 'pass',
      alignedDomain: 'example.com',
    });
  });

  test.for<[string, string]>([
    ['softfail', 'fail'],
    ['neutral', 'fail'],
    ['temperror', 'fail'],
    ['none', 'none'],
    ['PASS', 'pass'],
  ])('maps spf=%s to %s', ([result, expected]) => {
    const msg = withResults(
      'a@example.com',
      `mx.google.com; spf=${result} smtp.mailfrom=example.com`,
    );
    expect(verdictFromHeaders(msg, 'mx.google.com').spf).toBe(expected);
  });
});
