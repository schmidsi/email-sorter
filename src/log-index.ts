import { ChainVerifier, type ChainBreak } from './audit.ts';

export type MessageStatus = 'moved' | 'kept' | 'failed' | 'dry-run' | 'pending';

/** One audit line: its 1-based line number and the parsed JSON. */
export interface LogEntry {
  readonly line: number;
  readonly entry: Readonly<Record<string, unknown>>;
}

/** A sorted message: a `decision` joined with its `moved`/`move-failed`. */
export interface MessageRow {
  /** Line of the decision. Unique, and the paging cursor. */
  readonly id: number;
  /** When the message was sorted. */
  readonly at: string;
  /** The mail's Date header, ISO. Absent in old entries. */
  readonly date?: string;
  readonly account: string;
  readonly uid: number;
  readonly messageId?: string;
  readonly from: string;
  /** Absent in entries from before subjects were recorded. */
  readonly subject?: string;
  readonly auth?: Readonly<Record<string, unknown>>;
  readonly folder: string;
  /** The decision's reason: `{kind: 'rule', ruleId, source}` and others. */
  readonly reason?: Readonly<Record<string, unknown>>;
  readonly run?: string;
  readonly status: MessageStatus;
  /** Line of the `moved` or `move-failed` entry. */
  readonly outcomeLine?: number;
  readonly outcomeAt?: string;
  readonly error?: string;
}

/** Counts of messages by target folder and by status. */
export interface Tally {
  total: number;
  folders: Record<string, number>;
  statuses: Record<string, number>;
}

export interface RunRow {
  readonly run: string;
  readonly account: string;
  readonly live: boolean;
  readonly last?: number;
  readonly all?: boolean;
  readonly startedAt: string;
  /** Line of `run-started`: the paging cursor. */
  readonly line: number;
  readonly finishedAt?: string;
  /** No `run-finished` yet. */
  readonly running: boolean;
  /** Moves that failed, as reported by `run-finished`. */
  readonly failures?: number;
  /** Why the run threw, if it did. */
  readonly error?: string;
  /** What the run's decisions are now. */
  readonly tally: Tally;
}

export interface WarningRow {
  readonly line: number;
  readonly at: string;
  readonly account: string;
  readonly warning: string;
  readonly message: string;
  readonly run?: string;
}

export interface SummaryResponse {
  readonly tally: Tally;
  /** The most recent run of each account. */
  readonly lastRuns: readonly RunRow[];
  /** The latest warning per account and code, newest first. */
  readonly warnings: readonly WarningRow[];
  readonly breaks: readonly ChainBreak[];
}

export interface SenderRow {
  readonly sender: string;
  readonly count: number;
  /** Decisions per target folder. */
  readonly folders: Readonly<Record<string, number>>;
  readonly accounts: readonly string[];
  /** Earliest and latest mail date (sorting time if there is no date). */
  readonly firstSeen: string;
  readonly lastSeen: string;
  /** The rules that matched this sender's mail. */
  readonly rules: readonly {
    source: string;
    ruleId: string;
    count: number;
  }[];
  /**
   * The owner replied to this address. `at` is the earliest known reply (any
   * account, or the filtered account); absent if its date is unknown.
   */
  readonly replied?: { readonly at?: string };
}

export interface AccountRow {
  readonly account: string;
  readonly tally: Tally;
  readonly lastRun?: RunRow;
  readonly foldersCreated: readonly { folder: string; at: string }[];
  /** The latest warning per code. */
  readonly warnings: readonly WarningRow[];
}

export interface RuleUsage {
  readonly matches: number;
  /** When a decision last used the rule. */
  readonly lastMatched?: string;
}

/** Selects rules: by id, and by source (e.g. "personal/manual.yaml"). */
interface RuleFilter {
  readonly rule?: string;
  readonly ruleSource?: string;
}

export interface LogFilter extends RuleFilter {
  readonly limit: number;
  readonly before?: number;
  readonly account?: string;
  readonly event?: string;
  readonly folder?: string;
  /** A run id, or "last". */
  readonly run?: string;
}

