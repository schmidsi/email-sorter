import type { AuthResult, AuthVerdict, Message } from './domain.ts';
import { isSameOrSubdomain, senderDomain } from './rules.ts';

const NOTHING: AuthVerdict = { dkim: 'none', spf: 'none', dmarc: 'none', alignedDomain: null };

interface MethodResult {
  readonly method: string;
  readonly result: AuthResult;
  readonly props: Readonly<Record<string, string>>;
}

/**
 * Authentication verdict from the receiving server's Authentication-Results header (RFC 8601).
 * Senders can add their own A-R headers, so only the topmost header whose authserv-id is the
 * provider's (`trustedAuthservId` or a subdomain of it) is used.
 */
export function verdictFromHeaders(message: Message, trustedAuthservId: string): AuthVerdict {
  const header = (message.headers['authentication-results'] ?? [])
    .map(parseAuthenticationResults)
    .find(({ authservId }) => isSameOrSubdomain(authservId, trustedAuthservId.toLowerCase()));
  if (header === undefined) return NOTHING;

  const of = (method: string) => header.results.filter((r) => r.method === method);
  const combined = (method: string): AuthResult => {
    const results = of(method).map((r) => r.result);
    if (results.includes('pass')) return 'pass';
    return results.includes('fail') ? 'fail' : 'none';
  };

  const fromDomain = senderDomain(message);
  const dmarcPass = of('dmarc').some((r) => r.result === 'pass' && r.props['header.from']?.toLowerCase() === fromDomain);
  const dkimDomain = of('dkim')
    .filter((r) => r.result === 'pass')
    .map((r) => dkimSigningDomain(r.props))
    .find((d) => d !== undefined && (isSameOrSubdomain(fromDomain, d) || isSameOrSubdomain(d, fromDomain)));

  return {
    dkim: combined('dkim'),
    spf: combined('spf'),
    dmarc: combined('dmarc'),
    alignedDomain: dmarcPass ? fromDomain : dkimDomain === undefined ? null : shorter(fromDomain, dkimDomain),
  };
}

function parseAuthenticationResults(value: string): { authservId: string; results: MethodResult[] } {
  const [id = '', ...parts] = stripComments(value).split(';');
  const results = parts.flatMap((part): MethodResult[] => {
    const [first, ...rest] = part.trim().split(/\s+/);
    const match = /^([a-z0-9-]+)=([a-z]+)$/i.exec(first ?? '');
    if (!match) return [];
    const props = Object.fromEntries(
      rest.map((token) => token.split('=')).filter((kv) => kv.length === 2).map(([k, v]) => [k!.toLowerCase(), v!]),
    );
    return [{ method: match[1]!.toLowerCase(), result: toResult(match[2]!), props }];
  });
  return { authservId: (id.trim().split(/\s+/)[0] ?? '').toLowerCase(), results };
}

function toResult(value: string): AuthResult {
  const v = value.toLowerCase();
  return v === 'pass' ? 'pass' : v === 'none' ? 'none' : 'fail';
}

function dkimSigningDomain(props: Readonly<Record<string, string>>): string | undefined {
  const domain = props['header.d'] ?? props['header.i']?.split('@').pop();
  return domain?.toLowerCase();
}

function stripComments(value: string): string {
  let result = value;
  for (let previous = ''; previous !== result; ) {
    previous = result;
    result = result.replace(/\([^()]*\)/g, ' ');
  }
  return result;
}

function shorter(a: string, b: string): string {
  return a.length <= b.length ? a : b;
}
