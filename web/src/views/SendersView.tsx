import { Fragment, useState } from 'react';
import { Mono, RuleLink, Time } from '@/components/bits';
import { FilterBar, type Field } from '@/components/FilterBar';
import { fetchSenders } from '@/lib/api';
import { useData } from '@/lib/data';
import { SENDER_KEYS, toSearch } from '@/lib/filters';
import { useFilters, usePaged } from '@/lib/hooks';
import { FOLDERS } from '@/lib/options';
import { senderForm } from '@/lib/rule-draft';
import { Link } from '@/lib/router';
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
    key: 'sort',
    label: 'Sort by',
    kind: 'select',
    any: 'most mail',
    options: [['last', 'latest mail']],
  },
];

const COLUMNS = [
  'Sender',
  'Mail',
  'Folders',
  'First mail',
  'Last mail',
  'Rules',
  '',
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

  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-semibold">Senders</h1>
      <FilterBar fields={FIELDS} filters={filters} set={set} path="/senders" />
      {list.error && <p role="alert">Error: {list.error}</p>}
      {list.items === null && !list.error && (
        <p className="text-muted-foreground">Loading</p>
      )}
      {list.items !== null && (
        <>
          <table className="w-full table-fixed border-collapse text-[13px]">
            <colgroup>
              <col className="w-64" />
              <col className="w-16" />
              <col />
              <col className="w-28" />
              <col className="w-28" />
              <col className="w-52" />
              <col className="w-24" />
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
              {list.items.map((s) => {
                const top = Object.entries(s.folders).toSorted(
                  (a, b) => b[1] - a[1],
                );
                return (
                  <Fragment key={s.sender}>
                    <tr className="border-b border-border align-top">
                      <td className="py-1.5 pr-3" title={s.sender}>
                        <Link
                          href={`/${toSearch({ sender: s.sender })}`}
                          className="no-underline hover:underline"
                        >
                          <Mono text={s.sender} />
                        </Link>
                      </td>
                      <td className="py-1.5 pr-3">{s.count}</td>
                      <td className="py-1.5 pr-3">
                        {top.map(([f, n]) => `${f} ${n}`).join(', ')}
                      </td>
                      <td className="py-1.5 pr-3">
                        <Time iso={s.firstSeen} />
                      </td>
                      <td className="py-1.5 pr-3">
                        <Time iso={s.lastSeen} />
                      </td>
                      <td className="py-1.5 pr-3">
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
                      </td>
                      <td className="py-1.5">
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
          </table>
          {list.items.length === 0 && (
            <p className="text-muted-foreground">No senders.</p>
          )}
          <LoadMore list={list} label="Load more" />
        </>
      )}
    </div>
  );
}
