import { describe, expect, test } from 'vitest';
import { ConfigError, parseConfig } from '../src/config.ts';

const minimal = `
accounts:
  - name: fastmail
    host: imap.fastmail.com
    username: me@example.com
    password_env: FASTMAIL_PASSWORD
    folders:
      inbox: INBOX
      newsletter: Newsletter
      papertrail: Papertrail
      notifications: Notifications
      ignore: Ignore
      spam: Spam
`;
const env = { FASTMAIL_PASSWORD: 'app-password' };

describe('parseConfig', () => {
  test('applies safe defaults', () => {
    expect(parseConfig(minimal, env)).toEqual({
      dryRun: true,
      pollIntervalSeconds: 300,
      protectedBrands: [],
      languages: ['en'],
      accounts: [
        {
          name: 'fastmail',
          host: 'imap.fastmail.com',
          port: 993,
          username: 'me@example.com',
          password: 'app-password',
          authservId: 'messagingengine.com',
          folders: {
            inbox: 'INBOX',
            newsletter: 'Newsletter',
            papertrail: 'Papertrail',
            notifications: 'Notifications',
            ignore: 'Ignore',
            spam: 'Spam',
          },
        },
      ],
    });
  });

  test('reads explicit settings and optional folders', () => {
    const text = `
dry_run: false
poll_interval_seconds: 60
protected_brands: [Apple.com, paypal.com]
languages: [EN, de]
${minimal.replace('    username:', '    port: 1993\n    username:')}      archive: Archive
      unsubscribe: Unsubscribe
`;
    const config = parseConfig(text, env);
    expect(config.dryRun).toBe(false);
    expect(config.pollIntervalSeconds).toBe(60);
    expect(config.protectedBrands).toEqual(['apple.com', 'paypal.com']);
    expect(config.languages).toEqual(['en', 'de']);
    expect(config.accounts[0]?.port).toBe(1993);
    expect(config.accounts[0]?.folders.archive).toBe('Archive');
    expect(config.accounts[0]?.folders.unsubscribe).toBe('Unsubscribe');
  });

  test('authserv_id defaults for Fastmail and Gmail', () => {
    const gmail = minimal.replace('imap.fastmail.com', 'imap.gmail.com');
    expect(parseConfig(gmail, env).accounts[0]?.authservId).toBe(
      'mx.google.com',
    );
  });

  test('authserv_id is required for other providers and can be overridden', () => {
    const other = minimal.replace('imap.fastmail.com', 'imap.example.net');
    expect(() => parseConfig(other, env)).toThrow(/authserv_id/);
    const explicit = other.replace(
      '    username:',
      '    authserv_id: MX.Example.net\n    username:',
    );
    expect(parseConfig(explicit, env).accounts[0]?.authservId).toBe(
      'mx.example.net',
    );
  });

  test('a missing password env var is an error that names the variable', () => {
    expect(() => parseConfig(minimal, {})).toThrow(/FASTMAIL_PASSWORD/);
  });

  test('the error does not leak the password', () => {
    const text = minimal.replace('host: imap.fastmail.com', 'host: 42');
    try {
      parseConfig(text, env);
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigError);
      expect(String(error)).not.toContain('app-password');
    }
  });

  test.for<[string, string]>([
    ['no accounts', 'accounts: []'],
    [
      'inline password',
      minimal.replace('password_env: FASTMAIL_PASSWORD', 'password: hunter2'),
    ],
    ['missing target folder', minimal.replace('      spam: Spam\n', '')],
    ['unknown folder', `${minimal}      drafts: Drafts\n`],
    ['two labels on one folder', minimal.replace('spam: Spam', 'spam: Ignore')],
    [
      'duplicate account name',
      `${minimal}${minimal.replace('accounts:\n', '')}`,
    ],
    ['unknown top-level key', `smtp_host: smtp.example.com\n${minimal}`],
    ['non-positive poll interval', `poll_interval_seconds: 0\n${minimal}`],
    ['dry_run as a string', `dry_run: "no"\n${minimal}`],
    ['language name instead of code', `languages: [german]\n${minimal}`],
    ['empty language list', `languages: []\n${minimal}`],
  ])('rejects %s', ([, text]) => {
    expect(() => parseConfig(text, env)).toThrow(ConfigError);
  });
});
