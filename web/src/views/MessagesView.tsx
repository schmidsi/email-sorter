import { Fragment, useState } from 'react';
import type { MessageRow, SummaryResponse } from '../../../src/dashboard.ts';
import { Alerts, Breakable, Mono, RuleLink, Time } from '@/components/bits';
import { Chip, FilterBar, type Field } from '@/components/FilterBar';
import { fetchLogEntry, fetchMessages, fetchSummary } from '@/lib/api';
import { useData } from '@/lib/data';
import { toSearch, MESSAGE_KEYS, type Filters } from '@/lib/filters';
import { useFetch, useFilters, usePaged } from '@/lib/hooks';
import { authText, messageTime, outcome, reasonParts } from '@/lib/message-row';
import type { Folder } from '../../../src/domain.ts';
import { FOLDERS } from '@/lib/options';
import { resolveRun } from '@/lib/run-scope';
import { senderForm } from '@/lib/rule-draft';
import { Link } from '@/lib/router';
import { findRule, type RuleForm } from '@/lib/rules';
import { cn } from '@/lib/utils';
import { LoadMore } from './LoadMore';
import { RuleEditor } from './RuleEditor';

const STATUSES = ['moved', 'kept', 'failed', 'dry-run', 'pending'] as const;

const FIELDS: readonly Field[] = [
  { key: 'q', label: 'Search sender or subject', kind: 'text' },
  { key: 'account', label: 'Account', kind: 'account' },
  {
    key: 'folder',
    label: 'Folder',
    kind: 'select',
    options: FOLDERS.map((f) => [f, f] as const),
  },
  {
    key: 'status',
    label: 'Status',
    kind: 'select',
    options: STATUSES.map((s) => [s, s] as const),
  },
  { key: 'run', label: 'Run', kind: 'run' },
];

const COLUMNS = [
  'Date',
  'Account',
  'Sender',
  'Subject',
  'Folder',
  'Status',
  'Reason',
  '',
];

