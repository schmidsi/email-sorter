import { createHash } from 'node:crypto';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type Context } from 'hono';
import { AuditLog, type ChainBreak } from './audit.ts';
import type {
  AccountRow,
  LogEntry,
  MessageRow,
  RunRow,
  SenderRow,
  SummaryResponse,
} from './log-index.ts';
import {
  isAccountName,
  type FolderRequest,
  listFolderRequests,
  readFolderRequest,
  writeFolderRequest,
} from './folder-requests.ts';
import { LogReader } from './log-reader.ts';
import { previewRule, type RulePreview } from './rule-preview.ts';
import {
  RuleStore,
  RuleStoreError,
  type RuleInput,
  type RuleView,
} from './rule-store.ts';

export type {
  AccountRow,
  ChainBreak,
  LogEntry,
  MessageRow,
  RuleInput,
  RulePreview,
  FolderRequest,
  RuleView,
  RunRow,
  SenderRow,
  SummaryResponse,
};

export interface DashboardDeps {
  readonly personalDir: string;
  readonly communityDir: string;
  readonly auditPath: string;
  /** Where folder requests are recorded for the sorter to pick up. */
  readonly requestsDir: string;
  /** Built frontend. Served only if the directory exists. */
  readonly webDir?: string;
}

/** Response of `GET /api/log`. */
export interface LogResponse {
  /** Newest first. */
  readonly entries: readonly LogEntry[];
  /** Pass as `before` to get the next (older) page. Null on the last page. */
  readonly nextBefore: number | null;
  /** Every break in the whole log, whatever the filters. */
  readonly breaks: readonly ChainBreak[];
}

/** A rule and how often decisions used it. */
export interface RuleWithUsage extends RuleView {
  /** Decisions that matched this rule (by source and id). */
  readonly matches: number;
  /** When a decision last used it. */
  readonly lastMatched?: string;
}

/** Response of `GET /api/rules`. */
export interface RulesResponse {
  readonly rules: readonly RuleWithUsage[];
}

/** Response of `GET /api/messages`. */
export interface MessagesResponse {
  /** Newest first. */
  readonly messages: readonly MessageRow[];
  /** Pass as `before` for the next page. Null on the last page. */
  readonly nextBefore: number | null;
}

/** Response of `GET /api/runs`. */
export interface RunsResponse {
  /** Newest first. */
  readonly runs: readonly RunRow[];
  /** Pass as `before` for the next page. Null on the last page. */
  readonly nextBefore: number | null;
}

/** Response of `GET /api/senders`. */
export interface SendersResponse {
  readonly senders: readonly SenderRow[];
  /** Pass as `offset` for the next page. Null on the last page. */
  readonly nextOffset: number | null;
}

/** An account, and whether the dashboard asked to create its folders. */
export interface AccountWithRequest extends AccountRow {
  /** A pending request that the sorter creates the folders on its next run. */
  readonly folderRequest?: { readonly at: string };
}

/** Response of `GET /api/accounts`. */
export interface AccountsResponse {
  readonly accounts: readonly AccountWithRequest[];
}

/** Response of `GET /api/version`: changes when the log or a rule file does. */
export interface VersionResponse {
  readonly version: string;
}

/** Body of every error response. */
export interface ErrorResponse {
  readonly error: string;
}

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 500;

/**
 * The dashboard's HTTP API (and the built frontend). It reads the audit log
 * and edits personal rules; it has no mailbox access.
 */
