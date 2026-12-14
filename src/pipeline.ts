import type { AuthVerdict, Decision, Message } from './domain.ts';
import {
  findMatchingRule,
  isAuthenticated,
  isSameOrSubdomain,
  senderDomain,
  type Rule,
} from './rules.ts';

export interface PipelineContext {
  readonly personalRules: readonly Rule[];
  readonly communityRules: readonly Rule[];
  /**
   * Domains often impersonated (apple.com, paypal.com, ...). Unauthenticated
   * mail from them is spam.
   */
  readonly protectedBrands: readonly string[];
  /** Addresses the user wrote to (from Sent, lowercase): always the inbox. */
  readonly repliedTo?: ReadonlySet<string>;
}

/**
 * Decide where a message goes. Pure: same input, same decision.
 * Order: forged brand → authenticated personal rules → display-name checks →
 * remaining personal rules → people the user wrote to (Inbox) → community
 * rules (including the default pack) → Inbox.
 */
export function decide(
  message: Message,
  auth: AuthVerdict,
  context: PipelineContext,
): Decision {
  const domain = senderDomain(message);

  const brand = context.protectedBrands.find((b) =>
    isSameOrSubdomain(domain, b),
  );
  if (brand !== undefined && !isAuthenticated(domain, auth)) {
    return { folder: 'spam', reason: { kind: 'forged-brand', brand } };
  }

  // An authenticated personal rule is the user's explicit word on this sender,
  // e.g. a contact form that puts the visitor's address in the display name.
  const personal = findMatchingRule(context.personalRules, message, auth);
  if (personal?.requireAuth) return ruleDecision(personal);

  const suspicious = displayNameCheck(
    message,
    isAuthenticated(domain, auth),
    domain,
    context.protectedBrands,
  );
  if (suspicious !== undefined) return suspicious;

  if (personal !== undefined) return ruleDecision(personal);

  // Someone the user wrote to beats community rules, unless the mail failed
  // DMARC and may be forged.
  if (context.repliedTo?.has(message.from) && auth.dmarc !== 'fail')
    return { folder: 'inbox', reason: { kind: 'replied' } };

  const rule = findMatchingRule(context.communityRules, message, auth);
  if (rule !== undefined) return ruleDecision(rule);

  return { folder: 'inbox', reason: { kind: 'default' } };
}

function ruleDecision(rule: Rule): Decision {
  return {
    folder: rule.action,
    reason: { kind: 'rule', ruleId: rule.id, source: rule.source },
  };
}

/**
 * Spam if the display name shows a protected brand the sender isn't, or another
 * address and the sender is unauthenticated. Authenticated platforms often show
 * who they send for: "Studio info@studio.ch via Eversports"
 * <no-reply@eversports.com>.
 */
function displayNameCheck(
  message: Message,
  authenticated: boolean,
  domain: string,
  brands: readonly string[],
): Decision | undefined {
  const isBrand = (address: string) =>
    brands.some((b) => isSameOrSubdomain(address.split('@')[1] ?? '', b));
  const address = addressesIn(message.fromName).find(
    (a) => a !== message.from && (!authenticated || isBrand(a)),
  );
  if (address !== undefined)
    return {
      folder: 'spam',
      reason: { kind: 'display-name-address', address },
    };

  const words = message.fromName.toLowerCase().split(/[^a-z0-9]+/);
  const brand = brands.find(
    (b) => words.includes(brandName(b)) && !isSameOrSubdomain(domain, b),
  );
  if (brand !== undefined)
    return { folder: 'spam', reason: { kind: 'display-name-brand', brand } };
  return undefined;
}

/** "apple.com" → "apple". */
function brandName(domain: string): string {
  return domain.split('.')[0] ?? domain;
}

/** Email addresses appearing anywhere in a text, lowercased. */
function addressesIn(text: string): string[] {
  return (
    text.match(/[^\s<>()"',;:@]+@[^\s<>()"',;:@]+\.[a-z]{2,}/gi) ?? []
  ).map((a) => a.toLowerCase());
}
