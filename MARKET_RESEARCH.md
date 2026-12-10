# Market Research

As of 2026-12-03. Constraints: open source only, self-hosted (container on
Coolify/Hetzner), must support Fastmail and Gmail, architecturally unable to
send mail. Star counts and dates are from the GitHub API on that day.
**[unverified]** marks claims not confirmed against a primary source.

## TL;DR

- **Nothing existing combines the three things we want:** learning from folder
  moves into _explicit, auditable rules_; sender rules gated on DKIM/DMARC; and
  a design that cannot send.
- **Inbox Zero is not a fork candidate.** No IMAP/JMAP support, the maintainer
  recently rejected every outside IMAP/Fastmail PR, sending is core to its
  design, and the license is AGPL with extra restrictions.
- **Recommendation: build a small dedicated service.** Borrow ideas from SaneBox
  (folders as UI, moves as training), HEY (Screener / Paper Trail buckets),
  krantz (LLM only labels, actions are deterministic), and seed community rules
  from rspamd's sender maps.

## 1. Inbox Zero — fork / upstream candidate?

https://github.com/elie222/inbox-zero

- **Activity**: 13.2k stars. Very active: 217 commits in the last 30 days, last
  push 2026-12-02.
- **Maintainers**: Effectively a single maintainer: about 85% of commits in the
  last 6 months are by the founder. Backed by Inbox Zero Inc.
