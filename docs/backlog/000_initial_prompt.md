I want to create a service or agent, that I can connect multiple different IMAP,
JMAP, Gmail and other ways to connect to mailboxes. Now the service should
simply look at each email that comes in and move it to one of the following
folders:

- Newsletter (if it's a newsletter, substack, etc)
- Papertrail (if it's a receipt of something)
- Notifications (compared to papertrail, a notification I might want to look at.
  A papertrail I just want to have around for later reference)
- Triage (not clear where it should land)
- The actual inbox then only contains the important things that I have to look
  at and answer. Real people, security notification where I need to take action,
  etc.
- Done: Emails that I addressed from the inbox.
- Ignore: Similar to spam but do not report as spam.

Question: How are spam folders and archive handled in IMAP. Afaik, they are just
folders? Does that apply to archive too? So an archived email does not know by
default in which folder it was originally?

Now the system should learn from what I do: If I move an email from the inbox to
notifications, that type of email should automatically be classified as
notification.

The system should aim to create hard rules, like "if sender is foo@bar.com, move
to inbox" or "if sender-domain is @idiots.com move it to ignore".

I can't think of a scenario where I would move an email to ignore, papertrail,
etc and it should not simply be a sender check. Ah, yes, I receive a lot of
impersonation emails recently. Like "you need to click here in order to secure
your apple account". These are Spam though. But the system should try to learn
those patterns. So probably (challenge me here) always: Hard rule to move sender
always to that folder plus soft rule that looks at the content to understand if
a similar email from another sender should also be moved to that folder.

Before you start, make a research about existing solutions and present them in a
file called "MARKET_RESEARCH". My goal is to have this as an open source tool
(container?) that I can run on my Coolify/Hetzner setup. Also security is
important, so it should have hard rules that it can never write send an email
and probably also does not have access to anything else. So a promt-injection
email could worst case only categorize things wrongly. Ah, also keep an
append-only log of all actions, that should also be a protected append-only so a
prompt injection attack could be investigated further.
