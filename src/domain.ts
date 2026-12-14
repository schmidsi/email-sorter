/**
 * Target folders the service may move mail into. Archive is the user's "done"
 * and never a target.
 */
export const FOLDERS = [
  'inbox',
  'newsletter',
  'papertrail',
  'notifications',
  'ignore',
  'spam',
] as const;
export type Folder = (typeof FOLDERS)[number];

export function isFolder(value: unknown): value is Folder {
  return (
    typeof value === 'string' && (FOLDERS as readonly string[]).includes(value)
  );
}

/**
 * A parsed incoming message. Header names are lowercase; a header may occur
 * several times.
 */
export interface Message {
  readonly messageId: string;
  /** Lowercased address from the From header, e.g. "news@example.com". */
  readonly from: string;
  /** Display name from the From header, e.g. "Example News". Empty if none. */
  readonly fromName: string;
  readonly subject: string;
  readonly headers: Readonly<Record<string, readonly string[]>>;
  /** The same headers in their original order, topmost (added last) first. */
  readonly headerLines: readonly HeaderLine[];
}

/** One header: lowercase name, unfolded raw value. */
export interface HeaderLine {
  readonly name: string;
  readonly value: string;
}

export type AuthResult = 'pass' | 'fail' | 'none';

/**
 * Authentication outcome for a message, produced by the AuthVerifier (milestone
 * 2).
 */
export interface AuthVerdict {
  readonly dkim: AuthResult;
  readonly spf: AuthResult;
  readonly dmarc: AuthResult;
  /**
   * Domain that passed DKIM/DMARC alignment with the From domain, or null if
   * none.
   */
  readonly alignedDomain: string | null;
}

export type DecisionReason =
  | { readonly kind: 'rule'; readonly ruleId: string; readonly source: string }
  | { readonly kind: 'forged-brand'; readonly brand: string }
  | { readonly kind: 'display-name-address'; readonly address: string }
  | { readonly kind: 'display-name-brand'; readonly brand: string }
  | { readonly kind: 'replied' }
  | { readonly kind: 'default' };

export interface Decision {
  readonly folder: Folder;
  readonly reason: DecisionReason;
}
