import type { AuthVerdict, Message } from '../src/domain.ts';

export function message(overrides: Partial<Message> = {}): Message {
  return {
    messageId: '<m1@example.com>',
    from: 'someone@example.com',
    fromName: '',
    subject: 'Hello',
    headers: {},
    ...overrides,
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
