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
 * Order: forged brand → personal rules → community rules → header heuristics → Inbox.
 */
export function decide(message: Message, auth: AuthVerdict, context: PipelineContext): Decision {
  const domain = senderDomain(message);

  const brand = context.protectedBrands.find((b) => isSameOrSubdomain(domain, b));
  if (brand !== undefined && !isAuthenticated(domain, auth)) {
    return { folder: 'spam', reason: { kind: 'forged-brand', brand } };
  }

  for (const rules of [context.personalRules, context.communityRules]) {
    const rule = findMatchingRule(rules, message, auth);
    if (rule !== undefined) {
      return { folder: rule.action, reason: { kind: 'rule', ruleId: rule.id, source: rule.source } };
    }
  }

  return headerHeuristic(message) ?? { folder: 'inbox', reason: { kind: 'default' } };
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
