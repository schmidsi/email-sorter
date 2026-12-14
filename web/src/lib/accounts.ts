import type { AccountRow } from '../../../src/dashboard.ts';

/**
 * Accounts with a recorded sort run, and the names that only appear in the log
 * (usually renamed or removed accounts). The order is kept within each group.
 */
export function splitAccounts<T extends AccountRow>(
  accounts: readonly T[],
): {
  current: T[];
  earlier: T[];
} {
  return {
    current: accounts.filter((a) => a.lastRun !== undefined),
    earlier: accounts.filter((a) => a.lastRun === undefined),
  };
}
