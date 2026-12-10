# Architecture

## Principles

1. **Capabilities, not promises.** Security properties come from what the code
   _can_ do: no SMTP library, a mailbox interface with only `fetch` and `move`,
   an LLM call without tools.
2. **Pure core, thin shell.** Classification, learning and rule matching are
   pure functions (`Message → Decision`) and easy to test first. IO lives in
   small adapters at the edges.
3. **IMAP-first.** One protocol covers Fastmail and Gmail (app password).
4. **One container, one process, one volume.** No Postgres, no Redis, no queue.

## Overview

```
                ┌──────────────────────────── container (non-root, read-only fs) ────────────────────────────┐
                │                                                                                              │
 IMAP server ◄──┤  ImapMailbox ──► Watcher ──► Pipeline (pure) ──► Executor ──► ImapMailbox.move()           │
 (Fastmail,     │   fetch/move     IDLE INBOX   auth → rules →      allowlisted   │                            │
  Gmail)        │   only           + poll       headers → LLM →     folders only  ├──► AuditLog (JSONL, +a)    │
                │                  folders      default Inbox                     │                            │
                │                    │                                           └──► Unsubscriber (one-click)──┼──► HTTPS POST
                │                    ▼                                                                         │
                │                  MoveTracker ──► Learner (pure) ──► RuleStore (rules.yaml)                   │
                │                  (SQLite)                                                                    │
                │                                         Classifier ──► Anthropic API (label enum, no tools) ─┼──►
                └──────────────────────────────────────────────────────────────────────────────────────────────┘
                   /data volume: state.sqlite, rules/personal.yaml, rules/community/*.yaml, audit/audit.jsonl
```

## Components