export interface MessageFilter extends RuleFilter {
  readonly limit: number;
  readonly before?: number;
  /** Substring of sender or subject, any case. */
  readonly q?: string;
  readonly account?: string;
  readonly folder?: string;
  readonly status?: string;
  /** A run id, or "last". */
  readonly run?: string;
  /** Exact sender address. */
  readonly sender?: string;
}

export interface SenderFilter {
  readonly limit: number;
  readonly offset?: number;
  readonly q?: string;
  readonly account?: string;
  /** Senders with at least one message sorted to this folder. */
  readonly folder?: string;
  readonly sort?: 'count' | 'last';
  /** Only senders the owner has (yes) or has not (no) replied to. */
  readonly replied?: 'yes' | 'no';
}

type Fields = Readonly<Record<string, unknown>>;

interface SenderAgg {
  sender: string;
  count: number;
  folders: Record<string, number>;
  accounts: Set<string>;
  firstSeen: string;
  lastSeen: string;
  rules: Map<string, { source: string; ruleId: string; count: number }>;
}

interface RunState {
  row: Omit<RunRow, 'tally'> & { -readonly [K in keyof RunRow]?: RunRow[K] };
  tally: Tally;
}

/**
 * Everything the dashboard shows, kept in memory and fed one audit line at a
 * time, in file order. No query parses a line again. Pure: reading the file is
 * `LogReader`'s job.
 */
export class LogIndex {
  private readonly verifier = new ChainVerifier();
  private readonly entries: LogEntry[] = [];
  private lines = 0;

  private readonly rows: (MessageRow & { status: MessageStatus })[] = [];
  /** Lowercase "sender subject" per row, for `q`. */
  private readonly haystacks: string[] = [];
  /** Live decisions still waiting for `moved`/`move-failed`, by account+uid. */
  private readonly open = new Map<string, number[]>();
  /** The latest decision of each message (account + message id). */
  private readonly latest = new Map<string, MessageRow>();
  /** Ids of rows a later decision of the same message replaced. */
  private readonly superseded = new Set<number>();

  private readonly global = emptyTally();
  private readonly runsById = new Map<string, RunState>();
  private readonly accountsByName = new Map<
    string,
    {
      tally: Tally;
      lastRun?: string;
      created: { folder: string; at: string }[];
      warnings: Map<string, WarningRow>;
    }
  >();
  private readonly latestWarnings = new Map<string, WarningRow>();
  /** Per account ("" = all accounts): sender → aggregate. */
  /** Per account ("" = all): lowercase address → the owner's first reply. */
  private readonly repliedByScope = new Map<
    string,
    Map<string, { at?: string }>
  >();
  private readonly sendersByScope = new Map<string, Map<string, SenderAgg>>();
  private readonly usage = new Map<string, { matches: number; last: string }>();
  private lastRun: string | undefined;

  get breaks(): readonly ChainBreak[] {
    return this.verifier.breaks;
  }

