# Architecture (draft, under discussion)

## Principles

1. **Capabilities, not promises.** Security properties come from what the code *can* do:
   no SMTP library, a mailbox interface with only `fetch` and `move`, an LLM call without tools.
2. **Pure core, thin shell.** Classification, learning and rule matching are pure functions
   (`Message → Decision`) and easy to test first. IO lives in small adapters at the edges.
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

| Component | Responsibility | Pure? |
|---|---|---|
| **ImapMailbox** | The only IMAP adapter. Exposes `list`, `fetch(headers/body)`, `move(uid, from, to)`, and `idle`. **No** `delete`, `append`, `expunge` or flag changes. `move` rejects folders outside the configured set. | no |
| **Watcher** | Per account: IDLE on INBOX for new mail. Polls managed folders every N minutes using CONDSTORE/MODSEQ (cheap "what changed" queries) to detect user moves. IMAP IDLE watches one folder per connection, hence polling. | no |
| **MoveTracker** | SQLite: `(account, message_key) → folder, placed_by (system/user), placed_at`. `message_key` = Gmail `X-GM-MSGID` or `Message-ID` (+ hash fallback). We record *our* moves before doing them, so any other folder change is a user move. | no |
| **AuthVerifier** | Produces `AuthVerdict {dkim, spf, dmarc, aligned_domain, signed_headers}`. Uses the receiving server's `Authentication-Results` (Fastmail and Gmail both add it) plus our own DKIM verification where we need to know *which headers* were signed (one-click unsubscribe). | yes* |
| **Pipeline** | `(Message, AuthVerdict, Rules) → Decision`. Order: forged-brand check → personal rules → community rules → header heuristics (List-Id, List-Unsubscribe, Auto-Submitted, Feedback-ID) → LLM → default Inbox. Every decision carries a `reason`. | yes |
| **Classifier** | Anthropic API call. Input: selected headers + truncated plain-text body, marked as untrusted data. Output: structured output constrained to the label enum. No tools, no follow-up turns. | no |
| **Learner** | `(UserMove, Message, AuthVerdict) → RuleChange?`. Encodes the "no rule if" exceptions: auth failed, target is Archive, bulk cleanup of old mail, mixed sender (needs a narrower key). | yes |
| **RuleStore** | Reads `rules/personal.yaml` and `rules/community/*.yaml`, writes personal rules atomically (temp file + rename), reloads on external edits. | no |
| **Executor** | Applies a `Decision`: writes the audit entry → records in MoveTracker → `move`. Supports **dry-run** (log only). | no |
| **Unsubscriber** | RFC 8058 one-click POST only (see backlog 002): DKIM-signed headers, no redirects, public IPs only, timeout. | no |
| **AuditLog** | Append-only JSONL with a hash chain (`prev_hash`) so tampering is detectable. `chattr +a` is set on the host file, because the container lacks the capability to set it. | no |

\* AuthVerifier is pure over the raw message plus DNS lookups; DNS is injected.

## Rule format (sketch)

```yaml
- id: r_2026-12-03_a1b2
  match:
    from: annoying@idiot.com        # or from_domain, list_id, subject_regex, header
    require_auth: true              # default; only matches DKIM/DMARC-aligned mail
  action: ignore                    # inbox | newsletter | papertrail | notifications | ignore | spam
  source: learned                   # learned | manual | community:<pack>
  created: 2026-12-03T14:02:00Z
  evidence: ["<message-id>"]
```

Precedence: personal > community. Within a file, the most specific match wins (sender + list_id
beats sender, which beats domain).

## Deployment

- Image: multi-stage build → distroless, non-root, read-only root filesystem, one `/data` volume.
- Config: `config.yaml` (accounts, folder mapping, dry-run, poll interval) plus secrets via env
  (IMAP app passwords, `ANTHROPIC_API_KEY`).
- Egress: only the IMAP hosts, `api.anthropic.com`, and DNS. One-click unsubscribe needs
  arbitrary HTTPS, which an egress allow-list cannot cover: either accept that (guarded by
  checks in code) or run the unsubscriber as a separate container with its own network policy.
- Coolify: a single Docker Compose service.

## Rollout features

- **Dry-run mode** first: decide and log, but don't move. Builds trust and a test corpus.
- **Bootstrap**: on first start, learn rules from mail already sitting in the managed folders.
- **`why <message-id>`** CLI: shows the decision, the reason and the audit trail.

## Testing

- Pure core: unit tests (most of the TDD happens here).
- Adapters: integration tests against a real IMAP server in Docker (GreenMail or Dovecot),
  including MOVE, CONDSTORE and IDLE.
- Fixtures: anonymized real headers from Fastmail and Gmail (auth results, List-*, Feedback-ID).
- LLM: classifier tests with a fake; separate opt-in eval script against real mail samples.

## Open decisions

1. Language / stack (see discussion).
2. Classifier model (cost vs. quality).
3. Whether the service auto-commits `rules/` to git inside the volume.
4. Unsubscriber in-process vs. a separate container.
