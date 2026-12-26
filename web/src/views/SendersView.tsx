import { Fragment, useState } from 'react';
import { Mono, RuleLink, Time } from '@/components/bits';
import { Cell, DataTable, type Column } from '@/components/table';
import { FilterBar, type Field } from '@/components/FilterBar';
import { fetchSenders } from '@/lib/api';
import { useData } from '@/lib/data';
import { SENDER_KEYS, toSearch } from '@/lib/filters';
import { useFetch, useFilters, usePaged } from '@/lib/hooks';
import { noRepliesRecorded, repliedCell } from '@/lib/senders';
import { FOLDERS } from '@/lib/options';
import { senderForm } from '@/lib/rule-draft';
import { Link } from '@/lib/router';
import type { SenderRow } from '../../../src/dashboard.ts';
import type { Folder } from '../../../src/domain.ts';
import { LoadMore } from './LoadMore';
import { RuleEditor } from './RuleEditor';

const FIELDS: readonly Field[] = [
  { key: 'q', label: 'Search sender', kind: 'text' },
  { key: 'account', label: 'Account', kind: 'account' },
  {
    key: 'folder',
    label: 'Has mail in folder',
    kind: 'select',
    options: FOLDERS.map((f) => [f, f] as const),
  },
  {
    key: 'replied',
    label: 'Replied',
    kind: 'select',
    options: [
      ['yes', 'yes'],
      ['no', 'no'],
    ],
  },
  {
    key: 'sort',
    label: 'Sort by',
    kind: 'select',
    any: 'most mail',
    options: [['last', 'latest mail']],
  },
];

const COLUMNS: readonly Column[] = [
  { label: 'Sender', width: 'w-56' },
  { label: 'Mail', width: 'w-16' },
  { label: 'Folders' },
  { label: 'First mail', width: 'w-28' },
  { label: 'Last mail', width: 'w-28' },
  { label: 'Replied', width: 'w-24' },
  { label: 'Rules', width: 'w-52' },
  { width: 'w-24' },
];

export function SendersView() {
  const { version, rules } = useData();
  const { filters, set } = useFilters(SENDER_KEYS);
  const list = usePaged(
    (limit, cursor) =>
      fetchSenders(filters, limit, cursor).then((r) => ({
        items: r.senders,
        next: r.nextOffset,
      })),
    toSearch(filters),
    version,
  );
  const [editing, setEditing] = useState<string | null>(null);
  const unfiltered = useFetch(
    () => fetchSenders({}, 100).then((r) => r.senders),
    'unfiltered',
    version,
  ).data;

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Senders</h1>
      <FilterBar fields={FIELDS} filters={filters} set={set} path="/senders" />
      {unfiltered && noRepliesRecorded(unfiltered) && (
        <p className="text-sm text-muted-foreground">
          Replies are recorded by the sorter from the Sent folder on live runs.
          None are recorded yet, so an empty Replied column does not mean you
          never replied.
        </p>
      )}
      {list.error && <p role="alert">Error: {list.error}</p>}
      {list.items === null && !list.error && (
        <p className="text-muted-foreground">Loading</p>
      )}
      {list.items !== null && (
        <>
          <DataTable columns={COLUMNS}>
            <tbody>
              {list.items.map((s) => {
                const top = Object.entries(s.folders).toSorted(
                  (a, b) => b[1] - a[1],
                );
                return (
                  <Fragment key={s.sender}>
                    <tr className="border-b border-border align-top">
                      <Cell wide className="py-1.5 pr-3" title={s.sender}>
                        <Link
                          href={`/${toSearch({ sender: s.sender })}`}
                          className="no-underline hover:underline"
                        >
                          <Mono text={s.sender} />
                        </Link>
                      </Cell>
                      <Cell label="Mail" className="py-1.5 pr-3 max-lg:order-1">
                        {s.count}
                      </Cell>
                      <Cell wide className="py-1.5 pr-3">
                        {top.map(([f, n]) => `${f} ${n}`).join(', ')}
                      </Cell>
                      <Cell
                        label="First"
                        className="py-1.5 pr-3 max-lg:order-1"
                      >
                        <Time iso={s.firstSeen} />
                      </Cell>
                      <Cell label="Last" className="py-1.5 pr-3 max-lg:order-1">
                        <Time iso={s.lastSeen} />
                      </Cell>
                      <Cell
                        label="Replied"
                        className="py-1.5 pr-3 max-lg:order-1"
                      >
                        <Replied sender={s} />
                      </Cell>
                      <Cell
                        wide
                        label="Rules"
                        className="py-1.5 pr-3 max-lg:order-1"
                      >
                        {s.rules.length > 0 && (
                          <ul className="space-y-0.5">
                            {s.rules.map((r) => (
                              <li key={r.source + r.ruleId}>
                                <RuleLink
                                  rule={{ id: r.ruleId, source: r.source }}
                                  rules={rules}
                                />
                                <span className="text-muted-foreground">
                                  {' '}
                                  {r.count}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </Cell>
                      <td className="py-1.5 max-lg:order-1 max-lg:basis-full">
                        <button
                          type="button"
                          className="underline underline-offset-2"
                          onClick={() =>
                            setEditing(editing === s.sender ? null : s.sender)
                          }
                        >
                          Make a rule
                        </button>
                      </td>
                    </tr>
                    {editing === s.sender && (
                      <tr className="border-b border-border">
                        <td colSpan={COLUMNS.length} className="py-4">
                          <RuleEditor
                            initial={senderForm(
                              s.sender,
                              (top[0]?.[0] ?? 'inbox') as Folder,
                              rules.map((r) => r.id),
                              'address',
                            )}
                            sender={s.sender}
                            onDone={() => setEditing(null)}
                            onCancel={() => setEditing(null)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </DataTable>
          {list.items.length === 0 && (
            <p className="text-muted-foreground">No senders.</p>
          )}
          <LoadMore list={list} label="Load more" />
        </>
      )}
    </div>
  );
}

function Replied({ sender }: { sender: SenderRow }) {
  const { iso, text } = repliedCell(sender);
  return iso ? <Time iso={iso} /> : text;
}
