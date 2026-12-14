import { Fragment, useEffect, useState, type FormEvent } from 'react';
import type { LogResponse, RuleView } from '../../../src/dashboard.ts';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { fetchLog, fetchRules } from '@/lib/api';
import {
  FILTER_KEYS,
  parseFilters,
  toSearch,
  type LogFilters,
} from '@/lib/filters';
import { toRow, type LogRow } from '@/lib/log-row';
import { EVENTS, FOLDERS } from '@/lib/options';
import { Link, navigate } from '@/lib/router';
import { findRule, ruleHref } from '@/lib/rules';
import { cn } from '@/lib/utils';

const COLUMNS = [
  'Time (UTC)',
  'Event',
  'Account',
  'Sender',
  'Subject',
  'Folder',
  'Reason',
];

export function LogView({ search }: { search: string }) {
  const filters = parseFilters(search);
  const [log, setLog] = useState<LogResponse | null>(null);
  const [rules, setRules] = useState<readonly RuleView[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [paging, setPaging] = useState(false);

  useEffect(() => {
    let current = true;
    setError(null);
    fetchLog(parseFilters(search)).then(
      (data) => current && setLog(data),
      (e: Error) => current && setError(e.message),
    );
    return () => {
      current = false;
    };
  }, [search]);

  useEffect(() => {
    fetchRules().then(setRules, () => setRules([]));
  }, []);

  const loadOlder = async () => {
    if (log?.nextBefore == null) return;
    setPaging(true);
    try {
      const older = await fetchLog(filters, log.nextBefore);
      setLog({ ...older, entries: [...log.entries, ...older.entries] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPaging(false);
    }
  };

  const rows = log?.entries.map(toRow) ?? [];
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Log</h1>
      {log?.breaks.map((b) => (
        <p
          key={b.line}
          role="alert"
          className="border-l-4 border-destructive pl-3 font-semibold text-destructive"
        >
          Chain break at line {b.line}: {b.error}
        </p>
      ))}
      <Filters filters={filters} key={search} />
      {error && <p role="alert">Error: {error}</p>}
      {log === null && !error && (
        <p className="text-muted-foreground">Loading</p>
      )}
      {log !== null && (
        <>
          <table className="w-full table-fixed border-collapse text-[13px]">
            <colgroup>
              <col className="w-36" />
              <col className="w-28" />
              <col className="w-24" />
              <col className="w-52" />
              <col />
              <col className="w-28" />
              <col className="w-52" />
            </colgroup>
            <thead>
              <tr className="border-b border-foreground text-left">
                {COLUMNS.map((c) => (
                  <th key={c} className="py-1.5 pr-3 font-semibold">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Entry key={row.line} row={row} rules={rules} />
              ))}
            </tbody>
          </table>
          {rows.length === 0 && (
            <p className="text-muted-foreground">No entries.</p>
          )}
          {log.nextBefore !== null && (
            <Button variant="outline" onClick={loadOlder} disabled={paging}>
              Load older
            </Button>
          )}
        </>
      )}
    </div>
  );
}

function Filters({ filters }: { filters: LogFilters }) {
  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const next: LogFilters = {};
    for (const key of FILTER_KEYS)
      next[key] = (data.get(key) as string | null) ?? '';
    navigate(`/log${toSearch(next)}`);
  };
  const field = (label: string, control: React.ReactNode) => (
    <label className="flex flex-col gap-1 text-xs">
      {label}
      {control}
    </label>
  );
  return (
    <form
      onSubmit={apply}
      onChange={(e) => {
        if (e.target instanceof HTMLSelectElement)
          e.currentTarget.requestSubmit();
      }}
      className="flex flex-wrap items-end gap-4"
    >
      {field(
        'Account',
        <Input name="account" defaultValue={filters.account ?? ''} />,
      )}
      {field(
        'Event',
        <Select name="event" defaultValue={filters.event ?? ''}>
          <option value="">all</option>
          {EVENTS.map((e) => (
            <option key={e}>{e}</option>
          ))}
        </Select>,
      )}
      {field(
        'Folder',
        <Select name="folder" defaultValue={filters.folder ?? ''}>
          <option value="">all</option>
          {FOLDERS.map((f) => (
            <option key={f}>{f}</option>
          ))}
        </Select>,
      )}
      {field(
        'Rule id',
        <Input
          name="rule"
          defaultValue={filters.rule ?? ''}
          className="font-mono"
        />,
      )}
      <Button type="submit">Filter</Button>
      <Link href="/log" className="self-center text-sm">
        Clear
      </Link>
    </form>
  );
}

function Entry({ row, rules }: { row: LogRow; rules: readonly RuleView[] }) {
  const [open, setOpen] = useState(false);
  const target = row.rule && findRule(rules, row.rule);
  const broken = row.event === 'chain-break';
  return (
    <Fragment>
      <tr
        className={cn(
          'cursor-pointer border-b border-border align-top hover:bg-muted',
          broken && 'text-destructive',
        )}
        onClick={() => setOpen(!open)}
      >
        <td className="py-1 pr-3 font-mono text-xs">
          <button
            type="button"
            aria-expanded={open}
            className="mr-1 inline-block w-3 text-left"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(!open);
            }}
          >
            {open ? '-' : '+'}
          </button>
          {row.time}
        </td>
        <td className="py-1 pr-3">{row.event}</td>
        <td className="py-1 pr-3 break-words">{row.account}</td>
        <td className="py-1 pr-3 font-mono text-xs break-all">{row.sender}</td>
        <td className="py-1 pr-3 break-words">{row.subject}</td>
        <td className="py-1 pr-3">{row.folder}</td>
        <td
          className="py-1 pr-3 break-words"
          onClick={(e) => e.stopPropagation()}
        >
          {target ? (
            <Link href={ruleHref(target)} className="font-mono text-xs">
              {row.reason}
            </Link>
          ) : (
            <span className={row.rule ? 'font-mono text-xs' : undefined}>
              {row.reason}
            </span>
          )}
        </td>
      </tr>
      {open && (
        <tr className="border-b border-border bg-muted">
          <td colSpan={COLUMNS.length} className="px-3 py-3">
            <Details row={row} />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

function Details({ row }: { row: LogRow }) {
  const { auth } = row;
  return (
    <div className="space-y-3">
      {(auth || row.event === 'decision') && (
        <p className="text-xs">
          Auth:{' '}
          {auth ? (
            <span className="font-mono">
              dkim {auth.dkim ?? '-'}, spf {auth.spf ?? '-'}, dmarc{' '}
              {auth.dmarc ?? '-'}, aligned domain{' '}
              {auth.aligned_domain ?? 'none'}
            </span>
          ) : (
            'not recorded'
          )}
        </p>
      )}
      <pre className="overflow-x-auto text-xs">
        {JSON.stringify(row.entry, null, 2)}
      </pre>
    </div>
  );
}
