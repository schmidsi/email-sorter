import type { RulePreview, RuleView } from '../../../src/dashboard.ts';
import type { Folder } from '../../../src/domain.ts';
import { emptyForm, formOf, type RuleForm } from './rules.ts';

export type SenderMode = 'address' | 'domain';

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** The part after the last @ (the whole text if there is none). */
const domainOf = (sender: string) => sender.slice(sender.lastIndexOf('@') + 1);

/** The first of `base`, `base-2`, `base-3`, ... not in `taken`. */
function unique(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) return base;
  for (let n = 2; ; n++)
    if (!taken.includes(`${base}-${n}`)) return `${base}-${n}`;
}

/** A readable id derived from a sender address or domain. */
export function suggestId(sender: string, taken: readonly string[]): string {
  return unique(slug(sender) || 'rule', taken);
}

const idFor = (sender: string, mode: SenderMode, taken: readonly string[]) =>
  suggestId(mode === 'domain' ? domainOf(sender) : sender, taken);

const senderFields = (sender: string, mode: SenderMode) =>
  mode === 'domain'
    ? { from: '', from_domain: domainOf(sender) }
    : { from: sender, from_domain: '' };

/** A new rule for a sender's mail: the exact address, or its domain. */
export function senderForm(
  sender: string,
  folder: Folder,
  taken: readonly string[],
  mode: SenderMode,
): RuleForm {
  return {
    ...emptyForm,
    headers: [...emptyForm.headers],
    ...senderFields(sender, mode),
    id: idFor(sender, mode, taken),
    action: folder,
  };
}

/**
 * Switches a sender form between address and domain. The id follows unless the
 * user typed their own.
 */
export function switchMatch(
  form: RuleForm,
  sender: string,
  mode: SenderMode,
  taken: readonly string[],
): RuleForm {
  const other: SenderMode = mode === 'domain' ? 'address' : 'domain';
  const generated = form.id === idFor(sender, other, taken);
  return {
    ...form,
    ...senderFields(sender, mode),
    ...(generated && { id: idFor(sender, mode, taken) }),
  };
}

/** A personal copy of a (community) rule under a new id. */
export function overrideForm(
  rule: RuleView,
  taken: readonly string[],
): RuleForm {
  return { ...formOf(rule), id: unique(`${rule.id}-mine`, taken) };
}

/** What a rule preview says, as sentences. */
export function previewLines(preview: RulePreview, action: Folder): string[] {
  const { matches, considered, sameFolder, ignored, skippedNoAuth } = preview;
  if (!preview.evaluable)
    return [
      'Nothing to check against the log: it only knows sender and subject.',
    ];
  return [
    matches === 0
      ? `Would not have matched any of ${considered} past messages.`
      : `Would have matched ${matches} of ${considered} past messages` +
        ` (${sameFolder} already went to ${action}).`,
    ...(ignored.length > 0
      ? [
          `The log does not record ${ignored.join(', ')}, so those conditions are not checked.`,
        ]
      : []),
    ...(skippedNoAuth > 0
      ? [
          `${skippedNoAuth} messages without a recorded auth verdict were skipped.`,
        ]
      : []),
  ];
}
