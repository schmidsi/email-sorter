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
  address can read password-reset mail for most other accounts. Done for the
  server deployment, see below.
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

## Done: the live copy has its own user (2026-12-28)

The live copy runs as its own Unix user, apart from the account development
agents use. Its IMAP passwords are in a dedicated 1Password vault, and only that
user holds a token for it. The passwords were not rotated: there is no sign that
they leaked, and they are limited to IMAP. A firewall rule on the host keeps
other local users away from the dashboard port. Still open:

- The dashboard has no login. Every device the private network lets through can
  edit rules.
- Whoever can push to `main` can change what the next update runs. Updates are
  manual, so read the new commits first.
- The Agentation feedback server is open to local users during development, and
  its notes may contain real senders and subjects. It uses port 4748, because
  another project's server on the default port 4747 would otherwise receive
  them.
- With `--new`, a failed move is not retried. The unit fails, but nobody is
  told. Fix: retry, and alert on failed units.
