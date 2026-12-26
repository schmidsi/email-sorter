import type {
  AccountRow,
  AccountWithRequest,
  RunRow,
} from '../../../src/dashboard.ts';
import { Alerts, Time } from '@/components/bits';
import { splitAccounts } from '@/lib/accounts';
import { fetchAccounts, requestFolders } from '@/lib/api';
import { useData } from '@/lib/data';
import { toSearch } from '@/lib/filters';
import { runLabel } from '@/lib/format';
import { useFetch } from '@/lib/hooks';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Link } from '@/lib/router';

export function AccountsView() {
  const { version } = useData();
  const { data, error, reload } = useFetch(fetchAccounts, 'accounts', version);
  const { current, earlier } = splitAccounts(data ?? []);
  return (
    <div className="space-y-10">
      <h1 className="text-2xl font-semibold">Accounts</h1>
      {error && <p role="alert">Error: {error}</p>}
      {data?.length === 0 && (
        <p className="text-muted-foreground">No accounts in the log yet.</p>
      )}
      {current.map((row) => (
        <AccountSection key={row.account} row={row} reload={reload} />
      ))}
      {earlier.length > 0 && (
        <div className="space-y-6 text-muted-foreground">
          <div className="space-y-1">
            <h2 className="text-lg font-semibold">Earlier account names</h2>
            <p className="text-sm">
              Names that appear in the log but have no recorded sort run.
              Usually an account that was renamed or removed.
            </p>
          </div>
          {earlier.map((row) => (
            <AccountSection
              key={row.account}
              row={row}
              reload={reload}
              earlier
            />
          ))}
        </div>
      )}
    </div>
  );
}

function AccountSection({
  row,
  reload,
  earlier = false,
}: {
  row: AccountWithRequest;
  reload: () => void;
  earlier?: boolean;
}) {
  const { account, tally, lastRun, foldersCreated, warnings, folderRequest } =
    row;
  return (
    <section
      key={account}
      className="space-y-3 border-t border-foreground pt-3"
    >
      <h2 className="text-lg font-semibold">
        <Link
          href={`/${toSearch({ account })}`}
          className="no-underline hover:underline"
        >
          {account}
        </Link>
      </h2>
      <dl className="grid grid-cols-[7rem_1fr] gap-y-2 text-sm sm:grid-cols-[10rem_1fr]">
        <dt className="text-muted-foreground">Messages</dt>
        <dd>
          {tally.total}
          {tally.total > 0 && ': '}
          {Object.entries(tally.folders).map(([folder, count], i) => (
            <span key={folder}>
              {i > 0 && ', '}
              <Link href={`/${toSearch({ account, folder })}`}>
                {folder} {count}
              </Link>
            </span>
          ))}
          {(tally.statuses.failed ?? 0) > 0 && (
            <>
              {'. '}
              <Link
                href={`/${toSearch({ account, status: 'failed' })}`}
                className="font-semibold text-destructive"
              >
                {tally.statuses.failed} failed
              </Link>
            </>
          )}
        </dd>
        <dt className="text-muted-foreground">Last run</dt>
        <dd>{lastRun ? <LastRun run={lastRun} /> : 'none recorded'}</dd>
        {(!earlier || folderRequest) && (
          <>
            <dt className="text-muted-foreground">Missing folders</dt>
            <dd>
              <FolderRequestControl
                account={account}
                pending={folderRequest?.at}
                reload={reload}
              />
            </dd>
          </>
        )}
        <dt className="text-muted-foreground">Folders created</dt>
        <dd>
          {foldersCreated.length === 0
            ? 'none recorded'
            : foldersCreated.map((f, i) => (
                <span key={f.folder + f.at}>
                  {i > 0 && ', '}
                  {f.folder} (<Time iso={f.at} />)
                </span>
              ))}
        </dd>
      </dl>
      <Warnings warnings={warnings} />
    </section>
  );
}

function LastRun({ run }: { run: RunRow }) {
  return (
    <>
      <Link href={`/${toSearch({ run: run.run })}`}>{runLabel(run)}</Link>
      {run.failures ? `, ${run.failures} failures` : ''}
      {run.error && (
        <span className="font-semibold"> (stopped: {run.error})</span>
      )}
    </>
  );
}

function Warnings({ warnings }: { warnings: AccountRow['warnings'] }) {
  if (warnings.length === 0) return null;
  return (
    <div className="space-y-2">
      <Alerts breaks={[]} warnings={warnings} />
    </div>
  );
}

/** Asks the sorter to create the account's folders. The dashboard cannot. */
function FolderRequestControl({
  account,
  pending,
  reload,
}: {
  account: string;
  pending: string | undefined;
  reload: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  if (pending !== undefined)
    return (
      <>
        Requested <Time iso={pending} />: the folders are created on the next
        live sort run.
      </>
    );
  const request = () =>
    requestFolders(account).then(reload, (e: Error) => setError(e.message));
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <Button variant="outline" size="sm" onClick={request}>
        Create missing folders
      </Button>
      <span className="text-xs text-muted-foreground">
        The dashboard has no mailbox access. The sorter creates the folders on
        its next live run.
      </span>
      {error && <span role="alert">Error: {error}</span>}
    </div>
  );
}
