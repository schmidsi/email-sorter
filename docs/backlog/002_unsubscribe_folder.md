# Unsubscribe folder (decided: safe version)

## Idea (from Simon)

A folder "Unsubscribe". Mail moved there: the system finds the unsubscribe link,
follows it, falls back to replying "unsubscribe" if that fails, and creates an
Ignore rule for the sender.

## Conflicts with the security model

- **Replying = sending mail.** This breaks the core guarantee that the service
  cannot send.
- **Following links from the mail body = fetching attacker-chosen URLs.** A
  malicious mail moved there (or misclassified there) can make the server
  request arbitrary URLs: SSRF into the Hetzner/Coolify network, "confirm you
  are alive" tracking links, or actions like "confirm subscription" or "approve
  login".
- Unsubscribing from spam confirms the address is live → more spam.

## Decision: safe version (agreed 2026-12-03)

No reply fallback, no following body links. Mail without RFC 8058 support is
suspicious anyway.

1. Moving to Unsubscribe **always** creates an Ignore rule for the sender (the
   part that matters most and is risk-free).
2. Unsubscribe only via **RFC 8058 one-click**: the `List-Unsubscribe` header
   has an `https:` URL and `List-Unsubscribe-Post: List-Unsubscribe=One-Click`
   is present. Then:
   - DKIM must pass for the sender domain _and_ sign both headers.
   - Do a single POST, no redirects, public IPs only, short timeout.
3. Never parse links from the body. No LLM involvement.
4. `mailto:` unsubscribe or no header: don't act. Log it as "manual unsubscribe
   needed" (later: show it in a digest/UI).
5. Never unsubscribe from mail that failed authentication or is classified as
   Spam.
6. After processing, move the mail to Ignore. The Unsubscribe folder stays an
   "action queue".

Since Gmail's bulk-sender rules, large senders almost always support one-click,
so this should cover most newsletters.
