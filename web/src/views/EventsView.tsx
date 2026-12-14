import { useState } from 'react';
import { Alerts, RuleLink, Time } from '@/components/bits';
import { Chip, FilterBar, type Field } from '@/components/FilterBar';
import { fetchLog, fetchSummary } from '@/lib/api';
import { useData } from '@/lib/data';
import { FILTER_KEYS, toSearch } from '@/lib/filters';
import { useFetch, useFilters, usePaged } from '@/lib/hooks';
import { authText } from '@/lib/message-row';
import { toRow, type LogRow } from '@/lib/log-row';
import { EVENTS, FOLDERS } from '@/lib/options';
import { cn } from '@/lib/utils';
import { LoadMore } from './LoadMore';

const FIELDS: readonly Field[] = [
  { key: 'account', label: 'Account', kind: 'account' },
  {
    key: 'event',
    label: 'Event',
    kind: 'select',
    options: EVENTS.map((e) => [e, e] as const),
  },
  {
    key: 'folder',
    label: 'Folder',
    kind: 'select',
    options: FOLDERS.map((f) => [f, f] as const),
  },
  { key: 'run', label: 'Run', kind: 'run' },
  { key: 'rule', label: 'Rule id', kind: 'text', mono: true },
];

const COLUMNS = [
  'Time',
  'Event',
  'Account',
  'Sender',
  'Subject',
  'Folder',
  'Reason',
];

/** The raw audit log: rule changes, folder creation, warnings, tamper checks. */
export function EventsView() {
  const { version } = useData();
  const { filters, set } = useFilters(FILTER_KEYS);
  const list = usePaged(
    (limit, cursor) =>
      fetchLog(filters, limit, cursor).then((r) => ({
        items: r.entries,
        next: r.nextBefore,
      })),
    toSearch(filters),
    version,
  );
  const breaks = useFetch(fetchSummary, '', version).data?.breaks ?? [];
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Events</h1>
      <Alerts breaks={breaks} warnings={[]} />
      <FilterBar fields={FIELDS} filters={filters} set={set} path="/events" />
      {filters.ruleSource && (
        <Chip
          label={`rule source ${filters.ruleSource}`}
          onClear={() => set({ ruleSource: '' })}
        />
      )}
      {list.error && <p role="alert">Error: {list.error}</p>}
      {list.items === null && !list.error && (
        <p className="text-muted-foreground">Loading</p>
      )}
      {list.items !== null && (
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
              {list.items.map((e) => (
                <Entry key={e.line} row={toRow(e)} />
              ))}
            </tbody>
          </table>
          {list.items.length === 0 && (
            <p className="text-muted-foreground">No entries.</p>
          )}
          <LoadMore list={list} />
        </>
      )}
    </div>
  );
}

function Entry({ row }: { row: LogRow }) {
  const [open, setOpen] = useState(false);
  const broken = row.event === 'chain-break';
  const failed = row.event === 'move-failed';
  return (
    <>
      <tr
        className={cn(
          'cursor-pointer border-b border-border align-top hover:bg-muted',
          (broken || failed) && 'text-destructive',
        )}
        onClick={() => setOpen(!open)}
      >
        <td className="py-1 pr-3 text-xs">
          <button
            type="button"
            aria-expanded={open}
            className="mr-1 inline-block w-3 text-left font-mono"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(!open);
            }}
          >
            {open ? '-' : '+'}
          </button>
          <Time iso={row.entry.at as string | undefined} />
        </td>
        <td className="py-1 pr-3">{row.event}</td>
        <td className="py-1 pr-3 break-words">{row.account}</td>
        <td className="py-1 pr-3 font-mono text-xs break-all">{row.sender}</td>
        <td className="py-1 pr-3 break-words">{row.subject}</td>
        <td className="py-1 pr-3">{row.folder}</td>
        <td className="py-1 pr-3" onClick={(e) => e.stopPropagation()}>
          {row.rule ? (
            <RuleLink rule={row.rule} label={row.reason} />
          ) : (
            row.reason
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
    </>
  );
}

function Details({ row }: { row: LogRow }) {
  const { auth } = row;
  return (
    <div className="space-y-3">
      {(auth || row.event === 'decision') && (
        <p className="text-xs">
          Auth: <span className="font-mono">{authText(auth)}</span>
        </p>
      )}
      <pre className="overflow-x-auto text-xs">
        {JSON.stringify(row.entry, null, 2)}
      </pre>
    </div>
  );
}
