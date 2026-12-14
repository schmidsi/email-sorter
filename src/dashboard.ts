import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { AuditLog, verifyChain, type ChainBreak } from './audit.ts';
import {
  RuleStore,
  RuleStoreError,
  type RuleInput,
  type RuleView,
} from './rule-store.ts';

export type { ChainBreak, RuleInput, RuleView };

export interface DashboardDeps {
  readonly personalDir: string;
  readonly communityDir: string;
  readonly auditPath: string;
  /** Built frontend. Served only if the directory exists. */
  readonly webDir?: string;
}

/** One audit line: its 1-based line number and the parsed JSON. */
export interface LogEntry {
  readonly line: number;
  readonly entry: Readonly<Record<string, unknown>>;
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

/** Response of `GET /api/rules`. */
export interface RulesResponse {
  readonly rules: readonly RuleView[];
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
  const { personalDir, communityDir, auditPath, webDir } = deps;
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
        !c.req.header('content-type')?.startsWith('application/json')
      )
        return c.json<ErrorResponse>({ error: 'expected JSON' }, 415);
    }
    return next();
  });

  app.get('/api/log', (c) => {
    const { limit, before, account, event, folder, rule } = c.req.query();
    const max = parseCount(limit ?? String(DEFAULT_LIMIT));
    const cursor = before === undefined ? Infinity : parseCount(before);
    if (max === undefined || cursor === undefined)
      return c.json<ErrorResponse>(
        { error: 'limit and before must be positive integers' },
        400,
      );
    const keep = ({ entry }: LogEntry) =>
      (account === undefined || entry.account === account) &&
      (event === undefined || entry.event === event) &&
      (folder === undefined || entry.folder === folder) &&
      (rule === undefined || ruleOf(entry) === rule);

    const { entries, breaks } = readLog(auditPath);
    const matching = entries.filter((e) => e.line < cursor && keep(e));
    const page = matching.slice(-Math.min(max, MAX_LIMIT)).toReversed();
    return c.json<LogResponse>({
      entries: page,
      nextBefore: matching.length > page.length ? page.at(-1)!.line : null,
      breaks,
    });
  });

  app.get('/api/rules', (c) => c.json<RulesResponse>({ rules: store.list() }));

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

/** The rule an audit entry is about: what a decision matched or a move taught. */
function ruleOf(entry: Readonly<Record<string, unknown>>): unknown {
  const reason = entry.reason as
    | { kind?: string; ruleId?: unknown }
    | undefined;
  return reason?.kind === 'rule' ? reason.ruleId : (entry.rule ?? entry.id);
}

function parseCount(value: string): number | undefined {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 ? n : undefined;
}

function readLog(path: string): { entries: LogEntry[]; breaks: ChainBreak[] } {
  const lines = existsSync(path)
    ? readFileSync(path, 'utf8')
        .split('\n')
        .filter((l) => l !== '')
    : [];
  const entries = lines.flatMap((text, index) => {
    try {
      return [{ line: index + 1, entry: JSON.parse(text) }];
    } catch {
      return []; // reported as a chain break
    }
  });
  return { entries, breaks: [...verifyChain(lines).breaks] };
}