export function MessagesView() {
  const { version } = useData();
  const { filters, set } = useFilters(MESSAGE_KEYS);
  // "Last run" is the selected account's last run, not any account's.
  const lastRuns = useFetch(fetchSummary, 'all', version).data?.lastRuns;
  const run = resolveRun(filters.run, filters.account, lastRuns);
  const noRun = run === null;
  const { run: _, ...rest } = filters;
  const query: Filters = run ? { ...rest, run } : rest;
  const list = usePaged(
    (limit, cursor) =>
      noRun
        ? Promise.resolve({ items: [], next: null })
        : fetchMessages(query, limit, cursor).then((r) => ({
            items: r.messages,
            next: r.nextBefore,
          })),
    toSearch(query) + String(noRun),
    version,
  );
  const summary = useFetch(
    () => fetchSummary(run ?? undefined, filters.account),
    `${run} ${filters.account}`,
    version,
  ).data;
  const [editing, setEditing] = useState<{ id: number; form: RuleForm } | null>(
    null,
  );
  const { rules } = useData();

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Messages</h1>
      {summary && (
        <Alerts breaks={summary.breaks} warnings={summary.warnings} />
      )}
      <FilterBar fields={FIELDS} filters={filters} set={set} path="/" />
      <ActiveFilters filters={filters} set={set} />
      {summary && !noRun && <Summary summary={summary} filters={filters} />}
      {list.error && <p role="alert">Error: {list.error}</p>}
      {list.items === null && !list.error && (
        <p className="text-muted-foreground">Loading</p>
      )}
      {list.items !== null && (
        <>
          <table className="w-full table-fixed border-collapse text-[13px]">
            <colgroup>
              <col className="w-28" />
              <col className="w-16" />
              <col className="w-44" />
              <col />
              <col className="w-24" />
              <col className="w-16" />
              <col className="w-36" />
              <col className="w-20" />
            </colgroup>
            <thead>
              <tr className="border-b border-foreground text-left">
                {COLUMNS.map((c, i) => (
                  <th key={i} className="py-1.5 pr-3 font-semibold">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.items.map((row) => (
                <Fragment key={row.id}>
                  <Row
                    row={row}
                    onMakeRule={() =>
                      setEditing(
                        editing?.id === row.id
                          ? null
                          : {
                              id: row.id,
                              form: senderForm(
                                row.from,
                                row.folder as Folder,
                                rules.map((r) => r.id),
                                'address',
                              ),
                            },
                      )
                    }
                  />
                  {editing?.id === row.id && (
                    <tr className="border-b border-border">
                      <td colSpan={COLUMNS.length} className="py-4">
                        <RuleEditor
                          initial={editing.form}
                          sender={row.from}
                          onDone={() => setEditing(null)}
                          onCancel={() => setEditing(null)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
            </tbody>
          </table>
          {list.items.length === 0 && (
            <p className="text-muted-foreground">
              {noRun && lastRuns
                ? `No runs recorded for ${filters.account}.`
                : 'No messages.'}
            </p>
          )}
          <LoadMore list={list} />
        </>
      )}
    </div>
  );
}

/** Filters that have no input: a rule and a sender, from links. */
function ActiveFilters({
  filters,
  set,
}: {
  filters: Filters;
  set: (patch: Filters) => void;
}) {
  return (
    <div className="flex gap-3 empty:hidden">
      {filters.rule && (
        <Chip
          label={`rule ${filters.rule}`}
          onClear={() => set({ rule: '', ruleSource: '' })}
        />
      )}
      {filters.sender && (
        <Chip
          label={`sender ${filters.sender}`}
          onClear={() => set({ sender: '' })}
        />
      )}
    </div>
  );
}

/** Counts of the selected run (or everything), each a link to its list. */
function Summary({
  summary,
  filters,
}: {
  summary: SummaryResponse;
  filters: Filters;
}) {
  const { tally } = summary;
  const link = (patch: Filters) => `/${toSearch({ ...filters, ...patch })}`;
  const failed = tally.statuses.failed ?? 0;
  return (
    <p className="text-sm leading-7">
      {tally.total} messages{tally.total > 0 && ': '}
      {Object.entries(tally.folders).map(([folder, count], i) => (
        <span key={folder}>
          {i > 0 && ', '}
          <Link href={link({ folder })}>
            {folder} {count}
          </Link>
        </span>
      ))}
      {failed > 0 && (
        <>
          {'. '}
          <Link
            href={link({ status: 'failed' })}
            className="font-semibold text-destructive"
          >
            {failed} failed
          </Link>
        </>
      )}
    </p>
  );
}

function Row({ row, onMakeRule }: { row: MessageRow; onMakeRule: () => void }) {
  const [open, setOpen] = useState(false);
  const { rules } = useData();
  const time = messageTime(row);
  const failed = row.status === 'failed';
  const reason = row.reason;
  const ref =
    reason?.kind === 'rule'
      ? { id: String(reason.ruleId), source: String(reason.source) }
      : undefined;
  return (
    <>
      <tr
        className={cn(
          'cursor-pointer border-b border-border align-top hover:bg-muted',
          failed && 'text-destructive',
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
          <span title={time.kind}>
            <Time iso={time.iso} />
          </span>
          {time.kind === 'sorted at' && (
            <span className="text-muted-foreground"> (sorted)</span>
          )}
        </td>
        <td className="py-1 pr-3 break-words">{row.account}</td>
        <td className="py-1 pr-3" title={row.from}>
          <Link
            href={`/${toSearch({ sender: row.from })}`}
            onClick={(e) => e.stopPropagation()}
            className="no-underline hover:underline"
          >
            <Mono text={row.from} />
          </Link>
        </td>
        <td className="py-1 pr-3 break-words">{row.subject}</td>
        <td className="py-1 pr-3">{row.folder}</td>
        <td className="py-1 pr-3">{row.status}</td>
        <td className="py-1 pr-3" onClick={(e) => e.stopPropagation()}>
          {ref ? (
            <RuleLink rule={ref} rules={rules} />
          ) : (
            <span className="text-xs">
              {(reason?.kind as string | undefined) ?? ''}
            </span>
          )}
        </td>
        <td className="py-1" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className="underline underline-offset-2"
            onClick={onMakeRule}
          >
            Make a rule
          </button>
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

function Details({ row }: { row: MessageRow }) {
  const { rules, version } = useData();
  const ref =
    row.reason?.kind === 'rule'
      ? { id: String(row.reason.ruleId), source: String(row.reason.source) }
      : undefined;
  const rule = ref && findRule(rules, ref);
  const lines = [row.id, row.outcomeLine].filter((n) => n !== undefined);
  const raw = useFetch(
    () => Promise.all(lines.map(fetchLogEntry)),
    lines.join(','),
    version,
  ).data;
  const time = messageTime(row);
  return (
    <div className="space-y-3 text-sm">
      <p>
        {reasonParts(row, rule).map((part, i) =>
          typeof part === 'string' ? (
            <Fragment key={i}>{part}</Fragment>
          ) : (
            <RuleLink key={i} rule={part} rules={rules} />
          ),
        )}{' '}
        {outcome(row)}
      </p>
      <p className="text-xs">
        Auth: <span className="font-mono">{authText(row.auth)}</span>
      </p>
      <p className="text-xs">
        {time.kind === 'mail date' ? 'Mail date' : 'Sorted at'}:{' '}
        <Time iso={time.iso} />
        {row.messageId && (
          <>
            {' '}
            | Message-Id: <Breakable text={row.messageId} />
          </>
        )}
      </p>
      <pre className="overflow-x-auto text-xs">
        {raw
          ? JSON.stringify(
              raw.map((r) => r.entry),
              null,
              2,
            )
          : 'Loading'}
      </pre>
    </div>
  );
}
