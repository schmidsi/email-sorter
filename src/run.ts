import { randomBytes } from 'node:crypto';
import type { AuditLog } from './audit.ts';

export interface RunInfo {
  readonly account: string;
  readonly live: boolean;
  /** How many of the newest inbox messages. Absent with `all`. */
  readonly last?: number;
  readonly all?: boolean;
  readonly now?: () => Date;
}

/** What a run reports: where each message went, and whether the move failed. */
export interface RunResult {
  readonly decision: { readonly folder: string };
  readonly error?: string;
}

/**
 * Brackets one account's sort run with `run-started` and `run-finished`
 * entries. The work gets an audit log that stamps every entry with the run id.
 * `run-finished` is also written when the work throws; the error is rethrown.
 */
export async function recordRun<T extends RunResult>(
  audit: AuditLog,
  info: RunInfo,
  work: (runAudit: AuditLog) => Promise<readonly T[]>,
): Promise<readonly T[]> {
  const { account, live, last, all, now = () => new Date() } = info;
  const runAudit = audit.withFields({ run: randomBytes(6).toString('hex') });
  runAudit.append({
    event: 'run-started',
    at: now().toISOString(),
    account,
    live,
    ...(all ? { all: true } : { last }),
  });
  const counts: Record<string, number> = {};
  let failures = 0;
  let error: string | undefined;
  try {
    const results = await work(runAudit);
    for (const { decision, error: failed } of results) {
      counts[decision.folder] = (counts[decision.folder] ?? 0) + 1;
      if (failed !== undefined) failures++;
    }
    return results;
  } catch (thrown) {
    error = thrown instanceof Error ? thrown.message : String(thrown);
    throw thrown;
  } finally {
    runAudit.append({
      event: 'run-finished',
      at: now().toISOString(),
      account,
      live,
      counts,
      failures,
      ...(error !== undefined && { error }),
    });
  }
}
