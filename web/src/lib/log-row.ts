import type { LogEntry } from '../../../src/dashboard.ts';

/** Points at a rule. Without a source only the id is known (user moves). */
export interface RuleRef {
  readonly id: string;
  readonly source?: string;
}

export interface AuthInfo {
  readonly dkim?: string;
  readonly spf?: string;
  readonly dmarc?: string;
  readonly aligned_domain?: string | null;
}

/** One audit entry as the log table shows it. Old entries lack fields. */
export interface LogRow {
  readonly line: number;
  readonly time: string;
  readonly event: string;
  readonly account: string;
  readonly sender: string;
  readonly subject: string;
  readonly folder: string;
  readonly reason: string;
  readonly rule?: RuleRef;
  readonly auth?: AuthInfo;
  readonly entry: LogEntry['entry'];
}

type Fields = LogEntry['entry'];

const str = (value: unknown): string =>
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

export function toRow({ line, entry }: LogEntry): LogRow {
  const event = str(entry.event);
  const rule = ruleRef(event, entry);
  return {
    line,
    time: str(entry.at).slice(0, 16).replace('T', ' '),
    event,
    account: str(entry.account),
    sender: str(entry.from),
    subject: str(entry.subject),
    folder: str(entry.folder),
    reason: reasonText(event, entry),
    ...(rule && { rule }),
    ...(isRecord(entry.auth) && { auth: entry.auth }),
    entry,
  };
}

function ruleRef(event: string, entry: Fields): RuleRef | undefined {
  const reason = isRecord(entry.reason) ? entry.reason : {};
  if (reason.kind === 'rule')
    return { id: str(reason.ruleId), source: str(reason.source) };
  if (event === 'user-move' && typeof entry.rule === 'string')
    return { id: entry.rule };
  if (event.startsWith('rule-'))
    return { id: str(entry.id), source: `personal/${str(entry.file)}` };
  return undefined;
}

function reasonText(event: string, entry: Fields): string {
  if (event === 'chain-break')
    return `line ${str(entry.broken_line)}: ${str(entry.error)}`;
  if (event === 'replied') return `to ${str(entry.to)}`;
  if (event === 'folders-requested') return 'requested from the dashboard';
  if (event === 'warning')
    return `${str(entry.warning)}: ${str(entry.message)}`;
  if (event === 'run-started') return entry.live ? 'live run' : 'dry run';
  if (event === 'run-finished' && entry.failures !== undefined)
    return `${str(entry.failures)} failures`;
  if (event === 'move-failed' && entry.error !== undefined)
    return str(entry.error);
  if (event === 'user-move') {
    const moved = `moved from ${str(entry.from_folder)}`;
    return entry.rule === undefined
      ? moved
      : `${moved}, rule ${str(entry.rule)}`;
  }
  if (event.startsWith('rule-')) {
    const text = `${str(entry.file)}: rule ${str(entry.id)}`;
    const from = entry.from_file;
    return from === undefined ? text : `${text} (moved from ${str(from)})`;
  }
  if (!isRecord(entry.reason)) return '';
  const { kind, ruleId, brand, address } = entry.reason;
  switch (kind) {
    case 'rule':
      return `rule ${str(ruleId)}`;
    case 'forged-brand':
      return `forged brand ${str(brand)}`;
    case 'display-name-brand':
      return `display name claims ${str(brand)}`;
    case 'display-name-address':
      return `display name shows ${str(address)}`;
    default:
      return str(kind);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