| Component        | Responsibility                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Pure? |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| **ImapMailbox**  | The only IMAP adapter. Exposes `checkFolders`, `createFolders` (missing configured folders only), `fetchSince` (BODY.PEEK, no `\Seen`), `move(uid, from, to)` and `watchInbox` (IDLE on its own connection). **No** `delete`, `rename`, `append`, `expunge` or flag changes. `move` rejects anything but sorting folders. Connecting refuses servers without the MOVE extension, because the client library would otherwise copy, flag `\Deleted` and expunge. A capability test pins this surface.                                 | no    |
| **Watcher**      | Per account: IDLE on INBOX for new mail. Polls managed folders every N minutes to detect user moves: with CONDSTORE/MODSEQ (cheap "what changed" queries) where the server supports it, otherwise by comparing each folder's UID list with the last poll. Both paths are required. IMAP IDLE watches one folder per connection, hence polling.                                                                                                                                                                                      | no    |
| **MoveTracker**  | SQLite: `(account, message_key) → folder, placed_by (system/user), placed_at`. `message_key` = `Message-ID`, or a hash of the raw message if it has none (Gmail `X-GM-MSGID` later, if needed). We record _our_ moves before doing them, so any other folder change is a user move.                                                                                                                                                                                                                                                 | no    |
| **AuthVerifier** | Produces `AuthVerdict {dkim, spf, dmarc, aligned_domain, signed_headers}`. Uses the receiving server's topmost `Authentication-Results`, or its `ARC-Authentication-Results` when that sits above it (complete, while Fastmail splits A-R over several headers); headers lower down may be the sender's own plus our own DKIM verification where we need to know _which headers_ were signed (one-click unsubscribe).                                                                                                               | yes*  |
| **Pipeline**     | `(Message, AuthVerdict, Rules) → Decision`. Order: forged brand (unauthenticated mail from a protected domain) → authenticated personal rules → display-name checks (a protected brand's address or name in the display name → Spam; any other address → Spam only if the sender is unauthenticated, since platforms send as "Studio info@studio.ch via Eversports") → remaining personal rules → community rules, including the built-in `rules/community/defaults.yaml` → LLM → default Inbox. Every decision carries a `reason`. | yes   |
| **Classifier**   | Interface `classify(ClassifierInput) → {label, reason}` so models are swappable (Anthropic, local model, decision model, ...). First implementation: Anthropic API, `claude-haiku-5-5`, model id from config. Input: selected headers + truncated plain-text body, marked as untrusted data. Output: structured output constrained to the label enum. No tools, no follow-up turns.                                                                                                                                                 | no    |
| **Learner**      | `(UserMove, Message, AuthVerdict) → RuleChange?`. Encodes the "no rule if" exceptions: auth failed, target is Archive, bulk cleanup of old mail, mixed sender (needs a narrower key).                                                                                                                                                                                                                                                                                                                                               | yes   |
| **RuleStore**    | Reads `rules/personal.yaml` and `rules/community/*.yaml`, writes personal rules atomically (temp file + rename), reloads on external edits. `rules/` is a git repo inside the volume; every learned rule is a commit (via `isomorphic-git`, so the image needs no git binary).                                                                                                                                                                                                                                                      | no    |
| **Executor**     | Applies a `Decision`: writes the `decision` audit entry → records in MoveTracker → `move` → `moved` audit entry. A failed move is audited (`move-failed`) and tracked back to the Inbox. **Dry-run** = the executor gets no mailbox and no tracker, so it can only log.                                                                                                                                                                                                                                                             | no    |
| **Unsubscriber** | Split into producer and worker. The Executor writes validated one-click requests (URL, POST body, message key) into a **separate** SQLite file `unsubscribe.sqlite`. A worker with no mail access drains it: RFC 8058 POST only, no redirects, public IPs only, timeout. MVP: the worker runs in-process. Hardening: a separate container that mounts only `unsubscribe.sqlite` (backlog 003).                                                                                                                                      | no    |
| **AuditLog**     | Append-only JSONL with a hash chain (`prev_hash`) so tampering is detectable. `chattr +a` is set on the host file, because the container lacks the capability to set it.                                                                                                                                                                                                                                                                                                                                                            | no    |

\* AuthVerifier is pure over the raw message plus DNS lookups; DNS is injected.

## Rule format (sketch)

```yaml
- id: r_2026-12-03_a1b2
  match:
    from: annoying@idiot.com # or from_domain, list_id, from_regex, subject_regex, headers
    require_auth: true # default; only matches DKIM/DMARC-aligned mail
  action: ignore # inbox | newsletter | papertrail | notifications | ignore | spam
  source: learned # learned | manual | community:<pack>
  created: 2026-12-03T14:02:00Z
  evidence: ['<message-id>']
```

Precedence: personal > community. Within a file, the most specific match wins
(sender + list_id beats sender, which beats domain). Pattern conditions
(`from_regex`, `subject_regex`, `headers`) narrow a rule but don't rank it;
between equally specific rules, the earlier one in the file wins. Regexes are
case-insensitive.

## Deployment

- Image: multi-stage build → distroless, non-root, read-only root filesystem,
  one `/data` volume.
- Config: `config.yaml` (accounts, folder mapping, dry-run, poll interval,
  languages) plus secrets via env (IMAP app passwords, `ANTHROPIC_API_KEY`).
- Egress: only the IMAP hosts, `api.anthropic.com`, and DNS. The unsubscribe
  worker needs arbitrary HTTPS. That is accepted for the MVP; hardening moves it
  into its own container (backlog 003).
- Coolify: a single Docker Compose service.

## Rollout features

- **Dry-run mode** first: decide and log, but don't move. Builds trust and a
  test corpus.
- **Bootstrap**: on first start, learn rules from mail already sitting in the
  managed folders.
- **`why <message-id>`** CLI: shows the decision, the reason and the audit
  trail.

## Testing

- Pure core: unit tests (most of the TDD happens here).
- Adapters: integration tests against real IMAP servers in Docker via
  Testcontainers: GreenMail (no CONDSTORE, covers the fallback path) and Dovecot
  (CONDSTORE), including MOVE and IDLE.
- Fixtures: anonymized real headers from Fastmail and Gmail (auth results,
  List-*, Feedback-ID).
- LLM: classifier tests with a fake; separate opt-in eval script against real
  mail samples.

## Stack

TypeScript on Node (LTS), `imapflow`, `mailparser`, `mailauth`,
`@anthropic-ai/sdk`, `node:sqlite` (built into Node, no native dependency),
`yaml`, `isomorphic-git`, vitest. IMAP integration tests use GreenMail in
Docker.

## Decisions (2026-12-03)

1. Stack: TypeScript/Node.
2. Classifier: Haiku 5.5 first, behind a swappable interface.
3. `rules/` is auto-committed to git inside the volume.
4. Unsubscriber: queue in its own SQLite file; the worker runs in-process for
   the MVP. **First make it work, then make it secure** — isolation is a
   hardening task.

## Milestones

1. **Skeleton:** repo setup, config loading, pure `Pipeline` with rules + header
   heuristics, audit log. Everything testable without a mail server.
2. **IMAP read path:** connect, IDLE on INBOX, fetch and parse, AuthVerifier,
   dry-run decisions to the audit log. Run against real Fastmail + Gmail in
   dry-run.
3. **Acting:** Executor with `move`, MoveTracker, Docker image, Coolify
   deployment.
4. **Learning:** detect user moves, Learner, RuleStore with git, bootstrap from
   existing folders.
5. **LLM:** Classifier interface + Anthropic implementation, eval script on real
   samples.
6. **Unsubscribe:** queue + in-process worker.
7. **Hardening:** backlog 003.
