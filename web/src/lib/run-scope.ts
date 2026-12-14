import type { RunRow } from '../../../src/dashboard.ts';

/**
 * The run id to ask the API for. "last" is the latest run of any account, so
 * with an account selected it becomes that account's latest run. Undefined: no
 * run filter. Null: there is no such run (yet), so nothing matches.
 */
export function resolveRun(
  run: string | undefined,
  account: string | undefined,
  lastRuns: readonly RunRow[] | undefined,
): string | undefined | null {
  if (run !== 'last' || account === undefined) return run;
  return lastRuns?.find((r) => r.account === account)?.run ?? null;
}
