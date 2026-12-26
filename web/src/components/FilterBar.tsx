import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { splitAccounts } from '@/lib/accounts';
import { fetchAccounts, fetchRuns } from '@/lib/api';
import { useData } from '@/lib/data';
import type { Filters } from '@/lib/filters';
import { runLabel } from '@/lib/format';
import { useFetch } from '@/lib/hooks';
import { navigate } from '@/lib/router';
import { cn } from '@/lib/utils';

type Option = readonly [value: string, label: string];

export type Field =
  | { key: string; label: string; kind: 'text'; mono?: boolean }
  | {
      key: string;
      label: string;
      kind: 'select';
      options: readonly Option[];
      /** What the empty value means. Defaults to "all". */
      any?: string;
    }
  | { key: string; label: string; kind: 'account' | 'run' };

interface Props {
  fields: readonly Field[];
  filters: Filters;
  set: (patch: Filters) => void;
  /** Where "Clear" goes. */
  path: string;
}

/**
 * Filters that apply as you type: text is debounced, selects apply at once.
 * The URL is the state; this only edits it.
 */
export function FilterBar({ fields, filters, set, path }: Props) {
  const { version } = useData();
  const accounts = useFetch(fetchAccounts, 'accounts', version).data;
  const runs = useFetch(
    () => fetchRuns(filters.account),
    `runs ${filters.account ?? ''}`,
    version,
  ).data;

  const { current, earlier } = splitAccounts(accounts ?? []);

  const options = (field: Field): readonly Option[] => {
    if (field.kind === 'select') return field.options;
    if (field.kind === 'account')
      return current.map((a) => [a.account, a.account] as const);
    if (field.kind === 'run')
      return [
        ['last', 'last run'],
        ...(runs ?? []).map((r) => [r.run, runLabel(r)] as const),
      ];
    return [];
  };

  return (
    <div className="grid grid-cols-2 items-end gap-4 sm:flex sm:flex-wrap">
      {fields.map((field) => (
        <label
          key={field.key}
          className={cn(
            'flex min-w-0 flex-col gap-1 text-xs',
            field.kind === 'text' && 'max-sm:col-span-2',
          )}
        >
          {field.label}
          {field.kind === 'text' ? (
            <TextField
              value={filters[field.key] ?? ''}
              onChange={(value) => set({ [field.key]: value })}
              {...(field.mono && { className: 'font-mono' })}
            />
          ) : (
            <Select
              value={filters[field.key] ?? ''}
              onChange={(e) => set({ [field.key]: e.target.value })}
              className="sm:max-w-64"
            >
              <option value="">
                {field.kind === 'select' ? (field.any ?? 'all') : 'all'}
              </option>
              {options(field).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
              {field.kind === 'account' && earlier.length > 0 && (
                <optgroup label="Earlier names">
                  {earlier.map((a) => (
                    <option key={a.account}>{a.account}</option>
                  ))}
                </optgroup>
              )}
            </Select>
          )}
        </label>
      ))}
      {Object.keys(filters).length > 0 && (
        <Button variant="outline" onClick={() => navigate(path)}>
          Clear
        </Button>
      )}
    </div>
  );
}

function TextField({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  useEffect(() => {
    if (text === value) return undefined;
    const timer = setTimeout(() => onChange(text), 250);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <Input
      value={text}
      onChange={(e) => setText(e.target.value)}
      {...(className && { className })}
    />
  );
}

/** A filter that has no input of its own (rule, sender): shown with a clear. */
export function Chip({
  label,
  onClear,
}: {
  label: string;
  onClear: () => void;
}) {
  return (
    <span className="inline-flex items-center gap-2 border border-foreground px-2 py-1 text-xs">
      {label}
      <button type="button" aria-label="Remove filter" onClick={onClear}>
        x
      </button>
    </span>
  );
}
