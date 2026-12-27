# email-sorter

Self-hosted, open-source (MIT) service that sorts incoming mail into folders and
learns from the user's folder moves. See `docs/MARKET_RESEARCH.md` and
`docs/backlog/` for context and decisions.

## Non-negotiable security constraints

- The service must never be able to send email. No SMTP code, no reply/forward
  features.
- No LLM in the sorter. Mail is sorted by rules and header heuristics only; the
  fallback is the Inbox. A separate system may propose rules (backlog 006), but
  it never moves mail.
- Mailbox actions are limited to MOVE between configured folders and CREATE of
  missing configured folders. Never delete, rename, append, expunge or change
  flags.
- Every action goes to the append-only audit log.

## Folder meanings

When deciding where a rule sends mail, go by "What each folder is for" in
`README.md` (how much attention the mail gets), not by who sent it.

## Workflow

- Always commit and push; don't wait to be asked. Commit as the repo-local git
  identity ("Simon Agent").
- Strict TDD cycle, one commit per step:
  1. Write tests first → commit the **red** tests.
  2. Implement → commit with tests **green**.
  3. Refactor (easier to reason about, less code) → commit with tests **green**.
- Style: `npm run lint:fix` before committing (oxlint + oxfmt, max 80 columns).
  Use a list instead of a Markdown table that would be wider than that.
- Default branch is `main`.
- Leak protection: `git config core.hooksPath .githooks` once per clone. Never
  bypass the pre-push hook (`--no-verify`). Personal patterns go in
  `.git/info/leak-denylist` (exceptions in `.git/info/leak-allowlist`), never in
  the repo.

## Communication

- When you need input on several points, number them (1., 2., 3., ...) so they
  can be answered by number.
