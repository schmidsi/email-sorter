import { parse } from 'yaml';
import { isFolder, type AuthVerdict, type Folder, type Message } from './domain.ts';
import { findDuplicate } from './util.ts';

export interface RuleMatch {
  /** Exact sender address, lowercase. */
  readonly from?: string;
  /** Sender domain, lowercase. Also matches subdomains. */
  readonly from_domain?: string;
  /** Value inside the angle brackets of the List-Id header, lowercase. */
  readonly list_id?: string;
  /** Case-insensitive regex tested against the subject. */
  readonly subject_regex?: string;
}

export interface Rule {
  readonly id: string;
  readonly match: RuleMatch;
  /** Only match mail whose From domain passed DKIM/DMARC alignment. */
  readonly requireAuth: boolean;
  readonly action: Folder;
  /** "personal" or "community:<pack>". */
  readonly source: string;
}

export class RuleParseError extends Error {
  override name = 'RuleParseError';
}

const MATCH_KEYS = ['from', 'from_domain', 'list_id', 'subject_regex', 'require_auth'] as const;

export function parseRules(text: string, source: string): Rule[] {
  const doc: unknown = parse(text);
  if (doc === null || doc === undefined) return [];
  if (!Array.isArray(doc)) throw new RuleParseError(`${source}: expected a list of rules`);

  const rules = doc.map((raw: unknown, index) => parseRule(raw, source, `${source}[${index}]`));
  const duplicate = findDuplicate(rules.map((rule) => rule.id));
  if (duplicate !== undefined) throw new RuleParseError(`${source}: duplicate rule id "${duplicate}"`);
  return rules;
}

function parseRule(raw: unknown, source: string, where: string): Rule {
  if (!isRecord(raw)) throw new RuleParseError(`${where}: expected a mapping`);
  const { id, match, action } = raw;
  if (typeof id !== 'string' || id === '') throw new RuleParseError(`${where}: missing id`);
  if (!isFolder(action)) throw new RuleParseError(`${where}: unknown action "${String(action)}"`);
  if (!isRecord(match)) throw new RuleParseError(`${where}: missing match`);

  const unknown = Object.keys(match).filter((key) => !(MATCH_KEYS as readonly string[]).includes(key));
  if (unknown.length > 0) throw new RuleParseError(`${where}: unknown match keys ${unknown.join(', ')}`);

  const parsed: { -readonly [K in keyof RuleMatch]: string } = {};
  for (const key of ['from', 'from_domain', 'list_id'] as const) {
    const value = match[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || value === '') throw new RuleParseError(`${where}: ${key} must be a string`);
    parsed[key] = value.toLowerCase();
  }
  const subjectRegex = match.subject_regex;
  if (subjectRegex !== undefined) {
    if (typeof subjectRegex !== 'string') throw new RuleParseError(`${where}: subject_regex must be a string`);
    try {
      new RegExp(subjectRegex, 'i');
    } catch {
      throw new RuleParseError(`${where}: invalid subject_regex`);
    }
    parsed.subject_regex = subjectRegex;
  }
  if (Object.keys(parsed).length === 0) throw new RuleParseError(`${where}: match needs at least one condition`);

  const requireAuth = match.require_auth ?? true;
  if (typeof requireAuth !== 'boolean') throw new RuleParseError(`${where}: require_auth must be a boolean`);

  return { id, match: parsed, requireAuth, action, source };
}

/** The most specific rule matching the message, or undefined. Ties go to the earlier rule. */
export function findMatchingRule(rules: readonly Rule[], message: Message, auth: AuthVerdict): Rule | undefined {
  let best: Rule | undefined;
  let bestScore = -1;
  for (const rule of rules) {
    if (!matches(rule, message, auth)) continue;
    const score = specificity(rule.match);
    if (score > bestScore) {
      best = rule;
      bestScore = score;
    }
  }
  return best;
}

function matches(rule: Rule, message: Message, auth: AuthVerdict): boolean {
  const { from, from_domain, list_id, subject_regex } = rule.match;
  const domain = senderDomain(message);
  if (rule.requireAuth && !isAuthenticated(domain, auth)) return false;
  if (from !== undefined && message.from !== from) return false;
  if (from_domain !== undefined && !isSameOrSubdomain(domain, from_domain)) return false;
  if (list_id !== undefined && listId(message) !== list_id) return false;
  if (subject_regex !== undefined && !new RegExp(subject_regex, 'i').test(message.subject)) return false;
  return true;
}

/** Sender address beats domain; each extra condition breaks ties. */
function specificity(match: RuleMatch): number {
  const conditions = [match.from, match.from_domain, match.list_id, match.subject_regex].filter(
    (value) => value !== undefined,
  ).length;
  return (match.from !== undefined ? 100 : 0) + conditions;
}

export function senderDomain(message: Message): string {
  return message.from.slice(message.from.lastIndexOf('@') + 1);
}

export function isAuthenticated(domain: string, auth: AuthVerdict): boolean {
  return auth.alignedDomain !== null && isSameOrSubdomain(domain, auth.alignedDomain.toLowerCase());
}

export function isSameOrSubdomain(domain: string, parent: string): boolean {
  return domain === parent || domain.endsWith(`.${parent}`);
}

/** The List-Id identifier: the part inside angle brackets, or the whole value. Lowercase. */
export function listId(message: Message): string | undefined {
  const value = message.headers['list-id']?.[0];
  if (value === undefined) return undefined;
  const bracketed = /<([^>]+)>/.exec(value);
  return (bracketed?.[1] ?? value).trim().toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
