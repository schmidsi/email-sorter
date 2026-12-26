# Hardening (later: first make it work, then make it secure)

- Run the unsubscribe worker in its own container. It mounts only
  `unsubscribe.sqlite`, has no mail credentials and no access to `state.sqlite`,
  `rules/` or the audit log. Blast radius of a malicious URL or an HTTP-client
  zero-day = that container.
- Egress allow-list for the main container: IMAP hosts and DNS only.
- Ship audit log entries to an external write-only sink (e.g. S3 Object Lock) in
  addition to the local `chattr +a` file.
- Image hardening: distroless, non-root, read-only root fs, drop all
  capabilities, seccomp.
- Dependency pinning + automated updates; SBOM.
- Leak protection: add deployment domains and server IPs (Coolify/Hetzner) to
  the personal denylist (`~/.config/git/leak-denylist`, never in the repo).
- Keep high-value mailbox credentials away from agents. IMAP access to a primary
  address can read password-reset mail for most other accounts, yet such a
  password currently sits in the agent-readable 1Password vault. Move it to a
  privileged vault and resolve it with the owner's own 1Password login (or only
  in the deployment), so agents never hold it. Needs: config only requires the
  passwords of the accounts being run.
- Run the dashboard (backlog 005) in its own container. It mounts only `rules/`
  and the audit log, holds no mail credentials, and is reachable only through
  the reverse proxy's login.
- Mail gateway (idea): a small container that alone holds the IMAP credentials
  and gives the sorter only what sorting needs: selected headers (From, Subject,
  List-Id, authentication results, ...) and `move` between configured folders.
  No bodies. A rogue agent or a compromised dependency in the sorter then never
  sees a password-reset link or a one-time code, because those live in the body.
  Stripping by content ("remove reset mail") is not the plan: recognizing such
  mail is itself a classification problem and fails open. Withholding all bodies
  needs no judgment. Limits: subjects stay visible (some carry a code, so the
  gateway may need to blank digits in subjects), and the sorter could still move
  a reset mail out of sight. Possible because there is no LLM step (backlog
  006), since rules need no body.

## Accepted for now: running next to development (2026-12-26)

The first deployment runs as systemd user units under the same account that
development agents use. That is the fast way, not the end state. Open findings:

- Agents on that host can read the live data (audit log with senders and
  subjects, rules, state) and change or stop the live copy. Fix: a separate Unix
  user or container for the live copy.
- The host's 1Password token reads the whole shared vault, so agents there can
  read the IMAP passwords of all accounts, including ones not deployed. Fix:
  move them to a dedicated vault with its own service account, readable only by
  the live copy, then rotate them (they count as exposed). Do this before the
  primary mailbox is sorted there.
- The dashboard has no login. It listens on localhost, but every local user and
  process on the host can reach it and edit rules. Fix: a login in front.
- The Agentation feedback server is just as open during development, and its
  notes contain real senders and subjects. It uses port 4748, because another
  project's server on the default port 4747 would otherwise receive them.
- With `--new`, a failed move is not retried. The unit fails, but nobody is
  told. Fix: retry, and alert on failed units.
