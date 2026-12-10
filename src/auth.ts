import type { AuthResult, AuthVerdict, Message } from './domain.ts';
import { isSameOrSubdomain, senderDomain } from './rules.ts';

const NOTHING: AuthVerdict = {
  dkim: 'none',
  spf: 'none',
  dmarc: 'none',
  alignedDomain: null,
};

interface MethodResult {
  readonly method: string;
  readonly result: AuthResult;
  readonly props: Readonly<Record<string, string>>;
}

/**
 * Authentication verdict from the receiving server's own results (RFC 8601, RFC
 * 8617). Senders can add their own headers, but only below the server's, so
 * only the topmost trusted headers count (authserv-id is `trustedAuthservId` or
 * a subdomain of it):
 * - the topmost trusted Authentication-Results header;
 * - but if the topmost trusted ARC-Authentication-Results header sits above it,
 *   that one instead. It holds every result in one header, while some servers
 *   (Fastmail) split A-R over several.
 */
export function verdictFromHeaders(
  message: Message,
  trustedAuthservId: string,
): AuthVerdict {
  const trusted = trustedAuthservId.toLowerCase();
  const topmost = (name: string) =>
    message.headerLines.findIndex(
      (line) =>
        line.name === name &&
        isSameOrSubdomain(
          parseAuthenticationResults(line.value).authservId,
          trusted,
        ),
    );
  const ar = topmost('authentication-results');
  if (ar === -1) return NOTHING;
  const arc = topmost('arc-authentication-results');
  const header = parseAuthenticationResults(
    message.headerLines[arc !== -1 && arc < ar ? arc : ar]!.value,
  );

  const of = (method: string) =>
    header.results.filter((r) => r.method === method);
  const combined = (method: string): AuthResult => {
    const results = of(method).map((r) => r.result);
    if (results.includes('pass')) return 'pass';
    return results.includes('fail') ? 'fail' : 'none';
  };

  const fromDomain = senderDomain(message);
  const dmarcPass = of('dmarc').some(
    (r) =>
      r.result === 'pass' &&
      r.props['header.from']?.toLowerCase() === fromDomain,
  );
  const dkimDomain = of('dkim')
    .filter((r) => r.result === 'pass')
    .map((r) => dkimSigningDomain(r.props))
    .find(
      (d) =>
        d !== undefined &&
        (isSameOrSubdomain(fromDomain, d) || isSameOrSubdomain(d, fromDomain)),
    );

  return {
    dkim: combined('dkim'),
    spf: combined('spf'),
    dmarc: combined('dmarc'),
    alignedDomain: dmarcPass
      ? fromDomain
      : dkimDomain === undefined
        ? null
        : shorter(fromDomain, dkimDomain),
  };
}

/**
 * Parses an Authentication-Results value, or an ARC-Authentication-Results
 * value (leading `i=N;`).
 */
function parseAuthenticationResults(value: string): {
  authservId: string;
  results: MethodResult[];
} {
  const [id = '', ...parts] = stripComments(value)
    .replace(/^\s*i=\d+\s*;/i, '')
    .split(';');
  const results = parts.flatMap((part): MethodResult[] => {
    const [first, ...rest] = part.trim().split(/\s+/);
    const match = /^([a-z0-9-]+)=([a-z]+)$/i.exec(first ?? '');
    if (!match) return [];
    const props = Object.fromEntries(
      rest
        .map((token) => token.split('='))
        .filter((kv) => kv.length === 2)
        .map(([k, v]) => [k!.toLowerCase(), v!]),
    );
    return [
      { method: match[1]!.toLowerCase(), result: toResult(match[2]!), props },
    ];
  });
  return {
    authservId: (id.trim().split(/\s+/)[0] ?? '').toLowerCase(),
    results,
  };
}

function toResult(value: string): AuthResult {
  const v = value.toLowerCase();
  return v === 'pass' ? 'pass' : v === 'none' ? 'none' : 'fail';
}

function dkimSigningDomain(
  props: Readonly<Record<string, string>>,
): string | undefined {
  const domain = props['header.d'] ?? props['header.i']?.split('@').pop();
  return domain?.toLowerCase();
}

function stripComments(value: string): string {
  let result = value;
  for (let previous = ''; previous !== result;) {
    previous = result;
    result = result.replace(/\([^()]*\)/g, ' ');
  }
  return result;
}

function shorter(a: string, b: string): string {
  return a.length <= b.length ? a : b;
}
