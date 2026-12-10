import type { AuthVerdict, HeaderLine, Message } from '../src/domain.ts';

/**
 * A test message. Give either `headers` (grouped by name) or `headerLines` (in order); the other
 * is derived, so both always describe the same headers.
 */
export function message(overrides: Partial<Message> = {}): Message {
  const headerLines: readonly HeaderLine[] =
    overrides.headerLines ??
    Object.entries(overrides.headers ?? {}).flatMap(([name, values]) =>
      values.map((value) => ({ name, value })),
    );
  const headers: Record<string, string[]> = {};
  for (const { name, value } of headerLines) (headers[name] ??= []).push(value);
  return {
    messageId: '<m1@example.com>',
    from: 'someone@example.com',
    fromName: '',
    subject: 'Hello',
    ...overrides,
    headers,
    headerLines,
  };
}
/** DMARC-aligned for the given domain. */
export function authenticated(domain: string): AuthVerdict {
  return { dkim: 'pass', spf: 'pass', dmarc: 'pass', alignedDomain: domain };
}

export const unauthenticated: AuthVerdict = {
  dkim: 'fail',
  spf: 'fail',
  dmarc: 'fail',
  alignedDomain: null,
};
