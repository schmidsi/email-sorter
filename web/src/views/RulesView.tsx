import { Fragment, useEffect, useRef, useState } from 'react';
import type { RuleView } from '../../../src/dashboard.ts';
import { Button } from '@/components/ui/button';
import { deleteRule, fetchRules } from '@/lib/api';
import { Link } from '@/lib/router';
import { matchSummary } from '@/lib/rules';
import { cn } from '@/lib/utils';
import { RuleEditor } from './RuleEditor';

const COLUMNS = ['Id', 'File', 'Match', 'Auth', 'Action', 'Learned', ''];

/** What is open: nothing, the new-rule form, or one rule's edit form. */
type Editing = 'new' | RuleView | null;

export function RulesView({ search }: { search: string }) {
  const params = new URLSearchParams(search);
  const target = `${params.get('source')}/${params.get('id')}`;
  const [rules, setRules] = useState<readonly RuleView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing>(null);

  const reload = () =>
    void fetchRules().then(setRules, (e: Error) => setError(e.message));
  useEffect(reload, []);

  const done = () => {
    setEditing(null);
    reload();
  };
  const personal = rules?.filter((r) => r.editable) ?? [];
  const community = rules?.filter((r) => !r.editable) ?? [];
  return (
    <div className="space-y-12">
      <section className="space-y-6">
        <div className="flex items-baseline justify-between">
          <h1 className="text-2xl font-semibold">Rules</h1>
          {editing === null && (
            <Button onClick={() => setEditing('new')}>New rule</Button>
          )}
        </div>
        {editing === 'new' && (
          <RuleEditor onDone={done} onCancel={() => setEditing(null)} />
        )}
        {error && <p role="alert">Error: {error}</p>}
        {rules !== null && (
          <RuleTable
            rules={personal}
            target={target}
            editing={editing}
            setEditing={setEditing}
            done={done}
            empty="No personal rules yet."
          />
        )}
      </section>
      {community.length > 0 && (
        <section className="space-y-4 text-muted-foreground">
          <h2 className="text-lg font-semibold">Community rules</h2>
          <p className="text-sm">Read-only. Your personal rules win.</p>
          <RuleTable
            rules={community}
            target={target}
            editing={null}
            setEditing={setEditing}
            done={done}
            empty=""
          />
        </section>
      )}
    </div>
  );
}

interface TableProps {
  rules: readonly RuleView[];
  target: string;
  editing: Editing;
  setEditing: (editing: Editing) => void;
  done: () => void;
  empty: string;
}

function RuleTable({
  rules,
  target,
  editing,
  setEditing,
  done,
  empty,
}: TableProps) {
  const highlighted = useRef<HTMLTableRowElement>(null);
  useEffect(() => {
    highlighted.current?.scrollIntoView({ block: 'center' });
  }, [target, rules]);

  if (rules.length === 0) return <p className="text-sm">{empty}</p>;
  return (
    <table className="w-full table-fixed border-collapse text-[13px]">
      <colgroup>
        <col className="w-52" />
        <col className="w-32" />
        <col />
        <col className="w-16" />
        <col className="w-28" />
        <col className="w-28" />
        <col className="w-44" />
      </colgroup>
      <thead>
        <tr className="border-b border-current text-left">
          {COLUMNS.map((c) => (
            <th key={c} className="py-1.5 pr-3 font-semibold first:pl-2">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rules.map((rule) => {
          const isTarget = `${rule.source}/${rule.id}` === target;
          return (
            <Fragment key={rule.source + rule.id}>
              <tr
                ref={isTarget ? highlighted : undefined}
                aria-current={isTarget || undefined}
                className={cn(
                  'border-b border-border align-top',
                  isTarget && 'bg-muted',
                )}
              >
                <td
                  className={cn(
                    'border-l-4 border-transparent py-1.5 pr-3 pl-2 font-mono text-xs break-all',
                    isTarget && 'border-foreground',
                  )}
                >
                  {rule.id}
                </td>
                <td className="py-1.5 pr-3">
                  {rule.file}
                  {rule.file === 'learned.yaml' && ' (learned)'}
                </td>
                <td className="py-1.5 pr-3">
                  <Match rule={rule} />
                </td>
                <td className="py-1.5 pr-3">
                  {rule.requireAuth ? 'yes' : 'no'}
                </td>
                <td className="py-1.5 pr-3">{rule.action}</td>
                <td className="py-1.5 pr-3 font-mono text-xs">
                  {rule.learned?.slice(0, 10) ?? ''}
                </td>
                <td className="py-1.5">
                  <Actions rule={rule} setEditing={setEditing} done={done} />
                </td>
              </tr>
              {editing !== null && editing !== 'new' && editing === rule && (
                <tr className="border-b border-border">
                  <td colSpan={COLUMNS.length} className="py-4">
                    <RuleEditor
                      rule={rule}
                      onDone={done}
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
  );
}

function Match({ rule }: { rule: RuleView }) {
  return (
    <ul className="space-y-0.5">
      {matchSummary(rule.match).map((part) => (
        <li key={part} className="font-mono text-xs break-all">
          {part}
        </li>
      ))}
      {rule.language && <li className="text-xs">language {rule.language}</li>}
    </ul>
  );
}

function Actions({
  rule,
  setEditing,
  done,
}: {
  rule: RuleView;
  setEditing: (editing: Editing) => void;
  done: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = () =>
    deleteRule(rule).then(done, (e: Error) => setError(e.message));
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Link href={`/log?${new URLSearchParams({ rule: rule.id })}`}>Log</Link>
      {rule.editable && !confirming && (
        <>
          <button
            type="button"
            className="underline underline-offset-2"
            onClick={() => setEditing(rule)}
          >
            Edit
          </button>
          <button
            type="button"
            className="text-destructive underline underline-offset-2"
            onClick={() => setConfirming(true)}
          >
            Delete
          </button>
        </>
      )}
      {confirming && (
        <span className="flex items-center gap-2">
          <Button variant="destructive" size="sm" onClick={remove}>
            Delete {rule.id}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setConfirming(false)}
          >
            Cancel
          </Button>
        </span>
      )}
      {error && <span role="alert">Error: {error}</span>}
    </div>
  );
}