  /** Feed the next line of the log (without its newline). */
  push(line: string): void {
    this.verifier.push(line);
    this.lines++;
    let entry: unknown;
    try {
      entry = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry))
      return;
    const fields = entry as Fields;
    this.entries.push({ line: this.lines, entry: fields });
    this.apply(this.lines, fields);
  }

  entry(line: number): LogEntry | undefined {
    const found = this.entries[indexOfLine(this.entries, (e) => e.line, line)];
    return found?.line === line ? found : undefined;
  }

  /** Raw entries, newest first. */
  log(filter: LogFilter): { entries: LogEntry[]; nextBefore: number | null } {
    const { account, event, folder, run, limit } = filter;
    const runId = this.resolveRun(run);
    const matches = ({ entry }: LogEntry) =>
      (account === undefined || entry.account === account) &&
      (event === undefined || entry.event === event) &&
      (folder === undefined || entry.folder === folder) &&
      (run === undefined || entry.run === runId) &&
      ruleMatches(ruleRef(entry), filter);
    return newestFirst(
      this.entries,
      (e) => e.line,
      filter.before,
      limit,
      matches,
    );
  }

  messages(filter: MessageFilter): {
    messages: MessageRow[];
    nextBefore: number | null;
  } {
    const { q, account, folder, status, run, sender, limit } = filter;
    const runId = this.resolveRun(run);
    const needle = q?.toLowerCase();
    const found = newestFirst(
      this.rows,
      (row) => row.id,
      filter.before,
      limit,
      (row, index) =>
        (account === undefined || row.account === account) &&
        (folder === undefined || row.folder === folder) &&
        (status === undefined || row.status === status) &&
        (run === undefined || row.run === runId) &&
        (sender === undefined || row.from === sender) &&
        (needle === undefined || this.haystacks[index]!.includes(needle)) &&
        ruleMatches(ruleRef(row), filter),
    );
    return { messages: found.entries, nextBefore: found.nextBefore };
  }

  /** The decision rows, oldest first. For rule previews. */
  allMessages(): readonly MessageRow[] {
    return this.rows;
  }

  runs(filter: { limit: number; before?: number; account?: string }): {
    runs: RunRow[];
    nextBefore: number | null;
  } {
    const all = [...this.runsById.values()]
      .map(runRow)
      .filter(
        (r) => filter.account === undefined || r.account === filter.account,
      );
    const found = newestFirst(
      all,
      (r) => r.line,
      filter.before,
      filter.limit,
      () => true,
    );
    return { runs: found.entries, nextBefore: found.nextBefore };
  }

  /**
   * Counts for one run ("last" works) or for everything, optionally for one
   * account. With both, the run's tally if the run belongs to the account,
   * else an empty one. Warnings follow the account; `lastRuns` and `breaks`
   * never depend on it.
   */
  summary(run?: string, account?: string): SummaryResponse {
    const state =
      run === undefined ? undefined : this.runsById.get(this.resolveRun(run)!);
    const tally =
      run !== undefined
        ? state !== undefined &&
          (account === undefined || state.row.account === account)
          ? state.tally
          : emptyTally()
        : account === undefined
          ? this.global
          : (this.accountsByName.get(account)?.tally ?? emptyTally());
    return {
      tally,
      lastRuns: [...this.accountsByName.values()]
        .flatMap((a) => (a.lastRun === undefined ? [] : [a.lastRun]))
        .map((id) => runRow(this.runsById.get(id)!)),
      warnings: [...this.latestWarnings.values()]
        .filter((w) => account === undefined || w.account === account)
        .toSorted((a, b) => b.line - a.line),
      breaks: this.breaks,
    };
  }

  senders(filter: SenderFilter): {
    senders: SenderRow[];
    nextOffset: number | null;
  } {
    const { q, folder, sort = 'count', limit, offset = 0 } = filter;
    const replies = this.repliedByScope.get(filter.account ?? '');
    const needle = q?.toLowerCase();
    const matching = [
      ...(this.sendersByScope.get(filter.account ?? '')?.values() ?? []),
    ]
      .filter(
        (s) =>
          (needle === undefined || s.sender.includes(needle)) &&
          (folder === undefined || (s.folders[folder] ?? 0) > 0) &&
          (filter.replied === undefined ||
            replies?.has(s.sender.toLowerCase()) ===
              (filter.replied === 'yes')),
      )
      .toSorted((a, b) =>
        sort === 'last'
          ? b.lastSeen.localeCompare(a.lastSeen)
          : b.count - a.count || b.lastSeen.localeCompare(a.lastSeen),
      );
    const page = matching.slice(offset, offset + limit);
    return {
      senders: page.map((agg) =>
        senderRow(agg, replies?.get(agg.sender.toLowerCase())),
      ),
      nextOffset: offset + limit < matching.length ? offset + limit : null,
    };
  }

  accounts(): AccountRow[] {
    return [...this.accountsByName]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(([account, a]) => ({
        account,
        tally: a.tally,
        ...(a.lastRun !== undefined && {
          lastRun: runRow(this.runsById.get(a.lastRun)!),
        }),
        foldersCreated: a.created,
        warnings: [...a.warnings.values()].toSorted((x, y) => y.line - x.line),
      }));
  }

  ruleUsage(source: string, ruleId: string): RuleUsage {
    const used = this.usage.get(`${source}\n${ruleId}`);
    return used === undefined || used.matches === 0
      ? { matches: 0 }
      : { matches: used.matches, lastMatched: used.last };
  }

  /** `last` becomes the latest run's id. */
  private resolveRun(run: string | undefined): string | undefined {
    return run === 'last' ? this.lastRun : run;
  }

  private account(name: string) {
    let account = this.accountsByName.get(name);
    if (account === undefined) {
      account = { tally: emptyTally(), created: [], warnings: new Map() };
      this.accountsByName.set(name, account);
    }
    return account;
  }

  private apply(line: number, entry: Fields): void {
    const { event, account } = entry;
    if (typeof account === 'string') this.account(account);
    switch (event) {
      case 'decision':
        return this.decide(line, entry);
      case 'moved':
      case 'move-failed':
        return this.settle(line, entry);
      case 'run-started':
        return this.startRun(line, entry);
      case 'run-finished':
        return this.finishRun(entry);
      case 'warning':
        return this.warn(line, entry);
      case 'replied':
        return this.reply(entry);
      case 'create-folder':
        if (typeof account === 'string')
          this.account(account).created.push({
            folder: String(entry.folder),
            at: String(entry.at),
          });
    }
  }

  private decide(line: number, entry: Fields): void {
    const { account, uid, from, folder } = entry;
    if (typeof account !== 'string' || typeof uid !== 'number') return;
    if (typeof from !== 'string' || typeof folder !== 'string') return;
    const live = entry.dry_run !== true;
    const at = String(entry.at);
    const run =
      typeof entry.run === 'string' ? this.runsById.get(entry.run) : undefined;
    const row: MessageRow & { status: MessageStatus } = {
      id: line,
      at,
      ...(typeof entry.date === 'string' && { date: entry.date }),
      account,
      uid,
      ...(typeof entry.message_id === 'string' && {
        messageId: entry.message_id,
      }),
      from,
      ...(typeof entry.subject === 'string' && { subject: entry.subject }),
      ...(isRecord(entry.auth) && { auth: entry.auth }),
      folder,
      ...(isRecord(entry.reason) && { reason: entry.reason }),
      ...(typeof entry.run === 'string' && { run: entry.run }),
      status: !live ? 'dry-run' : folder === 'inbox' ? 'kept' : 'pending',
    };
    this.rows.push(row);
    this.haystacks.push(`${from}\n${row.subject ?? ''}`.toLowerCase());
    if (row.status === 'pending') {
      const key = `${account}\n${uid}`;
      this.open.set(key, [...(this.open.get(key) ?? []), this.rows.length - 1]);
    }
    const key =
      row.messageId === undefined ? undefined : `${account}\n${row.messageId}`;
    const previous = key === undefined ? undefined : this.latest.get(key);
    if (key !== undefined) this.latest.set(key, row);
    // Add before removing, so a sender that stays the same keeps its
    // first and last seen.
    this.contribute(row, 1);
    if (previous !== undefined) {
      this.superseded.add(previous.id);
      this.contribute(previous, -1);
    }
    if (run !== undefined) count(run.tally, row, 1);
  }

  /**
   * Adds (or removes) a message's decision to the totals that count each
   * message once: global, account, sender and rule usage.
   */
  private contribute(row: MessageRow, sign: 1 | -1): void {
    count(this.global, row, sign);
    count(this.account(row.account).tally, row, sign);
    const seen = row.date ?? row.at;
    for (const scope of ['', row.account]) this.sender(scope, row, seen, sign);
    const reason = row.reason;
    if (reason?.kind === 'rule') {
      const key = `${String(reason.source)}\n${String(reason.ruleId)}`;
      const used = this.usage.get(key);
      this.usage.set(key, {
        matches: (used?.matches ?? 0) + sign,
        last: used === undefined || row.at > used.last ? row.at : used.last,
      });
    }
  }

  private settle(line: number, entry: Fields): void {
    const { account, uid } = entry;
    const pending = this.open.get(`${String(account)}\n${String(uid)}`);
    const index = pending?.pop();
    if (index === undefined) return;
    const row = this.rows[index]!;
    const tallies = this.talliesOf(row);
    for (const tally of tallies) count(tally, row, -1);
    row.status = entry.event === 'moved' ? 'moved' : 'failed';
    Object.assign(row, {
      outcomeLine: line,
      outcomeAt: String(entry.at),
      ...(typeof entry.error === 'string' && { error: entry.error }),
    });
    for (const tally of tallies) count(tally, row, 1);
  }

  private startRun(line: number, entry: Fields): void {
    const { run, account } = entry;
    if (typeof run !== 'string' || typeof account !== 'string') return;
    this.runsById.set(run, {
      row: {
        run,
        account,
        live: entry.live === true,
        ...(typeof entry.last === 'number' && { last: entry.last }),
        ...(entry.all === true && { all: true }),
        startedAt: String(entry.at),
        line,
        running: true,
      },
      tally: emptyTally(),
    });
    this.lastRun = run;
    this.account(account).lastRun = run;
  }

  private finishRun(entry: Fields): void {
    const state =
      typeof entry.run === 'string' ? this.runsById.get(entry.run) : undefined;
    if (state === undefined) return;
    Object.assign(state.row, {
      running: false,
      finishedAt: String(entry.at),
      ...(typeof entry.failures === 'number' && { failures: entry.failures }),
      ...(typeof entry.error === 'string' && { error: entry.error }),
    });
  }

  private warn(line: number, entry: Fields): void {
    const { account, warning } = entry;
    if (typeof account !== 'string' || typeof warning !== 'string') return;
    const row: WarningRow = {
      line,
      at: String(entry.at),
      account,
      warning,
      message: typeof entry.message === 'string' ? entry.message : '',
      ...(typeof entry.run === 'string' && { run: entry.run }),
    };
    this.latestWarnings.set(`${account}\n${warning}`, row);
    this.account(account).warnings.set(warning, row);
  }

  private reply(entry: Fields): void {
    const { account, to, replied_at: repliedAt } = entry;
    if (typeof account !== 'string' || typeof to !== 'string') return;
    const at = typeof repliedAt === 'string' ? repliedAt : undefined;
    for (const scope of ['', account]) {
      let replies = this.repliedByScope.get(scope);
      if (replies === undefined) {
        replies = new Map();
        this.repliedByScope.set(scope, replies);
      }
      const address = to.toLowerCase();
      const known = replies.get(address)?.at;
      const earliest =
        known === undefined || (at !== undefined && at < known) ? at : known;
      replies.set(address, earliest === undefined ? {} : { at: earliest });
    }
  }

  private sender(
    scope: string,
    row: MessageRow,
    seen: string,
    sign: 1 | -1,
  ): void {
    let senders = this.sendersByScope.get(scope);
    if (senders === undefined) {
      senders = new Map();
      this.sendersByScope.set(scope, senders);
    }
    let agg = senders.get(row.from);
    if (agg === undefined) {
      agg = {
        sender: row.from,
        count: 0,
        folders: {},
        accounts: new Set(),
        firstSeen: seen,
        lastSeen: seen,
        rules: new Map(),
      };
      senders.set(row.from, agg);
    }
    agg.count += sign;
    if (agg.count === 0) {
      // Nothing counts for this sender any more: no row until something does.
      senders.delete(row.from);
      return;
    }
    add(agg.folders, row.folder, sign);
    agg.accounts.add(row.account);
    if (seen < agg.firstSeen) agg.firstSeen = seen;
    if (seen > agg.lastSeen) agg.lastSeen = seen;
    const ref = ruleRef(row);
    if (ref !== undefined && row.reason?.kind === 'rule') {
      const key = `${ref.source}\n${ref.id}`;
      const rule = agg.rules.get(key) ?? {
        source: ref.source,
        ruleId: ref.id,
        count: 0,
      };
      rule.count += sign;
      if (rule.count === 0) agg.rules.delete(key);
      else agg.rules.set(key, rule);
    }
  }

  /**
   * The tallies a row counts in: its run's, and unless a later decision of the
   * same message replaced it, its account's and the global one.
   */
  private talliesOf(row: MessageRow): Tally[] {
    const run = row.run === undefined ? undefined : this.runsById.get(row.run);
    return [
      ...(run === undefined ? [] : [run.tally]),
      ...(this.superseded.has(row.id)
        ? []
        : [this.global, this.account(row.account).tally]),
    ];
  }
}

