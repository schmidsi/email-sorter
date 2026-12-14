# Dashboard

A small web UI to inspect what the sorter does and to manage personal rules.

## Views

1. **Rules.** Personal rules (`rules/personal/learned.yaml` and `manual.yaml`),
   with their source (learned or manual), match, action and date. Create, edit
   and delete. Community rules (`rules/community/`) are shown read-only, so
   every rule id in the log resolves to something.
2. **Log.** The audit log, newest first: `decision`, `moved`, `move-failed`,
   `user-move`, `create-folder`, `chain-break`. Each decision shows what was
   analyzed (account, sender, subject, auth verdict) and what was decided
   (folder, reason). A rule reason links to the rule; a `user-move` links to the
   rule it taught. Filter by account, event, folder and rule. Chain breaks are
   shown on top, never hidden.

## Framework: Vite + React SPA, served by Hono

Same stack as `financial-planning`:

- **Hono** (`@hono/node-server`) for a tiny JSON API and to serve the built SPA.
  A few routes (`GET /api/log`, `GET/POST/PUT/DELETE /api/rules`), no framework
  magic, typed end to end with `hono/client`.
- **Vite + React + shadcn** (style `base-lyra`, neutral base color,
  `rounded-none`, no shadows, grayscale only) for the UI. TanStack Table for the
  log.
- One extra entry point, `src/cli/dashboard.ts`, started with
  `npm run dashboard`. In production it is a second process in the same
  container, or its own container (see security).

Why this and not a full-stack framework:

- **Next.js / React Router (framework mode) / TanStack Start:** SSR, server
  components, loaders and a bundler-owned server. None of it pays off for a
  single-user dashboard behind a login, and it hides which code runs where. That
  matters here, because the dashboard must never get mailbox access.
- **Astro / htmx with server templates:** fine for read-only pages, but the rule
  editor and log filters want client state, and shadcn is React.
- **Hono + Vite:** two small, explicit pieces. The API is plain functions over
  the files we already have (`audit.jsonl`, `rules/*.yaml`), easy to TDD with
  Vitest (Hono's `app.request()` needs no server). The SPA builds to static
  files. Same choices as `financial-planning`, so components and CSS can be
  copied over.

## Security

The dashboard is the first network listener. It must not widen what the service
can do.

- **No mailbox, no LLM.** `src/cli/dashboard.ts` never imports `imap.ts` or the
  classifier and gets no IMAP or Anthropic secrets. A test pins its import
  graph, like the IMAP capability test.
- **Writes only personal rules.** The only write paths are
  `rules/personal/*.yaml` (atomic temp file + rename, as `learn.ts` does) and
  the audit log. Community rules and `config.yaml` are read-only.
- **Every rule change is audited:** `rule-created`, `rule-updated`,
  `rule-deleted` with the before and after.
- **Binds to 127.0.0.1 by default.** Remote access only behind a reverse proxy
  with authentication (Coolify basic auth or similar). No built-in user
  management.
- **Strict validation.** Rules from the API go through `parseRules`, the same
  parser the sorter uses, so the dashboard can't write a rule the sorter would
  reject. Regexes are length-limited (ReDoS).

## Needed changes outside the dashboard

- `decision` entries lack what was analyzed. Add `subject` and the auth verdict
  (`dkim`, `spf`, `dmarc`, aligned domain). Old entries show what they have.
- Two processes appending to one hash-chained log can fork the chain. Append
  under a lock file and re-read the last hash under the lock.
- `manual.yaml` holds handwritten rules with comments. Writing it from the
  dashboard drops comments unless we use the `yaml` Document API, which keeps
  them.

## Open questions

1. Should the dashboard also edit or delete **learned** rules, or only manual
   ones? (Proposal: both. Deleting a learned rule can be undone by the next
   move, which is fine.)
2. Does editing a learned rule turn it into a manual rule (moved to
   `manual.yaml`)? (Proposal: yes, so learning never overwrites a hand edit.)
3. Should the log show the subject? It is personal data in the audit log, which
   so far only holds sender and message id. (Proposal: yes; the log lives on the
   same volume as the mail credentials anyway.)
4. Run the dashboard in its own container (mounts `rules/` and `audit/`, no
   secrets) or as a second process in the main one? (Proposal: second process
   for the MVP, own container in hardening, backlog 003.)
