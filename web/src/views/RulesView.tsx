import { Fragment, useEffect, useRef, useState } from 'react';
import type { RuleWithUsage } from '../../../src/dashboard.ts';
import { Mono, Time } from '@/components/bits';
import { Button } from '@/components/ui/button';
import { deleteRule } from '@/lib/api';
import { useData } from '@/lib/data';
import { toSearch } from '@/lib/filters';
import { useLocation, Link } from '@/lib/router';
import { overrideForm } from '@/lib/rule-draft';
import { matchSummary, type RuleForm } from '@/lib/rules';
import { cn } from '@/lib/utils';
import { RuleEditor } from './RuleEditor';

const COLUMNS = ['Id', 'File', 'Match', 'Auth', 'Action', 'Used', ''];

/** What is open: nothing, the new-rule form, or one rule's form. */
type Editing =
  | { kind: 'new' }
  | { kind: 'edit'; rule: RuleWithUsage }
  | { kind: 'override'; rule: RuleWithUsage; form: RuleForm }
  | null;

export function RulesView() {
  const { rules } = useData();
  const params = new URLSearchParams(useLocation().search);
  const target = `${params.get('source')}/${params.get('id')}`;
  const [editing, setEditing] = useState<Editing>(null);
  const done = () => setEditing(null);
  const personal = rules.filter((r) => r.editable);
  const community = rules.filter((r) => !r.editable);
  const common = { target, editing, setEditing, done };
  return (
    <div className="space-y-12">
      <section className="space-y-6">
        <div className="flex items-baseline justify-between">
          <h1 className="text-2xl font-semibold">Rules</h1>
          {editing === null && (
            <Button onClick={() => setEditing({ kind: 'new' })}>
              New rule
            </Button>
          )}
        </div>
        {editing?.kind === 'new' && (
          <RuleEditor onDone={done} onCancel={done} />
        )}
        <RuleTable
          rules={personal}
          empty="No personal rules yet."
          {...common}
        />
      </section>
      {community.length > 0 && (
        <section className="space-y-4 text-muted-foreground">
          <h2 className="text-lg font-semibold">Community rules</h2>
          <p className="text-sm">
            Read-only. Your personal rules win. Override copies one into your
            own rules.
          </p>
          <RuleTable rules={community} empty="" {...common} />
        </section>
      )}
    </div>
  );
}

interface TableProps {
  rules: readonly RuleWithUsage[];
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
  const { rules: all } = useData();
  const highlighted = useRef<HTMLTableRowElement>(null);
  const scrolled = useRef('');
  useEffect(() => {
    if (highlighted.current && scrolled.current !== target) {
      scrolled.current = target;
      highlighted.current.scrollIntoView({ block: 'center' });
    }
  }, [target, rules]);

  if (rules.length === 0) return <p className="text-sm">{empty}</p>;
  return (
    <table className="w-full table-fixed border-collapse text-[13px]">
      <colgroup>
        <col className="w-48" />
        <col className="w-28" />
        <col />
        <col className="w-14" />
        <col className="w-28" />
        <col className="w-28" />
        <col className="w-44" />
      </colgroup>
      <thead>
        <tr className="border-b border-current text-left">
          {COLUMNS.map((c, i) => (
            <th key={i} className="py-1.5 pr-3 font-semibold first:pl-2">
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rules.map((rule) => {
          const isTarget = `${rule.source}/${rule.id}` === target;
          const open =
            editing !== null && editing.kind !== 'new' && editing.rule === rule;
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
                    'border-l-4 border-transparent py-1.5 pr-3 pl-2',
                    isTarget && 'border-foreground',
                  )}
                >
                  <Mono text={rule.id} />
                </td>
                <td className="py-1.5 pr-3">
                  {rule.file}
                  {rule.learned && (
                    <div className="text-xs">
                      learned <Time iso={rule.learned} />
                    </div>
                  )}
                </td>
                <td className="py-1.5 pr-3">
                  <Match rule={rule} />
                </td>
                <td className="py-1.5 pr-3">
                  {rule.requireAuth ? 'yes' : 'no'}
                </td>
                <td className="py-1.5 pr-3">{rule.action}</td>
                <td className="py-1.5 pr-3 text-xs">
                  {rule.matches === 0 ? (
                    'never'
                  ) : (
                    <>
                      {rule.matches}x
                      <div>
                        last <Time iso={rule.lastMatched} />
                      </div>
                    </>
                  )}
                </td>
                <td className="py-1.5">
                  <Actions
                    rule={rule}
                    setEditing={setEditing}
                    done={done}
                    ids={all.map((r) => r.id)}
                  />
                </td>
              </tr>
              {open && (
                <tr className="border-b border-border">
                  <td colSpan={COLUMNS.length} className="py-4">
                    {editing.kind === 'edit' ? (
                      <RuleEditor rule={rule} onDone={done} onCancel={done} />
                    ) : (
                      editing.kind === 'override' && (
                        <RuleEditor
                          initial={editing.form}
                          onDone={done}
                          onCancel={done}
                        />
                      )
                    )}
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

function Match({ rule }: { rule: RuleWithUsage }) {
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
  ids,
}: {
  rule: RuleWithUsage;
  setEditing: (editing: Editing) => void;
  done: () => void;
  ids: readonly string[];
}) {
  const { reloadRules } = useData();
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const remove = () =>
    deleteRule(rule).then(
      () => {
        reloadRules();
        done();
      },
      (e: Error) => setError(e.message),
    );
  const log = `/${toSearch({ rule: rule.id, ruleSource: rule.source })}`;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Link href={log}>Messages</Link>
      {!rule.editable && (
        <button
          type="button"
          className="underline underline-offset-2"
          onClick={() =>
            setEditing({
              kind: 'override',
              rule,
              form: overrideForm(rule, ids),
            })
          }
        >
          Override
        </button>
      )}
      {rule.editable && !confirming && (
        <>
          <button
            type="button"
            className="underline underline-offset-2"
            onClick={() => setEditing({ kind: 'edit', rule })}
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