export function createDashboard(deps: DashboardDeps): Hono {
  const { personalDir, communityDir, auditPath, requestsDir, webDir } = deps;
  const audit = AuditLog.open(auditPath);
  const store = new RuleStore({ personalDir, communityDir, audit });
  const app = new Hono();

  app.onError((error, c) => {
    if (error instanceof RuleStoreError)
      return c.json<ErrorResponse>(
        { error: error.message },
        error.kind === 'not-found' ? 404 : 400,
      );
    console.error(error);
    return c.json<ErrorResponse>({ error: 'internal error' }, 500);
  });

  // Writes must be JSON from our own origin: a web page elsewhere can neither
  // send a JSON body without a preflight nor pass the origin check.
  app.use('/api/*', async (c, next) => {
    if (c.req.method !== 'GET') {
      const origin = c.req.header('origin');
      if (
        origin !== undefined &&
        originHost(origin) !== new URL(c.req.url).host
      )
        return c.json<ErrorResponse>({ error: 'cross-origin request' }, 403);
      if (
        c.req.method !== 'DELETE' &&
        !c.req.path.endsWith('/folder-request') &&
        !c.req.header('content-type')?.startsWith('application/json')
      )
        return c.json<ErrorResponse>({ error: 'expected JSON' }, 415);
    }
    return next();
  });

  const reader = new LogReader(auditPath);
  const bad = (c: Context, message: string) =>
    c.json<ErrorResponse>({ error: message }, 400);

  app.get('/api/log', (c) => {
    const { limit, before, account, event, folder, rule, ruleSource, run } =
      c.req.query();
    const page = paging(limit, before);
    if (page === undefined) return bad(c, PAGING_ERROR);
    const index = reader.refresh();
    const { entries, nextBefore } = index.log({
      ...page,
      ...pick({ account, event, folder, rule, ruleSource, run }),
    });
    return c.json<LogResponse>({ entries, nextBefore, breaks: index.breaks });
  });

  app.get('/api/log/:line', (c) => {
    const line = parseCount(c.req.param('line'));
    if (line === undefined) return bad(c, 'line must be a positive integer');
    const found = reader.refresh().entry(line);
    return found === undefined
      ? c.json<ErrorResponse>({ error: 'no such line' }, 404)
      : c.json<LogEntry>(found);
  });

  app.get('/api/messages', (c) => {
    const { limit, before, status, ...filters } = c.req.query();
    const page = paging(limit, before);
    if (page === undefined) return bad(c, PAGING_ERROR);
    if (status !== undefined && !STATUSES.includes(status))
      return bad(c, `status must be one of ${STATUSES.join(', ')}`);
    const { q, account, folder, run, rule, ruleSource, sender } = filters;
    return c.json<MessagesResponse>(
      reader.refresh().messages({
        ...page,
        ...pick({ q, account, folder, status, run, rule, ruleSource, sender }),
      }),
    );
  });

  app.get('/api/runs', (c) => {
    const { limit, before, account } = c.req.query();
    const page = paging(limit, before);
    if (page === undefined) return bad(c, PAGING_ERROR);
    return c.json<RunsResponse>(
      reader.refresh().runs({ ...page, ...pick({ account }) }),
    );
  });

  app.get('/api/summary', (c) =>
    c.json<SummaryResponse>(
      reader.refresh().summary(c.req.query('run'), c.req.query('account')),
    ),
  );

  app.get('/api/senders', (c) => {
    const { limit, offset, sort, q, account, folder, replied } = c.req.query();
    const max = parseCount(limit ?? String(DEFAULT_LIMIT));
    const skip = Number(offset ?? 0);
    if (max === undefined || !Number.isInteger(skip) || skip < 0)
      return bad(c, 'limit must be positive and offset zero or more');
    if (replied !== undefined && replied !== 'yes' && replied !== 'no')
      return bad(c, 'replied must be yes or no');
    if (sort !== undefined && sort !== 'count' && sort !== 'last')
      return bad(c, 'sort must be count or last');
    return c.json<SendersResponse>(
      reader.refresh().senders({
        limit: Math.min(max, MAX_LIMIT),
        offset: skip,
        ...pick({ q, account, folder }),
        ...(replied !== undefined && { replied }),
        ...(sort !== undefined && { sort: sort === 'last' ? 'last' : 'count' }),
      }),
    );
  });

  app.get('/api/accounts', (c) => {
    const pending = new Map(
      listFolderRequests(requestsDir).map((r) => [r.account, r.at]),
    );
    return c.json<AccountsResponse>({
      accounts: reader
        .refresh()
        .accounts()
        .map((account) => {
          const at = pending.get(account.account);
          return at === undefined
            ? account
            : { ...account, folderRequest: { at } };
        }),
    });
  });

  // No body and no content type needed: the Origin check still applies.
  app.post('/api/accounts/:account/folder-request', (c) => {
    const account = c.req.param('account');
    if (!isAccountName(account)) return bad(c, 'not a valid account name');
    if (
      !reader
        .refresh()
        .accounts()
        .some((a) => a.account === account)
    )
      return c.json<ErrorResponse>({ error: 'no such account' }, 404);
    const pending = readFolderRequest(requestsDir, account);
    if (pending !== undefined) return c.json<FolderRequest>(pending);
    const now = new Date();
    audit.append({
      event: 'folders-requested',
      at: now.toISOString(),
      account,
    });
    return c.json<FolderRequest>(writeFolderRequest(requestsDir, account, now));
  });

  app.get('/api/version', (c) =>
    c.json<VersionResponse>({
      version: version(auditPath, [personalDir, communityDir, requestsDir]),
    }),
  );

  app.get('/api/rules', (c) => {
    const index = reader.refresh();
    return c.json<RulesResponse>({
      rules: store
        .list()
        .map((rule) => ({ ...rule, ...index.ruleUsage(rule.source, rule.id) })),
    });
  });

  app.post('/api/rules/preview', async (c) =>
    c.json<RulePreview>(
      previewRule(reader.refresh().allMessages(), await body(c.req)),
    ),
  );

  app.post('/api/rules', async (c) =>
    c.json(store.create(await body(c.req)), 201),
  );

  app.put('/api/rules/:file/:id', async (c) =>
    c.json(
      store.update(c.req.param('file'), c.req.param('id'), await body(c.req)),
    ),
  );

  app.delete('/api/rules/:file/:id', (c) => {
    store.delete(c.req.param('file'), c.req.param('id'));
    return c.json({ ok: true });
  });

  app.all('/api/*', (c) => c.json<ErrorResponse>({ error: 'not found' }, 404));

  if (webDir !== undefined && existsSync(webDir)) {
    app.use('*', serveStatic({ root: webDir }));
    // Routes of the single-page app: anything that is not a file.
    app.get('*', (c, next) =>
      /\.[^/]+$/.test(c.req.path)
        ? next()
        : serveStatic({ path: join(webDir, 'index.html') })(c, next),
    );
  }
  return app;
}

