# Decision: no LLM in the sorter

Status: decided by Simon on 2026-12-15. `CLAUDE.md`, `README.md` and
`docs/architecture.md` are updated. The classifier was never built, so no code
changes.

## Where the LLM came from

Backlog 001 put it in as the fallback for unknown senders ("LLM classification
(soft)"), following the market research (krantz, Stalwart). The reason was never
argued beyond that: it was assumed that rules alone leave too much unsorted. It
has not been built.

## What the data says

In the local audit log, rules decided 5794 of 10142 decisions (57%). The other
4348 fell through to the Inbox, which is the safe default and where one move
teaches a rule.

## What we do

- The sorter stays deterministic: rules and header heuristics, then Inbox.
- A separate, optional system may use an LLM to look at what stays unsorted and
  **propose rules**. It writes to its own file (for example
  `rules/personal/suggested.yaml`), so its rules have their own source in the
  log and can be reviewed, edited or deleted in the dashboard (backlog 005). It
  never moves mail itself.

## Why

- No API key, no egress to an LLM provider, no mail content leaving the server.
- No prompt injection surface in the path that moves mail.
- Every move traces back to a rule a human can read.
- The sorter needs no message bodies, which makes the mail gateway possible
  (backlog 003).

## Cost

- A new sender stays in the Inbox until one move or a suggested rule covers it.
- One-off mail from senders never seen again is never sorted.
