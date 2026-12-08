import { simpleParser } from 'mailparser';
import type { Message } from './domain.ts';

/** Parse a raw RFC 5322 message. Header values are kept raw (unfolded, not decoded). */
export async function parseMessage(source: Buffer | string): Promise<Message> {
  const parsed = await simpleParser(source, { skipHtmlToText: true, skipTextToHtml: true, skipImageLinks: true });

  const headers: Record<string, string[]> = {};
  for (const { key, line } of parsed.headerLines) {
    const value = line.slice(line.indexOf(':') + 1).replace(/\r?\n[ \t]+/g, ' ').trim();
    (headers[key] ??= []).push(value);
  }

  const sender = parsed.from?.value[0];
  return {
    messageId: parsed.messageId ?? '',
    from: (sender?.address ?? '').toLowerCase(),
    fromName: sender?.name ?? '',
    subject: parsed.subject ?? '',
    headers,
  };
}