function emptyTally(): Tally {
  return { total: 0, folders: {}, statuses: {} };
}

function count(tally: Tally, row: MessageRow, sign: 1 | -1): void {
  tally.total += sign;
  add(tally.folders, row.folder, sign);
  add(tally.statuses, row.status, sign);
}

function add(counts: Record<string, number>, key: string, sign: 1 | -1): void {
  const n = (counts[key] ?? 0) + sign;
  if (n === 0) delete counts[key];
  else counts[key] = n;
}

function runRow({ row, tally }: RunState): RunRow {
  return { ...(row as RunRow), tally };
}

function senderRow(agg: SenderAgg, replied?: { at?: string }): SenderRow {
  return {
    sender: agg.sender,
    count: agg.count,
    folders: agg.folders,
    accounts: [...agg.accounts],
    firstSeen: agg.firstSeen,
    lastSeen: agg.lastSeen,
    rules: [...agg.rules.values()],
    ...(replied !== undefined && { replied }),
  };
}

/**
 * The rule an entry is about: what a decision matched, the rule a user move
 * taught (always a learned rule), or a rule that was changed.
 */
function ruleRef(
  item: Fields | MessageRow | { entry?: never },
): { source: string; id: string } | undefined {
  const entry = item as Fields;
  const reason = (entry.reason ?? undefined) as Fields | undefined;
  if (reason?.kind === 'rule')
    return { source: String(reason.source), id: String(reason.ruleId) };
  if (typeof entry.rule === 'string')
    return { source: 'personal/learned.yaml', id: entry.rule };
  if (typeof entry.id === 'string' && typeof entry.file === 'string')
    return { source: `personal/${entry.file}`, id: entry.id };
  return undefined;
}

