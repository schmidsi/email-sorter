# Hardening (later: first make it work, then make it secure)

- Run the unsubscribe worker in its own container. It mounts only
  `unsubscribe.sqlite`, has no mail credentials and no access to `state.sqlite`,
  `rules/` or the audit log. Blast radius of a malicious URL or an HTTP-client
  zero-day = that container.
- Egress allow-list for the main container: IMAP hosts, `api.anthropic.com`, DNS
  only.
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
