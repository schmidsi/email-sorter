import { parse } from 'yaml';
import {
  isFolder,
  type AuthVerdict,
  type Folder,
  type Message,
} from './domain.ts';
import { findDuplicate } from './util.ts';

export interface RuleMatch {
  /** Exact sender address, lowercase. */
  readonly from?: string;
  /** Sender domain, lowercase. Also matches subdomains. */
  readonly from_domain?: string;
  /** Value inside the angle brackets of the List-Id header, lowercase. */
  readonly list_id?: string;
  /** Case-insensitive regex tested against the full sender address. */
  readonly from_regex?: string;
  /** Case-insensitive regex tested against the subject. */
  readonly subject_regex?: string;
  /**
   * Header name (lowercase) → case-insensitive regex. Each header must be
   * present with a matching value.
   */
  readonly headers?: Readonly<Record<string, string>>;
}

export interface Rule {
  readonly id: string;
  readonly match: RuleMatch;
  /** Only match mail whose From domain passed DKIM/DMARC alignment. */
  readonly requireAuth: boolean;
  readonly action: Folder;
  /** "personal" or "community:<pack>". */
  readonly source: string;
  /**
   * ISO 639-1 code for language-specific rules (e.g. subject words). Untagged
   * rules always apply.
   */
  readonly language?: string;
}

export class RuleParseError extends Error {
  override name = 'RuleParseError';
}

const MATCH_KEYS = [
  'from',
  'from_domain',
  'list_id',
  'from_regex',
  'subject_regex',
  'headers',
  'require_auth',
] as const;

export function parseRules(text: string, source: string): Rule[] {
  const doc: unknown = parse(text);
  if (doc === null || doc === undefined) return [];
  if (!Array.isArray(doc))
    throw new RuleParseError(`${source}: expected a list of rules`);

  const rules = doc.map((raw: unknown, index) =>
    parseRule(raw, source, `${source}[${index}]`),
  );
  const duplicate = findDuplicate(rules.map((rule) => rule.id));
  if (duplicate !== undefined)
    throw new RuleParseError(`${source}: duplicate rule id "${duplicate}"`);
  return rules;
}

function parseRule(raw: unknown, source: string, where: string): Rule {
  if (!isRecord(raw)) throw new RuleParseError(`${where}: expected a mapping`);
  const { id, match, action, language } = raw;
  if (typeof id !== 'string' || id === '')
    throw new RuleParseError(`${where}: missing id`);
  if (!isFolder(action))
    throw new RuleParseError(`${where}: unknown action "${String(action)}"`);
  if (!isRecord(match)) throw new RuleParseError(`${where}: missing match`);

  const unknown = Object.keys(match).filter(
    (key) => !(MATCH_KEYS as readonly string[]).includes(key),
  );
  if (unknown.length > 0)
    throw new RuleParseError(
      `${where}: unknown match keys ${unknown.join(', ')}`,
    );

  const parsed: { -readonly [K in keyof RuleMatch]: RuleMatch[K] } = {};
  for (const key of ['from', 'from_domain', 'list_id'] as const) {
    const value = match[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || value === '')
      throw new RuleParseError(`${where}: ${key} must be a string`);
    parsed[key] = value.toLowerCase();
  }
  for (const key of ['from_regex', 'subject_regex'] as const) {
    if (match[key] !== undefined)
      parsed[key] = regex(match[key], `${where}: ${key}`);
  }
  if (match.headers !== undefined) {
    if (!isRecord(match.headers) || Object.keys(match.headers).length === 0) {
      throw new RuleParseError(
        `${where}: headers must map header names to regexes`,
      );
    }
    parsed.headers = Object.fromEntries(
      Object.entries(match.headers).map(([name, value]) => [
        name.toLowerCase(),
        regex(value, `${where}: headers.${name}`),
      ]),
    );
  }
  if (Object.keys(parsed).length === 0)
    throw new RuleParseError(`${where}: match needs at least one condition`);

  const requireAuth = match.require_auth ?? true;
  if (typeof requireAuth !== 'boolean')
    throw new RuleParseError(`${where}: require_auth must be a boolean`);

  if (language !== undefined && !isLanguageCode(language)) {
    throw new RuleParseError(
      `${where}: language must be a two-letter code like "de"`,
    );
  }

  const rule: Rule = { id, match: parsed, requireAuth, action, source };
  return language === undefined
    ? rule
    : { ...rule, language: language.toLowerCase() };
}

/** Keep untagged rules and rules for the given languages. */
export function selectLanguages(
  rules: readonly Rule[],
  languages: readonly string[],
): Rule[] {
  return rules.filter(
    (rule) => rule.language === undefined || languages.includes(rule.language),
  );
}

export function isLanguageCode(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z]{2}$/i.test(value);
}

function regex(value: unknown, where: string): string {
  if (typeof value !== 'string')
    throw new RuleParseError(`${where} must be a string`);
  try {
    RegExp(value, 'i'); // throws if invalid
  } catch {
    throw new RuleParseError(`${where} is not a valid regex`);
  }
  return value;
}

/**
 * The most specific rule matching the message, or undefined. Specificity comes
 * only from identity conditions (sender > list > domain); pattern conditions
 * narrow but don't rank. Ties go to the earlier rule.
 */
export function findMatchingRule(
  rules: readonly Rule[],
  message: Message,
  auth: AuthVerdict,
): Rule | undefined {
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
  const { from, from_domain, list_id, from_regex, subject_regex, headers } =
    rule.match;
  const domain = senderDomain(message);
  if (rule.requireAuth && !isAuthenticated(domain, auth)) return false;
  if (from !== undefined && message.from !== from) return false;
  if (from_domain !== undefined && !isSameOrSubdomain(domain, from_domain))
    return false;
  if (list_id !== undefined && listId(message) !== list_id) return false;
  if (from_regex !== undefined && !test(from_regex, message.from)) return false;
  if (subject_regex !== undefined && !test(subject_regex, message.subject))
    return false;
  for (const [name, pattern] of Object.entries(headers ?? {})) {
    if (
      !(message.headers[name] ?? []).some((value) =>
        test(pattern, value.trim()),
      )
    )
      return false;
  }
  return true;
}

function test(pattern: string, value: string): boolean {
  return new RegExp(pattern, 'i').test(value);
}

function specificity(match: RuleMatch): number {
  return (
    (match.from ? 4 : 0) + (match.list_id ? 2 : 0) + (match.from_domain ? 1 : 0)
  );
}

export function senderDomain(message: Message): string {
  return message.from.slice(message.from.lastIndexOf('@') + 1);
}

export function isAuthenticated(domain: string, auth: AuthVerdict): boolean {
  return (
    auth.alignedDomain !== null &&
    isSameOrSubdomain(domain, auth.alignedDomain.toLowerCase())
  );
}

export function isSameOrSubdomain(domain: string, parent: string): boolean {
  return domain === parent || domain.endsWith(`.${parent}`);
}

/**
 * The List-Id identifier: the part inside angle brackets, or the whole value.
 * Lowercase.
 */
export function listId(message: Message): string | undefined {
  const value = message.headers['list-id']?.[0];
  if (value === undefined) return undefined;
  const bracketed = /<([^>]+)>/.exec(value);
  return (bracketed?.[1] ?? value).trim().toLowerCase();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