function ruleMatches(
  ref: { source: string; id: string } | undefined,
  { rule, ruleSource }: RuleFilter,
): boolean {
  if (rule === undefined) return true;
  return (
    ref !== undefined &&
    ref.id === rule &&
    (ruleSource === undefined || ref.source === ruleSource)
  );
}

/** Index of the first item whose line is >= `line`. */
function indexOfLine<T>(
  items: readonly T[],
  lineOf: (item: T) => number,
  line: number,
): number {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (lineOf(items[mid]!) < line) low = mid + 1;
    else high = mid;
  }
  return low;
}

/**
 * Up to `limit` matching items, newest first, from those before the cursor.
 * `nextBefore` is the cursor for the next page, or null at the end.
 */
function newestFirst<T>(
  items: readonly T[],
  lineOf: (item: T) => number,
  before: number | undefined,
  limit: number,
  matches: (item: T, index: number) => boolean,
): { entries: T[]; nextBefore: number | null } {
  const found: T[] = [];
  let index =
    (before === undefined ? items.length : indexOfLine(items, lineOf, before)) -
    1;
  for (; index >= 0 && found.length < limit; index--)
    if (matches(items[index]!, index)) found.push(items[index]!);
  let more = false;
  for (; index >= 0 && !more; index--) more = matches(items[index]!, index);
  return {
    entries: found,
    nextBefore: more ? lineOf(found.at(-1)!) : null,
  };
}

function isRecord(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