- **License**: AGPL-3.0 **plus additional terms** (added 2025-05): monetizing it
  needs permission, and organizations with 5+ business users need an enterprise
  license. There is a separate commercial `ee/` folder and a CLA. GitHub shows
  `NOASSERTION`.
  [LICENSE](https://github.com/elie222/inbox-zero/blob/main/LICENSE)
- **Providers**: Gmail and Outlook only. IMAP request
  [#62](https://github.com/elie222/inbox-zero/issues/62) open since 2023,
  Fastmail [#61](https://github.com/elie222/inbox-zero/issues/61).
- **IMAP/JMAP PRs**: All closed unmerged: JMAP/Fastmail #1110, #3988, #1465;
  IMAP/SMTP #2194; Thunderbird #3015.
- **Maintainer position**: 2026-10-14: _"we're holding off on adding another
  mail provider … each one is a large ongoing maintenance commitment"_
  ([#2194](https://github.com/elie222/inbox-zero/pull/2194#issuecomment-6179610956)).
  2026-10-05: wants _"clearer evidence of demand from paying users"_
  ([#3988](https://github.com/elie222/inbox-zero/pull/3988#issuecomment-5996793028)).
- **Architecture**: Next.js + worker + Postgres + Redis + a Redis HTTP shim +
  cron = 6 containers. Gmail real-time needs Google Cloud Pub/Sub. The
  `EmailProvider` interface has about 100 methods. Gmail is referenced in 229
  non-test files.
- **Learning**: Yes: label add/remove webhooks save learned sender patterns.
- **Send capability**: Built in: `sendEmail`, `replyToEmail`, `forwardEmail` in
  the provider interface; REPLY/SEND_EMAIL/FORWARD actions; send tools in the AI
  chat. Gmail always requests `gmail.modify`, which allows sending
  ([scopes.ts](https://github.com/elie222/inbox-zero/blob/main/apps/web/utils/gmail/scopes.ts)).

**Verdict:**

- **Upstreaming IMAP:** very unlikely near-term.
- **Forking:** we would need to implement about 100 provider methods, replace
  Pub/Sub with IMAP IDLE or JMAP push, and rebase onto about 200 commits a month
  from one author.
- **Security:** making it unable to send would be a permanent, deep fork.

We need only a small slice of its functionality. The closed PRs #3988 (JMAP) and
#2194 (IMAP) are useful _design_ reading. Don't copy code from them: the license
terms are incompatible.

## 2. Other open-source / self-hostable tools

- **[Plauna](https://github.com/ozangulle/plauna)**: Docker service. Categories
  are mapped to IMAP folders; it learns from mails you move into them, using a
  statistical classifier (no LLM).
  - License: EUPL-1.2
  - Stars / last push: 87 / 2026-11
  - Protocols: IMAP (multi-account)
  - Learns from moves: **Yes** (needs about 50–60 examples per category)
  - Can send: No [unverified]
- **[krantz](https://github.com/wadoon/krantz)**: Rust daemon. The LLM only
  _labels_; actions are deterministic and declared in `categories.md`. Has a
  review queue, JSONL audit log, and `krantz why <id>`.
  - License: GPL-3.0
  - Stars / last push: 0 / 2026-11 (days old)
  - Protocols: IMAP
  - Learns from moves: No
  - Can send: No, but can run arbitrary commands
- **[imapfilter](https://github.com/lefcha/imapfilter)**: Lua-scripted IMAP
  filtering
  - License: MIT
  - Stars / last push: 941 / 2026-11
  - Protocols: IMAP
  - Learns from moves: No
  - Can send: No
- **[afew](https://github.com/afewmail/afew)**: notmuch tagging and moving
  - License: ISC
  - Stars / last push: 343 / 2026-07
  - Protocols: Local Maildir
  - Learns from moves: No
  - Can send: No
- **[mailcow-ai-filter](https://github.com/kekzl/mailcow-ai-filter)**: One-shot:
  clusters the existing inbox with an LLM and **generates Sieve rules**
  - License: MIT
  - Stars / last push: 6 / 2026-01
  - Protocols: IMAP + ManageSieve
  - Learns from moves: Partly
  - Can send: No
- **[ThunderAI](https://github.com/micz/ThunderAI)**: Thunderbird add-on: AI
  tagging, AI spam filter
  - License: GPL-3.0
  - Stars / last push: 376 / 2026-11
  - Protocols: Via Thunderbird
  - Learns from moves: No
  - Can send: Drafts
- **[Stalwart](https://stalw.art/docs/spamfilter/ai/)**: Mail server. An LLM
  classifies mail that rules and Bayes can't decide; supports Sieve.
  - License: AGPL-3.0 / commercial
  - Stars / last push: 16.7k / 2026-12
  - Protocols: IMAP, JMAP
  - Learns from moves: Spam only
  - Can send: It is an MTA
- **[rspamd GPT module](https://docs.rspamd.com/modules/gpt/)**: LLM spam
  scoring
  - License: Apache-2.0 [unverified]
  - Stars / last push: 2.6k / 2026-12
  - Protocols: MTA filter
  - Learns from moves: Bayes only
  - Can send: n/a
- **[Mail-0/Zero](https://github.com/Mail-0/Zero)**: Self-hostable AI email
  client
  - License: MIT
  - Stars / last push: 10.9k / 2026-11
  - Protocols: Gmail, Outlook
  - Learns from moves: No
  - Can send: Yes
- **[clearmail](https://github.com/andywalters47/clearmail)**: LLM sorts Gmail
  by rules written in plain English
  - License: none
  - Stars / last push: 92 / 2024-02 (stale)
  - Protocols: Gmail via IMAP
  - Learns from moves: No
  - Can send: No
- **[Mailpile](https://github.com/mailpile/Mailpile)**: Client with tagging
  - License: AGPL/Apache [unverified]
  - Stars / last push: 8.8k / 2023-11 (dormant)
  - Protocols: IMAP
  - Learns from moves: ?
  - Can send: Yes

Toy projects (0–2 stars):
[MailFilter](https://github.com/flowyee701/MailFilter),
[ollama-email-filter](https://github.com/csjohnst/ollama-email-filter),
[imap-classifier](https://github.com/axel-claw/imap-classifier),
[jmap-triage](https://github.com/chschlatter/jmap-triage) (Fastmail JMAP +
Claude Haiku), [mail-triage](https://github.com/cosmoslab58/mail-triage).

## 3. Closed-source products (feature reference only)

- **[SaneBox](https://www.sanebox.com/help/146-sanelater-what-to-do-with-my-sanelater)**:
  Works on any IMAP account with server-side folders. **Moving mail between
  folders trains the per-sender decision.** Has SaneBlackHole and a daily
  digest.
  - Copy?: **Yes**: the core UX model.
- **[HEY](https://paulobrien.com/hey-email-review/)**: Screener for first-time
  senders; Imbox / The Feed / Paper Trail buckets
  - Copy?: **Yes**: our taxonomy is close to it. We auto-screen instead of
    asking.
- **[Gmail categories](https://support.google.com/mail/answer/3094499)**:
  Dragging a mail to another tab offers "apply to future mail from this sender"
  - Copy?: Yes
- **[Spark](https://sparkmailapp.com/help/manage-your-inbox/customize-your-inbox)**:
  People / Notifications / Newsletters split; recategorizing applies to the
  sender; Gatekeeper
  - Copy?: Yes
- **[Superhuman](https://help.superhuman.com/hc/en-us/articles/46005636204941-Custom-Split-Inbox)**:
  AI auto-labels combined with rules
  - Copy?: Confirms the hybrid design
- **[Clean Email](https://www.usecarly.com/blog/clean-email-review/)**:
  Per-sender "keep newest / expire after N days"
  - Copy?: Yes: retention for Ignore and Notifications
- **[Fastmail](https://www.fastmail.help/hc/en-us/articles/1500000278122-Filters-Rules)**:
  Sieve; rule import/export (JSON); spam training from Spam-folder moves
  - Copy?: Possible export target
- **[Shortwave](https://www.shortwave.com/)**: Plain-English AI filters, Gmail
  only
  - Copy?: Low

## 4. Seed data for (community) rules

- **rspamd maps**
  ([conf/maps.d](https://github.com/rspamd/rspamd/tree/master/conf/maps.d)):
  - `dmarc_whitelist.inc` lists about 800 big DMARC-aligned senders. It is the
    natural seed for the list of high-value impersonation targets (claims to be
    this sender + fails DMARC → Spam).
  - `equivalent_domains.inc` groups domains that belong to the same company.
  - `maillist.inc` covers mailing-list detection.
- **Header signals** (cheap, deterministic):
  - `List-Id` (RFC 2919) and `List-Unsubscribe` + one-click unsubscribe (RFC
    2369 / RFC 8058) are strong bulk / newsletter signals. Gmail's bulk-sender
    rules make these near-universal for large senders.
  - `Auto-Submitted` (RFC 3834) and `Precedence: bulk` mark automated mail.
  - `Feedback-ID` identifies the ESP and the mail stream (e.g. transactional vs
    marketing).
  - `X-Mailer` fingerprints identify ESPs.
  - Some services document their own headers, e.g.
    [GitHub notification headers](https://docs.github.com/en/subscriptions-and-notifications/reference/email-notification-headers).
- **No community dataset** mapping senders to newsletter / receipt /
  notification exists. That is an open niche for the shared-rules idea.

## 5. Gaps this project fills

1. Learns from folder moves into **explicit, editable, versioned rules**.
   SaneBox and Plauna keep this state opaque.
2. **Authentication-gated rules.** No sorting tool checks DKIM/DMARC before
   applying a sender rule, so a spoofed `amazon.com` gets filed as a receipt.
3. **Send-incapable by architecture**, an LLM without tools, and an append-only
   audit log.
4. **IMAP + JMAP (+ Gmail)** in one service. Fastmail JMAP is essentially
   uncovered.
5. **Shareable community rule packs** for big senders.

## 6. Implications for our design

- Build new. Read Plauna (learning from IMAP moves), krantz (label-only LLM,
  audit), and the Inbox Zero PRs #3988 / #2194 for design ideas only.
- **Gmail cannot be made send-incapable via its API:** `gmail.modify` is
  required to move mail and allows sending. Options: Gmail over IMAP with an app
  password (IMAP can't send, but the same password works for SMTP, so the
  guarantee relies on our code plus an egress allow-list), or accept the API
  risk. Fastmail: JMAP token without the submission scope gives a true
  guarantee.
- Pipeline order: authentication check → hard rules (personal, then community) →
  header heuristics → LLM (label enum only) → default Inbox.
- Open question: our own license (AGPL-3.0 to keep forks open, or MIT/Apache for
  adoption).
