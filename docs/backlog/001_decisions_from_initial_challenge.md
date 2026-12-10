# Decisions from challenging the initial prompt

Source: discussion of [000_initial_prompt.md](000_initial_prompt.md),
2026-12-03.

## Folders

| Folder        | Meaning                                                              | Learn from moves into it? |
| ------------- | -------------------------------------------------------------------- | ------------------------- |
| Inbox         | Real people, actions required. **Default for unknown/unclear mail.** | yes                       |
| Newsletter    | Newsletters, Substack, marketing                                     | yes                       |
| Papertrail    | Receipts, invoices, confirmations; kept for reference                | yes                       |
| Notifications | Automated mail I might want to look at                               | yes                       |
| Ignore        | Legit senders I don't care about. Not reported as spam.              | yes                       |
| Spam          | Phishing / impersonation. Reported to the provider.                  | yes                       |
| Archive       | "Done". Uses the provider's `\Archive` special-use folder.           | **no** (confirms Inbox)   |

- **No Triage folder.** Inbox is the fallback when classification is unclear. A
  newsletter in the inbox costs seconds; a missed human costs a reply.
- Open: retention for Ignore (auto-delete after N days?).

## Rules

- **Moves create hard rules automatically** (Hey-Screener style, but
  pre-categorized). No confirmation step. The goal: the system just works; the
  only interaction is moving mail.
- Rule key defaults to sender address, but rules can be narrower (sender +
  `List-Id`, subject pattern, other headers) for mixed senders like Amazon,
  PayPal, banks, GitHub.
- **Exceptions where a move must not create a sender rule:**
  - The message failed DKIM/DMARC alignment (otherwise a spoofed mail would
    poison the rule for the real sender).
  - Moves into Archive.
  - (To discuss) bulk cleanup moves of old mail; mixed senders where a narrower
    key is needed.
- Unknown senders: LLM classification (soft). Repeated consistent outcomes can
  become hard rules.
- MVP: rules live in a human-editable text file, versioned in git.
- Future: **shared community rule sets** for big senders (Amazon, PayPal, ...).
- Future: export hard rules as Sieve for server-side execution (Fastmail).

## Authentication (anti-spoofing)

- Parse `Authentication-Results` (DKIM, SPF, DMARC) on every message.
- Hard rules only match when the sender domain is authenticated.
- Curated list of high-value impersonation targets (apple.com, paypal.com,
  banks, ...): claims to be them + fails authentication → Spam.
- Unknown domains with broken auth: no hard-rule match, fall through to LLM
  classification.

## Security

- The service is architecturally unable to send mail: no SMTP code, scoped
  tokens where possible (Fastmail JMAP without submission scope), egress
  allow-list (mail hosts + LLM API).
- Gmail: `gmail.modify` (required to move mail) also allows sending — confirmed
  in research. Prefer Gmail via IMAP; guarantee then rests on our code + egress
  allow-list.
- LLM has no tools. It returns one label from a fixed enum (structured output).
  Worst case of prompt injection: wrong folder.
- Mail actions restricted in code to MOVE between the configured folders. No
  delete, no APPEND, no flag changes (except possibly Spam reporting).
- Audit log: append-only file (`chattr +a`), one entry per action with
  Message-ID, sender, timestamp, subject, content hash, action, rule/LLM reason.

## Connectors

- MVP: IMAP (+IDLE). Covers Fastmail and Gmail.
- Next: JMAP (Fastmail) for cleaner change tracking. Microsoft 365 later.
- Learning from moves requires tracking Message-ID → last seen folder (IMAP has
  no move events).

## LLM

- Start with a hosted provider (Claude), behind a small
  `classify(email) -> label` interface so providers can be swapped.
- Subscription login (Claude Pro/Max OAuth) is **not** an option for a
  distributable tool: the Agent SDK docs state third-party products must not
  offer claude.ai login; use API keys.

## Follow-up decisions (after market research)

- License: **MIT**.
- Build new (no Inbox Zero fork). The system is built around **IMAP**. Gmail is
  connected via IMAP with an app password, not the Gmail API.
- Unsubscribe folder: decided (one-click RFC 8058 only, always Ignore rule) →
  [002_unsubscribe_folder.md](002_unsubscribe_folder.md).

## Process

- Market research first → `MARKET_RESEARCH.md`. Closed source is not an option.
  Evaluate Inbox Zero as a fork / upstream-IMAP candidate.
