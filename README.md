# email-sorter

Self-hosted service that sorts incoming mail into folders. It cannot send or
delete mail.

**Status:** sorting by rules and learning from your moves work, run by hand from
the command line. Watching the inbox and the LLM classifier are planned (see the
milestones in [docs/architecture.md](docs/architecture.md)).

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

The mail commands look at the newest 20 inbox messages. Change that with
`-- --last N`, take the whole inbox with `-- --all` (read in batches of 50), or
pick one account with `-- --account NAME`:
`npm run dry-run -- --account fastmail --last 100`.

`sort-live` always moves mail, even with `dry_run: true` in `config.yaml`.

**Learning from your moves.** Before sorting, `sort-live` looks for mail you
moved since the last run. Moving one message from a sender into a folder files
all their mail there from then on: the rule lands in
`rules/personal/learned.yaml`, which you can edit. Moves to Archive teach
nothing, nor does mail that failed DMARC (it may be forged). On the first run,
folders are tracked from their current end, so only moves made after that run
count.

## Software Architecture

The numbers are the suggested reading path: start at **(1)** and follow them to
understand the code.

How one message flows through `src/`:

```
imap.ts         fetch the message
  → message.ts  parse it
  → auth.ts     is the sender real?
  → pipeline.ts decide on a folder, using rules.ts
  → executor.ts move it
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
- `/rules/personal/` - Your own rules, which win over the built-in ones (you
  create it, not in git)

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
- `/src/move-tracker.ts` - Remembers in SQLite where we put each message, to
  recognize your moves later **(12)**
- `/src/learn.ts` - Finds the messages you moved and saves what they teach
- `/src/learner.ts` - Turns one of your moves into a sender rule (pure)
- `/src/audit.ts` - Tamper-evident log of every action **(13)**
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
- `/test/fixtures.ts` - Helpers to build test messages
- `/test/integration/imap.test.ts` - Tests `imap.ts` against a real mail server
  in Docker

**Configuration and tooling**

- `/config.example.yaml` - Template for `config.yaml`
- `/config.yaml` - Your accounts and folders (you create it, not in git)
- `/.env.example` - Template for `.env`
- `/.env` - 1Password references to your passwords (you create it, not in git)
- `/data/` - Audit log and SQLite database (created when you run it, not in git)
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
