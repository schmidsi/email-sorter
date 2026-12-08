import type { AuthVerdict, Decision, Message } from './domain.ts';
import { findMatchingRule, isAuthenticated, isSameOrSubdomain, senderDomain, type Rule } from './rules.ts';

export interface PipelineContext {
  readonly personalRules: readonly Rule[];
  readonly communityRules: readonly Rule[];
  /** Domains often impersonated (apple.com, paypal.com, ...). Unauthenticated mail from them is spam. */
  readonly protectedBrands: readonly string[];
}

/**
 * Decide where a message goes. Pure: same input, same decision.
 * Order: forged brand → authenticated personal rules → display-name checks → remaining personal rules →
 * community rules → header heuristics → Inbox.
 */
export function decide(message: Message, auth: AuthVerdict, context: PipelineContext): Decision {
  const domain = senderDomain(message);

  const brand = context.protectedBrands.find((b) => isSameOrSubdomain(domain, b));
  if (brand !== undefined && !isAuthenticated(domain, auth)) {
    return { folder: 'spam', reason: { kind: 'forged-brand', brand } };
  }

  // An authenticated personal rule is the user's explicit word on this sender, e.g. a contact form
  // that puts the visitor's address in the display name.
  const personal = findMatchingRule(context.personalRules, message, auth);
  if (personal?.requireAuth) return ruleDecision(personal);

  const suspicious = displayNameCheck(message, domain, context.protectedBrands);
  if (suspicious !== undefined) return suspicious;

  const rule = personal ?? findMatchingRule(context.communityRules, message, auth);
  if (rule !== undefined) return ruleDecision(rule);

  return headerHeuristic(message) ?? { folder: 'inbox', reason: { kind: 'default' } };
}

function ruleDecision(rule: Rule): Decision {
  return { folder: rule.action, reason: { kind: 'rule', ruleId: rule.id, source: rule.source } };
}

/** Spam if the display name shows another address, or a protected brand the sender isn't. */
function displayNameCheck(message: Message, domain: string, brands: readonly string[]): Decision | undefined {
  const address = addressesIn(message.fromName).find((a) => a !== message.from);
  if (address !== undefined) return { folder: 'spam', reason: { kind: 'display-name-address', address } };

  const words = message.fromName.toLowerCase().split(/[^a-z0-9]+/);
  const brand = brands.find((b) => words.includes(brandName(b)) && !isSameOrSubdomain(domain, b));
  if (brand !== undefined) return { folder: 'spam', reason: { kind: 'display-name-brand', brand } };
  return undefined;
}

/** "apple.com" → "apple". */
function brandName(domain: string): string {
  return domain.split('.')[0] ?? domain;
}

/** Email addresses appearing anywhere in a text, lowercased. */
function addressesIn(text: string): string[] {
  return (text.match(/[^\s<>()"',;:@]+@[^\s<>()"',;:@]+\.[a-z]{2,}/gi) ?? []).map((a) => a.toLowerCase());
}

function headerHeuristic(message: Message): Decision | undefined {
  const header = (name: string) => message.headers[name]?.[0]?.trim().toLowerCase();

  const autoSubmitted = header('auto-submitted');
  if (autoSubmitted !== undefined && autoSubmitted !== 'no') {
    return { folder: 'notifications', reason: { kind: 'heuristic', name: 'auto-submitted' } };
  }
  if (header('list-unsubscribe') !== undefined) {
    return { folder: 'newsletter', reason: { kind: 'heuristic', name: 'list-unsubscribe' } };
  }
  const precedence = header('precedence');
  if (precedence === 'bulk' || precedence === 'list') {
    return { folder: 'newsletter', reason: { kind: 'heuristic', name: 'precedence-bulk' } };
  }
  return undefined;
}
