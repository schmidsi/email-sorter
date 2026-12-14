# Dashboard

A small web UI to inspect what the sorter does and to manage personal rules.

## Views

1. **Rules.** Personal rules (`rules/personal/learned.yaml` and `manual.yaml`),
   with their source (learned or manual), match, action and date. Create, edit
   and delete. Community rules (`rules/community/`) are shown read-only, so
   every rule id in the log resolves to something. Ids are only unique per file,
   so a rule is addressed by file plus id, which is what a decision's `reason`
   already records (`source` and `ruleId`). Only learned rules have a date
   (`learned`).
2. **Log.** The audit log, newest first: `decision`, `moved`, `move-failed`,
   `user-move`, `create-folder`, `chain-break`. Each decision shows what was
   analyzed (account, sender, subject, auth verdict) and what was decided
   (folder, reason). A rule reason links to the rule; a `user-move` links to the
   rule it taught. Today's reasons are `rule`, `forged-brand`,
   `display-name-address`, `display-name-brand` and `default`. The LLM step is
   not built yet; when it is, its input and answer belong here too. Filter by
   account, event, folder and rule. Chain breaks are shown on top, never hidden.

## Framework: Vite + React SPA, served by Hono

Same stack as `financial-planning`:

- **Hono** (`@hono/node-server`) for a tiny JSON API and to serve the built SPA.
  A few routes (`GET /api/log`, `GET/POST/PUT/DELETE /api/rules`), no framework
  magic, typed end to end with `hono/client`.
- **Vite + React + shadcn** (style `base-lyra`, neutral base color,
  `rounded-none`, no shadows, grayscale only) for the UI. TanStack Table for the
  log.
- One extra entry point, `src/cli/dashboard.ts`, started with
  `npm run dashboard`. The sorter is a hand-run CLI today, with no container
  yet, so the dashboard starts as a local command too.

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

## Design

- From ses.eth.limo: Figtree, near-black text on a light gray page (`#E5E5E5`),
  black links, radius 0, no shadows, no accent color.
- From `financial-planning`: shadcn `base-lyra` on Base UI, neutral base color,
  `rounded-none` components, JetBrains Mono for ids, hashes and addresses.
- Tables and text, no cards. `--radius: 0`. The only color is the destructive
  red for delete and for chain breaks.

## Security

The dashboard is the first network listener. It must not widen what the service
can do.

- **No mailbox.** `src/cli/dashboard.ts` never imports `imap.ts` and does not
  read `config.yaml`, so it gets no IMAP secrets. A test pins its import graph
  (the same will hold for the classifier once that exists).
- **Writes only personal rules.** The only write paths are
  `rules/personal/*.yaml` (atomic temp file + rename, as `learn.ts` does) and
  the audit log. Community rules are read-only.
- **Every rule change is audited:** `rule-created`, `rule-updated`,
  `rule-deleted` with the before and after.
- **Binds to 127.0.0.1 by default,** with a `--host` flag. In a container it has
  to listen on the container interface so a reverse proxy can reach it; then the
  proxy must require a login (Coolify basic auth or similar) and the port must
  not be published. No built-in user management.
- **Strict validation.** Rules from the API go through `parseRules`, the same
  parser the sorter uses, so the dashboard can't write a rule the sorter would
  reject. Regexes are not sandboxed: a slow pattern can stall the sorter, the
  same as one typed into `manual.yaml` by hand. Accepted, since only the owner
  can reach the dashboard.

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
4. Once the service is containerized: run the dashboard in its own container
   (mounts `rules/` and the audit log, no secrets) or as a second process in the
   main one? (Proposal: own container. It costs one compose entry and keeps the
   listener away from the mail credentials. Not needed for the first version.)