/** The host of an Origin header, or undefined if it is not a URL ("null"). */
function originHost(origin: string): string | undefined {
  return URL.canParse(origin) ? new URL(origin).host : undefined;
}

async function body(req: { json(): Promise<unknown> }): Promise<RuleInput> {
  try {
    return (await req.json()) as RuleInput;
  } catch {
    throw new RuleStoreError('invalid', 'the body is not valid JSON');
  }
}

const PAGING_ERROR = 'limit and before must be positive integers';
const STATUSES = ['moved', 'kept', 'failed', 'dry-run', 'pending'];

/** `limit` (default 100, at most 500) and `before`, or undefined if invalid. */
function paging(
  limit: string | undefined,
  before: string | undefined,
): { limit: number; before?: number } | undefined {
  const max = parseCount(limit ?? String(DEFAULT_LIMIT));
  const cursor = before === undefined ? undefined : parseCount(before);
  if (max === undefined || (before !== undefined && cursor === undefined))
    return undefined;
  return {
    limit: Math.min(max, MAX_LIMIT),
    ...(cursor !== undefined && { before: cursor }),
  };
}

/** The entries whose value is set. */
function pick<T extends Record<string, string | undefined>>(
  values: T,
): { [K in keyof T]?: string } {
  return Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== undefined),
  ) as { [K in keyof T]?: string };
}

function parseCount(value: string): number | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
}

/**
 * A token that changes when the log grows or a rule file is added, removed or
 * touched. Only stat calls and two directory listings.
 */
function version(auditPath: string, ruleDirs: readonly string[]): string {
  const parts: (string | number)[] = [fileState(auditPath)];
  for (const dir of ruleDirs)
    if (existsSync(dir))
      for (const file of readdirSync(dir).toSorted())
        if (file.endsWith('.yaml') || file.startsWith('create-folders.'))
          parts.push(`${file}:${fileState(join(dir, file))}`);
  return createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16);
}

function fileState(path: string): string {
  try {
    const { size, mtimeMs } = statSync(path);
    return `${size}.${mtimeMs}`;
  } catch {
    return '-';
  }
}
