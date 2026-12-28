# email-sorter

Self-hosted service that sorts incoming mail into folders. It cannot send or
delete mail.

**Status:** sorting by rules and learning from your moves work, run by hand from
the command line, plus a local dashboard for the log and the rules. Watching the
inbox is planned (see the milestones in
[docs/architecture.md](docs/architecture.md)). There is no LLM in the sorter.

## Quick Start

You need [mise](https://mise.jdx.dev)
([activated in your shell](https://mise.jdx.dev/getting-started.html)) and
Docker (running, for the integration tests).

```sh
git clone git@github.com:schmidsi/email-sorter.git
cd email-sorter
mise install                             # Node, gitleaks and the 1Password CLI
git config core.hooksPath .githooks      # blocks pushes that leak secrets
npm ci
npm test                                 # no mailbox or secrets needed
```

To run it against your own mailbox:

1. `cp config.example.yaml config.yaml`, then fill in your accounts and folder
   names.
2. `cp .env.example .env`, then fill in the 1Password references to your IMAP
   app passwords. Delete the lines you don't use.
3. Save a 1Password service account token in the macOS Keychain (on other
   systems, set `OP_SERVICE_ACCOUNT_TOKEN`):
   ```sh
   security add-generic-password -a "$USER" -s op-sa-email-sorter -w
   ```
4. `npm run dry-run` prints where your newest mail would go, without moving
   anything.

Without 1Password: skip steps 2 and 3, set the password variables in your
environment, and run `node src/cli/sort.ts`.

## Common Tasks

| Command                    | What it does                                 |
| -------------------------- | -------------------------------------------- |
| `npm test`                 | Runs all tests (needs Docker)                |
| `npm run test:unit`        | Runs the tests that don't need Docker        |
| `npm run test:watch`       | Reruns tests when files change               |
| `npm run typecheck`        | Checks the types                             |
| `npm run lint`             | Checks code and formatting                   |
| `npm run lint:fix`         | Fixes lint and formatting where possible     |
| `npm run dry-run`          | Shows where new mail would go, moves nothing |
| `npm run dry-run:last-200` | The same for 200 messages (or `:last-50`)    |
| `npm run create-folders`   | Creates missing folders on the mail server   |
| `npm run sort-live`        | **Moves** mail, needs `-- --account NAME`    |
| `npm run dev`              | Dashboard for development, reloads on change |
| `npm run dashboard`        | Dashboard from the last `npm run build:web`  |

`npm run dev` starts the dashboard API (restarts when `src/` changes) and the
web UI with hot reload: open <http://localhost:5173>. It listens on localhost
only and has no login. It shows the audit log and edits your personal rules; it
has no access to the mailbox.

In development the page also shows the [Agentation](https://agentation.dev)
feedback toolbar: click an element and write what should change. `npm run dev`
starts its local server on port 4748, and `.mcp.json` gives a Claude Code
session in this repo the tools to read those notes. The notes include the text
of what you clicked (so real senders and subjects) and stay on your machine. The
built dashboard does not load the toolbar.

The mail commands look at the newest 20 inbox messages. Change that with
`-- --last N`, take the whole inbox with `-- --all` (read in batches of 50), or
pick one account with `-- --account NAME`:
`npm run dry-run -- --account fastmail --last 100`.

`sort-live` always moves mail, even with `dry_run: true` in `config.yaml`. A
move that fails doesn't stop the run: failed messages are listed at the end and
the command exits with an error.

With `--new`, `sort-live` only touches mail it has not seen in the inbox before,
so mail you put back stays there. A rule it learns then applies to mail that
arrives later; run without `--new` to apply it to the whole inbox. A move that
failed is not retried with `--new` either.

**What each folder is for.** The folders differ in how much attention the mail
gets, and the built-in rules are written to that:

- **Inbox**: you look at every message and may have to act.
- **Notifications**: you look through them from time to time.
- **Newsletter**: you read them when you have time, and miss nothing if you
  don't.
- **Papertrail**: you bought or reserved something (receipts, invoices, travel
  and table bookings) and may search for it later, or skim the folder now and
  then.
- **Ignore**: you don't look at it and will hardly ever need it, but it stays
  searchable.

**Learning from your moves.** Before sorting, `sort-live` looks for mail you
moved since the last run. Moving one message from a sender into a folder files
all their mail there from then on: the rule lands in
`rules/personal/learned.yaml`, which you can edit. Moves to Archive (or
Unsubscribe) teach nothing, nor does mail that failed DMARC (it may be forged).
On the first run, folders are tracked from their current end, so only moves made
after that run count.

**People you wrote to.** `sort-live` also reads your Sent folder (recipients and
dates only). Mail from anyone you have written to goes to the Inbox, unless one
of your own rules says otherwise.

**Folder requests.** The dashboard can't touch your mailbox. Its "create
folders" button leaves a request that the next `sort-live` for that account
carries out.

## Run on a Server

`deploy/systemd/` has user units for a Linux host: a timer that runs
`sort-live --new` for one account every 5 minutes, and the dashboard on
localhost port 8788. Give the live copy its own Unix user (with
`loginctl enable-linger`) and its own 1Password vault, so nothing you develop or
install elsewhere on the host can read your mail. The units expect:

- a clone at `~/email-sorter-live`, separate from the one you develop in, so
  unfinished code never moves mail. It holds `config.yaml`, `.env`, `data/` and
  `rules/personal/`.
- mise in `~/.local/bin`, then `mise install`, `npm ci` and `npm run build:web`
- the 1Password service account token in `~/.config/op/token` (mode 0600)

```sh
cp deploy/systemd/* ~/.config/systemd/user/ && systemctl --user daemon-reload
systemctl --user enable --now email-sorter@fastmail.timer   # the account name
systemctl --user enable --now email-sorter-dashboard
journalctl --user -u email-sorter@fastmail -f
```

Run `sort-live` in one place only: a second copy elsewhere has its own move
history and audit log. From your own machine, `ssh -L 8788:localhost:8788 HOST`
opens the dashboard on <http://localhost:8788>. The dashboard has no login, so
keep other local users away from that port. For development, forward 5173
and 4748.

## Software Architecture

The numbers are the suggested reading path: start at **(1)** and follow them to
understand the code.

How one message flows through `src/` when it is sorted:

```
imap.ts         fetch the message
  → message.ts  parse it
  → auth.ts     is the sender real?
  → pipeline.ts decide on a folder, using rules.ts
  → executor.ts move it
```

And when you moved it yourself (at the start of `sort-live`):

```
learn.ts           scan each folder for mail that arrived since the last run
  → move-tracker.ts was it somewhere else before? Then you moved it.
  → learner.ts      turn the move into a sender rule
  → learn.ts        save it to rules/personal/learned.yaml
```

**Documentation**

- `/README.md` - This file
- `/docs/` - Contains documentation and project management
- `/docs/architecture.md` - Overview of the system architecture, including parts
  not built yet **(1)**
- `/docs/MARKET_RESEARCH.md` - Existing tools, and why we build our own
- `/docs/backlog/` - Decisions and planned work, numbered in the order they came
  up
- `/docs/backlog/000_initial_prompt.md` - The original idea
- `/docs/backlog/001_decisions_from_initial_challenge.md` - What each folder
  means, and the first decisions
- `/docs/backlog/002_unsubscribe_folder.md` - Planned: unsubscribing by moving
  mail to a folder
- `/docs/backlog/003_hardening.md` - Planned: security hardening
- `/docs/backlog/004_decisions_2026-12-08.md` - Decisions from the code
  walkthrough
- `/CLAUDE.md` - Security constraints and workflow, for AI agents and humans
- `/LICENSE` - MIT

**Sorting rules**

- `/rules/` - Hard-coded sorting rules. This folder only contains .yaml files
- `/rules/community/defaults.yaml` - Built-in rules for receipts, notifications
  and newsletters **(9)**
- `/rules/personal/` - Your own rules, which win over the built-in ones (not in
  git). `sort-live` writes what it learns from your moves to `learned.yaml`; you
  can edit it or add your own files next to it

**Code**

- `/src/` - The application code
- `/src/domain.ts` - The core types: `Message`, `AuthVerdict`, `Decision` and
  the list of folders **(2)**
- `/src/cli/` - The commands behind the npm scripts
- `/src/cli/sort.ts` - Entry point of `dry-run` and `sort-live`: loads config
  and rules, connects, prints the result **(3)**
- `/src/cli/create-folders.ts` - Entry point of `create-folders`
- `/src/sort.ts` - The main loop: fetch, parse, decide and execute, message by
  message **(4)**
- `/src/message.ts` - Parses a raw email into a `Message` **(5)**
- `/src/auth.ts` - Reads from the headers whether the sender is genuine (DKIM,
  SPF, DMARC) **(6)**
- `/src/pipeline.ts` - Decides which folder a message goes to. The heart of the
  project **(7)**
- `/src/rules.ts` - Parses the rule files and finds the best matching rule
  **(8)**
- `/src/executor.ts` - Carries out a decision: log it, remember it, move the
  message **(10)**
- `/src/imap.ts` - The only code that talks to the mail server. Deliberately
  cannot delete or send **(11)**
- `/src/move-tracker.ts` - Remembers in SQLite where each message was last seen,
  and how far each folder was scanned **(12)**
- `/src/learn.ts` - Finds the messages you moved and saves the rules they teach
  **(13)**
- `/src/learner.ts` - Turns one of your moves into a sender rule (pure) **(14)**
- `/src/audit.ts` - Tamper-evident log of every action **(15)**
- `/src/config.ts` - Parses and validates `config.yaml`
- `/src/create-folders.ts` - Creates missing folders and logs them
- `/src/util.ts` - Small shared helper

**Tests**

- `/test/` - Unit tests, one `<module>.test.ts` per module in `/src/`. Also:
- `/test/pipeline.test.ts` - The sorting decisions as examples, good to read
  next to **(7)**
- `/test/defaults.test.ts` - Tests the built-in rules in `defaults.yaml`
- `/test/imap-move.test.ts` - Tests that mail servers without MOVE support are
  refused
- `/test/learn.test.ts` - Your moves as examples, good to read next to **(13)**
- `/test/fixtures.ts` - Helpers to build test messages
- `/test/integration/imap.test.ts` - Tests `imap.ts` against a real mail server
  in Docker

**Configuration and tooling**

- `/config.example.yaml` - Template for `config.yaml`
- `/config.yaml` - Your accounts and folders (you create it, not in git)
- `/.env.example` - Template for `.env`
- `/.env` - 1Password references to your passwords (you create it, not in git)
- `/data/` - Audit log and SQLite database (created when you run it, not in git)
- `/deploy/systemd/` - Units for running it on a server
- `/scripts/with-secrets` - Runs a command with the passwords from 1Password
- `/package.json`, `/package-lock.json` - Dependencies and npm scripts
- `/mise.toml` - Tool versions
- `/tsconfig.json`, `/tsconfig.build.json` - TypeScript settings for type
  checking and for the build
- `/.oxlintrc.json`, `/.oxfmtrc.json` - Linter and formatter settings
- `/.gitignore` - Keeps secrets, personal rules and runtime data out of git
- `/.githooks/pre-push` - Stops pushes containing secrets or personal data
- `/.githooks/allowed-commit-emails` - Email addresses allowed in commits
- `/.github/workflows/test.yml` - CI: type check, lint and tests
- `/.github/workflows/leak-check.yml` - CI: scan for leaked secrets
