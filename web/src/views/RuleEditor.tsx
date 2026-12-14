import { useEffect, useState, type FormEvent } from 'react';
import type { RulePreview, RuleView } from '../../../src/dashboard.ts';
import type { Folder } from '../../../src/domain.ts';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { Time } from '@/components/bits';
import { createRule, previewRule, updateRule } from '@/lib/api';
import { useData } from '@/lib/data';
import { FOLDERS } from '@/lib/options';
import { previewLines, switchMatch } from '@/lib/rule-draft';
import { emptyForm, formOf, toInput, type RuleForm } from '@/lib/rules';

const TEXT_FIELDS = [
  ['from', 'From (exact address)'],
  ['from_domain', 'From domain (and subdomains)'],
  ['list_id', 'List-Id'],
  ['from_regex', 'From regex'],
  ['subject_regex', 'Subject regex'],
] as const;

interface Props {
  /** Absent when creating. */
  rule?: RuleView;
  /** Prefilled form for a new rule. */
  initial?: RuleForm;
  /** The sender the draft is about: adds an address or domain switch. */
  sender?: string;
  onDone: () => void;
  onCancel: () => void;
}

export function RuleEditor({ rule, initial, sender, onDone, onCancel }: Props) {
  const { rules, reloadRules } = useData();
  const [form, setForm] = useState<RuleForm>(
    rule
      ? formOf(rule)
      : (initial ?? { ...emptyForm, headers: [...emptyForm.headers] }),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<RuleForm>) => setForm({ ...form, ...patch });
  const preview = usePreview(form);
  const taken = rules.map((r) => r.id);
  const mode = form.from_domain === '' ? 'address' : 'domain';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const input = toInput(form);
      await (rule ? updateRule(rule, input) : createRule(input));
      reloadRules();
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const setHeader = (index: number, patch: Partial<RuleForm['headers'][0]>) =>
    set({
      headers: form.headers.map((h, i) =>
        i === index ? { ...h, ...patch } : h,
      ),
    });

  return (
    <form
      onSubmit={submit}
      className="max-w-3xl space-y-5 border border-foreground p-5"
    >
      <h2 className="font-semibold">{rule ? `Edit ${rule.id}` : 'New rule'}</h2>
      {rule?.file === 'learned.yaml' && (
        <p className="text-sm">
          This rule was learned and lives in learned.yaml. Saving moves it to
          manual.yaml, so learning never overwrites your edit.
        </p>
      )}
      {!rule && (
        <p className="text-sm">New rules are written to manual.yaml.</p>
      )}
      {sender && (
        <div className="flex items-center gap-3 text-sm">
          Match this sender by
          {(['address', 'domain'] as const).map((m) => (
            <Button
              key={m}
              type="button"
              size="sm"
              variant={mode === m ? 'default' : 'outline'}
              onClick={() => setForm(switchMatch(form, sender, m, taken))}
            >
              {m === 'address' ? 'exact address' : 'whole domain'}
            </Button>
          ))}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Id">
          <Input
            required
            value={form.id}
            onChange={(e) => set({ id: e.target.value })}
            className="font-mono"
          />
        </Field>
        <Field label="Action (target folder)">
          <Select
            value={form.action}
            onChange={(e) => set({ action: e.target.value as Folder })}
          >
            {FOLDERS.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </Select>
        </Field>
        {TEXT_FIELDS.map(([key, label]) => (
          <Field key={key} label={label}>
            <Input
              value={form[key]}
              onChange={(e) => set({ [key]: e.target.value })}
              className="font-mono"
            />
          </Field>
        ))}
        <Field label="Language (ISO 639-1, optional)">
          <Input
            value={form.language}
            onChange={(e) => set({ language: e.target.value })}
          />
        </Field>
      </div>
      <fieldset className="space-y-2">
        <legend className="mb-1 text-xs">Headers (name, regex)</legend>
        {form.headers.map((header, i) => (
          <div key={i} className="flex gap-2">
            <Input
              aria-label="Header name"
              placeholder="list-unsubscribe"
              value={header.name}
              onChange={(e) => setHeader(i, { name: e.target.value })}
              className="max-w-52 font-mono"
            />
            <Input
              aria-label="Header regex"
              placeholder="regex"
              value={header.value}
              onChange={(e) => setHeader(i, { value: e.target.value })}
              className="font-mono"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                set({ headers: form.headers.filter((_, j) => j !== i) })
              }
            >
              Remove
            </Button>
          </div>
        ))}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() =>
            set({ headers: [...form.headers, { name: '', value: '' }] })
          }
        >
          Add header
        </Button>
      </fieldset>
      <Preview preview={preview} action={form.action} />
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={form.requireAuth}
          onChange={(e) => set({ requireAuth: e.target.checked })}
          className="size-4 accent-foreground"
        />
        Require DKIM/DMARC alignment
      </label>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={busy}>
          Save
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        {error && (
          <p role="alert" className="border-l-2 border-foreground pl-3 text-sm">
            Error: {error}
          </p>
        )}
      </div>
    </form>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs">
      {label}
      {children}
    </label>
  );
}

type PreviewState =
  | { kind: 'ok'; preview: RulePreview }
  | { kind: 'error'; message: string }
  | null;

/** The preview of the draft, asked for 400 ms after the form last changed. */
function usePreview(form: RuleForm): PreviewState {
  const [state, setState] = useState<PreviewState>(null);
  const draft = JSON.stringify(toInput(form));
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      previewRule(JSON.parse(draft)).then(
        (preview) => current && setState({ kind: 'ok', preview }),
        (e: Error) =>
          current && setState({ kind: 'error', message: e.message }),
      );
    }, 400);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [draft]);
  return state;
}

function Preview({
  preview,
  action,
}: {
  preview: PreviewState;
  action: Folder;
}) {
  if (preview === null) return null;
  if (preview.kind === 'error')
    return <p className="text-xs text-muted-foreground">{preview.message}</p>;
  const { examples } = preview.preview;
  return (
    <div className="space-y-2 border-t border-border pt-3 text-sm">
      {previewLines(preview.preview, action).map((line) => (
        <p key={line}>{line}</p>
      ))}
      {examples.length > 0 && (
        <table className="w-full border-collapse text-xs">
          <tbody>
            {examples.map((e) => (
              <tr key={e.id} className="border-b border-border align-top">
                <td className="w-24 py-1 pr-3">
                  <Time iso={e.at} />
                </td>
                <td className="w-56 py-1 pr-3 font-mono break-all">{e.from}</td>
                <td className="py-1 pr-3">{e.subject}</td>
                <td className="w-24 py-1">{e.folder}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
