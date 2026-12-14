import { Fragment } from 'react';
import type { RuleWithUsage } from '../../../src/dashboard.ts';
import { useData } from '@/lib/data';
import { formatTime, fullTime } from '@/lib/format';
import type { RuleRef } from '@/lib/log-row';
import { Link } from '@/lib/router';
import { findRule, ruleHref } from '@/lib/rules';

/** A compact local time with the full timestamp on hover. */
export function Time({ iso }: { iso: string | undefined }) {
  if (iso === undefined) return null;
  return (
    <time dateTime={iso} title={fullTime(iso)}>
      {formatTime(iso)}
    </time>
  );
}

/** Text that may wrap after a separator, never in the middle of a word. */
export function Breakable({ text }: { text: string }) {
  return text.split(/(?<=[-._@/])/).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

/** An id or address: monospace, wrapping at separators. */
export function Mono({ text }: { text: string }) {
  return (
    <span className="font-mono text-xs">
      <Breakable text={text} />
    </span>
  );
}

/** A link to the rule on the rules page, or plain text if it is gone. */
export function RuleLink({
  rule,
  label,
  rules,
}: {
  rule: RuleRef;
  label?: string;
  rules?: readonly RuleWithUsage[];
}) {
  const data = useData().rules;
  const found = findRule(rules ?? data, rule);
  const text = <Mono text={label ?? rule.id} />;
  return found ? (
    <Link href={ruleHref(found)}>{text}</Link>
  ) : (
    <span title="This rule no longer exists">{text}</span>
  );
}

/** Chain breaks (red) and the latest warnings (weight and a rule line). */
export function Alerts({
  breaks,
  warnings,
}: {
  breaks: readonly { line: number; error: string }[];
  warnings: readonly {
    line: number;
    account: string;
    warning: string;
    message: string;
    at: string;
  }[];
}) {
  return (
    <>
      {breaks.map((b) => (
        <p
          key={b.line}
          role="alert"
          className="border-l-4 border-destructive pl-3 font-semibold text-destructive"
        >
          Chain break at line {b.line}: {b.error}
        </p>
      ))}
      {warnings.map((w) => (
        <p key={w.line} className="border-l-4 border-foreground pl-3 text-sm">
          <span className="font-semibold">Warning ({w.account}):</span>{' '}
          {w.message} <span className="text-muted-foreground">(</span>
          <Time iso={w.at} />
          <span className="text-muted-foreground">)</span>
        </p>
      ))}
    </>
  );
}
