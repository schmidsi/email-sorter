import type { RuleInput, RuleView } from '../../../src/dashboard.ts';
import type { Folder } from '../../../src/domain.ts';
import type { RuleMatch } from '../../../src/rules.ts';
import type { RuleRef } from './log-row.ts';

/** The conditions of a match, one short phrase each. */
export function matchSummary(match: RuleMatch): string[] {
  return [
    ...(match.from ? [`from ${match.from}`] : []),
    ...(match.from_domain ? [`domain ${match.from_domain}`] : []),
    ...(match.list_id ? [`list-id ${match.list_id}`] : []),
    ...(match.from_regex ? [`from ~ ${match.from_regex}`] : []),
    ...(match.subject_regex ? [`subject ~ ${match.subject_regex}`] : []),
    ...Object.entries(match.headers ?? {}).map(
      ([name, regex]) => `${name} ~ ${regex}`,
    ),
  ];
}

/**
 * The rule a log entry points at. Ids are only unique per file, so a source is
 * matched exactly. A bare id (user moves) prefers a learned rule.
 */
export function findRule(
  rules: readonly RuleView[],
  { id, source }: RuleRef,
): RuleView | undefined {
  const same = rules.filter((r) => r.id === id);
  return source === undefined
    ? (same.find((r) => r.file === 'learned.yaml') ?? same[0])
    : same.find((r) => r.source === source);
}

export interface HeaderRow {
  name: string;
  value: string;
}

/** The edit form's state: every field is text. */
export interface RuleForm {
  id: string;
  from: string;
  from_domain: string;
  list_id: string;
  from_regex: string;
  subject_regex: string;
  headers: HeaderRow[];
  requireAuth: boolean;
  action: Folder;
  language: string;
}

export const emptyForm: RuleForm = {
  id: '',
  from: '',
  from_domain: '',
  list_id: '',
  from_regex: '',
  subject_regex: '',
  headers: [{ name: '', value: '' }],
  requireAuth: true,
  action: 'inbox',
  language: '',
};

const TEXT_MATCHES = [
  'from',
  'from_domain',
  'list_id',
  'from_regex',
  'subject_regex',
] as const;

export function formOf(rule: RuleView): RuleForm {
  const headers = Object.entries(rule.match.headers ?? {}).map(
    ([name, value]) => ({ name, value }),
  );
  return {
    ...emptyForm,
    id: rule.id,
    ...Object.fromEntries(TEXT_MATCHES.map((k) => [k, rule.match[k] ?? ''])),
    headers: headers.length > 0 ? headers : emptyForm.headers,
    requireAuth: rule.requireAuth,
    action: rule.action,
    language: rule.language ?? '',
  };
}

/** Blank fields and header rows are left out; the API validates the rest. */
export function toInput(form: RuleForm): RuleInput {
  const match: Record<string, unknown> = {};
  for (const key of TEXT_MATCHES) {
    const value = form[key].trim();
    if (value !== '') match[key] = value;
  }
  const headers = form.headers
    .map(({ name, value }) => [name.trim(), value.trim()] as const)
    .filter(([name, value]) => name !== '' || value !== '');
  if (headers.length > 0) match.headers = Object.fromEntries(headers);
  const language = form.language.trim();
  return {
    id: form.id.trim(),
    match: match,
    requireAuth: form.requireAuth,
    action: form.action,
    ...(language !== '' && { language }),
  };
}

/** Deep link to a rule on the rules page. */
export const ruleHref = ({ source, id }: RuleRef & { source: string }) =>
  `/rules?${new URLSearchParams({ source, id })}`;
