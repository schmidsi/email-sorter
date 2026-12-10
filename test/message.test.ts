import { describe, expect, test } from 'vitest';
import { parseMessage } from '../src/message.ts';

const raw = (...lines: string[]) =>
  Buffer.from([...lines, '', 'Body', ''].join('\r\n'));

describe('parseMessage', () => {
  test('extracts sender, display name, subject and Message-ID', async () => {
    const message = await parseMessage(
      raw(
        'From: "Example News" <News@Example.COM>',
        'Subject: Hello there',
        'Message-ID: <abc@example.com>',
      ),
    );
    expect(message).toMatchObject({
      messageId: '<abc@example.com>',
      from: 'news@example.com',
      fromName: 'Example News',
      subject: 'Hello there',
    });
  });

  test('decodes encoded words in display name and subject', async () => {
    const message = await parseMessage(
      raw(
        'From: =?UTF-8?B?QsOkY2tlcmVpIE3DvGxsZXI=?= <shop@example.ch>',
        'Subject: =?UTF-8?Q?Ihre_Bestellbest=C3=A4tigung?=',
      ),
    );
    expect(message.fromName).toBe('Bäckerei Müller');
    expect(message.subject).toBe('Ihre Bestellbestätigung');
  });

  test('keeps every header occurrence, lowercased and unfolded', async () => {
    const message = await parseMessage(
      raw(
        'Authentication-Results: mx1.example.net;',
        '\tdkim=pass header.d=example.com;',
        '  dmarc=pass header.from=example.com',
        'Received: from a by b',
        'Received: from c by d',
        'From: a@example.com',
        'List-Unsubscribe: <https://example.com/u>',
      ),
    );
    expect(message.headers['authentication-results']).toEqual([
      'mx1.example.net; dkim=pass header.d=example.com; dmarc=pass header.from=example.com',
    ]);
    expect(message.headers.received).toEqual(['from a by b', 'from c by d']);
    expect(message.headers['list-unsubscribe']).toEqual([
      '<https://example.com/u>',
    ]);
  });

  test('keeps all headers in their original order', async () => {
    const message = await parseMessage(
      raw(
        'Received: from a by b',
        'Authentication-Results: mx1.example.net;',
        '  dkim=pass',
        'Received: from c by d',
        'From: a@example.com',
      ),
    );
    expect(message.headerLines).toEqual([
      { name: 'received', value: 'from a by b' },
      { name: 'authentication-results', value: 'mx1.example.net; dkim=pass' },
      { name: 'received', value: 'from c by d' },
      { name: 'from', value: 'a@example.com' },
    ]);
  });

  test('a display name that is itself an address is kept as the display name', async () => {
    const message = await parseMessage(
      raw('From: "support@apple.com" <x@random.example>'),
    );
    expect(message).toMatchObject({
      from: 'x@random.example',
      fromName: 'support@apple.com',
    });
  });

  test('missing From, Subject and Message-ID become empty strings', async () => {
    expect(await parseMessage(raw('To: me@example.com'))).toMatchObject({
      messageId: '',
      from: '',
      fromName: '',
      subject: '',
    });
  });
});
