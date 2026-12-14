# Dashboard, second round

From a UX audit against real data (2026-12-14) and Simon's answers. The first
version (backlog 005) is a raw log viewer. This round makes it something to act
from. The security rules of 005 stay: no mailbox access, no `config.yaml`,
writes only personal rules and the audit log.

## What the sorter must record (small changes in `src/`)

The dashboard only knows what the audit log says, so three things are added
there. Old entries lack them; the dashboard shows what exists.

1. **Mail date.** `decision` entries gain `date` (the message's `Date` header as
   ISO, omitted if missing or unparseable). Without it "first seen" and "last
   seen" of a sender would be the time of sorting.
2. **Runs.** `src/cli/sort.ts` writes `run-started` (`run`: a random id,
   `account`, `live`, `last` or `all`) before sorting an account and
   `run-finished` (`run`, counts per folder, failures) after it, also when the
   run throws. Every entry written during the run carries `run`. Entries from
   before this change belong to no run.
3. **Warnings** already exist: `{event: 'warning', account, warning, message}`
   with an open set of `warning` codes.

## Server

- **Log index.** The log is append-only, so the dashboard keeps it parsed in
  memory and reads only the bytes appended since the last request (re-read
  everything if the file shrank). Chain verification continues from where it
  stopped. No request parses the whole file again.
- **Messages** (`GET /api/messages`): one row per sorted message: the `decision`
  joined with its `moved` or `move-failed` (same account and uid, the next one
  after the decision; they are not adjacent). Status: `moved`, `kept` (inbox),
  `failed`, `dry-run`, `pending` (live decision without an outcome yet).
  Filters: `q` (substring of sender or subject, case- insensitive), `account`,
  `folder`, `status`, `run` (an id, or `last`), `rule` (source plus id),
  `sender`. Newest first, paged.
- **Events** (`GET /api/log`) stays as it is, for everything else and for raw
  inspection. It gains the `run` filter.
- **Runs** (`GET /api/runs`): newest first, each with account, live or dry,
  start, end (or still running), and counts per folder and status.
- **Summary** (`GET /api/summary?run=`): counts per folder and status for the
  selected scope (a run, or everything), the last run per account, and the
  latest warning per account and code.
- **Senders** (`GET /api/senders`): per sender address: message count, counts
  per folder, first and last mail date, the rules that matched it. Filters: `q`,
  `account`, `folder` (for "what stays in the inbox"), sort by count or last
  seen, paged. `replied` (did I ever reply to them) is shown once the sorter
  records it; see open questions.
- **Accounts** (`GET /api/accounts`): accounts are the names seen in the log.
  Per account: message counts per folder and status, last run, folders created
  (`create-folder` events), warnings.
- **Rule usage.** `GET /api/rules` adds `matches` and `lastMatched` per rule,
  counted from decisions by `reason.source` and `reason.ruleId`.
- **Rule preview** (`POST /api/rules/preview`): how many past messages a rule
  draft would match, with a few examples. Only sender and subject are in the
  log, so the conditions `list_id` and `headers` cannot be checked: the response
  says which conditions were ignored.
- **Changes** (`GET /api/version`): a cheap token (log size plus the rule files'
  modification times). The page polls it every few seconds and reloads its data
  when it changes.

## Pages

- **Messages** (start page). One row per message: mail date or sorting time
  (local time), account, sender, subject, folder, status, reason. A search box
  and filters that apply as you type, all kept in the URL. A run selector: last
  run, a specific run, all. A summary line for the selected scope: counts per
  folder, failures, each a link to the filtered list. Warnings and chain breaks
  on top. The expanded row explains the decision in words first (rule and what
  it matched on, auth verdict), then the raw entries. Every row has **Make a
  rule**: the rule form opens prefilled with the sender (or its domain) and the
  folder, generates the id, and shows the preview count.
- **Senders.** The list above with search, a folder filter and counts. Each
  sender links to its messages and has **Make a rule**. "Inbox only" answers
  "what could a rule handle".
- **Rules.** As before, plus matches and last match. Community rules get
  **Override**: a prefilled personal rule with the same match. Ids are
  generated; long ids don't break mid-word.
- **Accounts.** Stats per account, last run, warnings, folders created.
- **Events.** The raw log view of the first version, for rule changes, folder
  creation, warnings and tamper checks.
- Every page refreshes itself when the data changes. Times are local.

## Decisions

1. **Create-folders.** The dashboard keeps no mailbox access. Its button
   (`POST /api/accounts/:account/folder-request`, no body, no content type
   needed, Origin check still applies) records a request: the audit entry
   `folders-requested` (`at`, `account`), then a marker file
   `data/requests/create-folders.<account>` holding `{"account", "at"}`
   (`--requests DIR` changes the directory). Only accounts seen in the log can
   be requested; asking twice returns the pending request without a second
   entry. The sorter reads the markers with `src/folder-requests.ts`
   (`listFolderRequests`, `readFolderRequest`, `removeFolderRequest`) and, on
   its next live run, creates the configured folders and removes the marker.
   `GET /api/accounts` shows a pending request as `folderRequest: {at}`, and
   `/api/version` changes when a marker appears or goes.
2. **Replied-to senders.** The sorter records
   `{event: 'replied', at, account, to, replied_at}` once per account and
   address. The log index keeps the earliest reply per address (all accounts,
   and per account). A sender row carries `replied?: {at?}` (`at` absent when
   the date is unknown), and `GET /api/senders?replied=yes|no` filters on it. A
   reply to an address with no sorted mail creates no sender row.
