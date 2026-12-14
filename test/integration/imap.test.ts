import { ImapFlow } from 'imapflow';
import { GenericContainer, type StartedTestContainer } from 'testcontainers';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { AccountConfig } from '../../src/config.ts';
import type { Folder } from '../../src/domain.ts';
import { ImapMailbox } from '../../src/imap.ts';

// GreenMail: an in-memory IMAP server. IMAPS on 3993 with a self-signed
// certificate.
const IMAGE = 'greenmail/standalone:2.1.17';
const USER = 'me@example.com';
const PASSWORD = 'secret';
const TEST_TLS = { rejectUnauthorized: false };

let container: StartedTestContainer;
let account: AccountConfig;
/** Test-only client with full IMAP access, to set up and inspect the server. */
let admin: ImapFlow;

function rawMessage(n: number, subject = `Message ${n}`): string {
  return [
    'From: Sender <sender@example.org>',
    `To: ${USER}`,
    `Subject: ${subject}`,
    `Message-ID: <m${n}@example.org>`,
    'Date: Tue, 08 Dec 2026 10:00:00 +0000',
    '',
    `Body ${n}`,
    '',
  ].join('\r\n');
}

async function uidsIn(path: string): Promise<number[]> {
  const lock = await admin.getMailboxLock(path);
  try {
    const uids: number[] = [];
    for await (const msg of admin.fetch('1:*', { uid: true }))
      uids.push(msg.uid);
    return uids;
  } catch {
    return []; // empty mailbox
  } finally {
    lock.release();
  }
}

beforeAll(async () => {
  container = await new GenericContainer(IMAGE)
    .withEnvironment({
      GREENMAIL_OPTS: `-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0 -Dgreenmail.users=me:${PASSWORD}@example.com -Dgreenmail.users.login=email`,
    })
    .withExposedPorts(3993)
    .start();

  const host = container.getHost();
  const port = container.getMappedPort(3993);
  account = {
    name: 'test',
    host,
    port,
    username: USER,
    password: PASSWORD,
    authservId: 'localhost',
    folders: {
      inbox: 'INBOX',
      newsletter: 'Newsletter',
      papertrail: 'Papertrail',
      notifications: 'Notifications',
      ignore: 'Ignore',
      spam: 'Spam',
      archive: 'Archive',
    },
  };

  admin = new ImapFlow({
    host,
    port,
    secure: true,
    tls: TEST_TLS,
    auth: { user: USER, pass: PASSWORD },
    logger: false,
  });
  await admin.connect();
  for (const path of [
    'Newsletter',
    'Papertrail',
    'Notifications',
    'Ignore',
    'Spam',
    'Archive',
  ]) {
    await admin.mailboxCreate(path);
  }
}, 180_000);

afterAll(async () => {
  await admin?.logout();
  await container?.stop();
});

describe('ImapMailbox', () => {
  test('exposes only read and move capabilities', () => {
    // A capability test: adding delete/append/flag/send methods must be a
    // deliberate change here.
    const methods = Object.getOwnPropertyNames(ImapMailbox.prototype).filter(
      (name) => name !== 'constructor',
    );
    expect(methods.toSorted()).toEqual([
      'checkFolders',
      'close',
      'createFolders',
      'fetchSent',
      'fetchSince',
      'move',
      'movesInBatches',
      'uidNext',
      'watchInbox',
    ]);
  });

  test('verifies TLS certificates by default (GreenMail uses a self-signed one)', async () => {
    await expect(ImapMailbox.connect(account)).rejects.toThrow(/self-signed/);
  });

  describe('with a connection', () => {
    let mailbox: ImapMailbox;

    beforeAll(async () => {
      mailbox = await ImapMailbox.connect(account, { tls: TEST_TLS });
    }, 30_000);

    afterAll(async () => {
      await mailbox?.close();
    });

    test('checkFolders passes when every configured folder exists', async () => {
      await expect(mailbox.checkFolders()).resolves.toBeUndefined();
    });

    test('checkFolders names the missing folders', async () => {
      const missing = await ImapMailbox.connect(
        {
          ...account,
          folders: { ...account.folders, spam: 'Junk', ignore: 'Ignored' },
        },
        { tls: TEST_TLS },
      );
      try {
        await expect(missing.checkFolders()).rejects.toThrow(
          /Ignored.*Junk|Junk.*Ignored/,
        );
      } finally {
        await missing.close();
      }
    });

    test('createFolders creates only the missing configured folders, once', async () => {
      const config = {
        ...account,
        folders: {
          ...account.folders,
          papertrail: 'Receipts',
          unsubscribe: 'Sort/Unsubscribe',
        },
      };
      const fresh = await ImapMailbox.connect(config, { tls: TEST_TLS });
      try {
        expect(await fresh.createFolders()).toEqual([
          'Receipts',
          'Sort/Unsubscribe',
        ]);
        await expect(fresh.checkFolders()).resolves.toBeUndefined();
        expect(await fresh.createFolders()).toEqual([]);
      } finally {
        await fresh.close();
      }
      const paths = (await admin.list()).map((box) => box.path);
      expect(paths).toEqual(
        expect.arrayContaining(['Receipts', 'Sort/Unsubscribe', 'Papertrail']),
      );
    });

    test('fetchSince returns raw messages after a UID, oldest first', async () => {
      await admin.append('INBOX', rawMessage(1));
      await admin.append('INBOX', rawMessage(2));
      const all = await mailbox.fetchSince('inbox', 0);
      expect(all.map((m) => m.source.toString())).toEqual([
        rawMessage(1),
        rawMessage(2),
      ]);

      const newer = await mailbox.fetchSince('inbox', all[0]!.uid);
      expect(newer.map((m) => m.uid)).toEqual([all[1]!.uid]);
      expect(await mailbox.fetchSince('inbox', all[1]!.uid)).toEqual([]);
    });

    test('fetchSince with a limit returns only the oldest messages after the UID', async () => {
      const all = await mailbox.fetchSince('inbox', 0);
      expect(all.length).toBeGreaterThanOrEqual(2);
      expect(
        (await mailbox.fetchSince('inbox', 0, 1)).map((m) => m.uid),
      ).toEqual([all[0]!.uid]);
      expect(
        (await mailbox.fetchSince('inbox', all[0]!.uid, 1)).map((m) => m.uid),
      ).toEqual([all[1]!.uid]);
      expect(
        (await mailbox.fetchSince('inbox', 0, 1000)).map((m) => m.uid),
      ).toEqual(all.map((m) => m.uid));
    });

    test('uidNext is one above the newest UID', async () => {
      const newest = (await mailbox.fetchSince('inbox', 0)).at(-1)!;
      expect(await mailbox.uidNext('inbox')).toBe(newest.uid + 1);
    });

    test('fetching does not mark mail as read', async () => {
      await admin.append('INBOX', rawMessage(3));
      const [message] = (await mailbox.fetchSince('inbox', 0)).slice(-1);
      const lock = await admin.getMailboxLock('INBOX');
      try {
        const fetched = await admin.fetchOne(
          String(message!.uid),
          { flags: true },
          { uid: true },
        );
        expect(fetched && fetched.flags?.has('\\Seen')).toBe(false);
      } finally {
        lock.release();
      }
    });

    test('move moves messages between configured folders in one go', async () => {
      await admin.append('INBOX', rawMessage(4));
      await admin.append('INBOX', rawMessage(41));
      const uids = (await mailbox.fetchSince('inbox', 0))
        .slice(-2)
        .map((m) => m.uid);

      expect(await mailbox.move(uids, 'inbox', 'newsletter')).toEqual(uids);
      expect(await uidsIn('INBOX')).not.toContain(uids[0]);
      expect(await uidsIn('INBOX')).not.toContain(uids[1]);
      expect(await uidsIn('Newsletter')).toHaveLength(2);
    });

    test('move refuses targets that are not sorting folders', async () => {
      await admin.append('INBOX', rawMessage(5));
      const [message] = (await mailbox.fetchSince('inbox', 0)).slice(-1);
      await expect(
        mailbox.move([message!.uid], 'inbox', 'archive' as Folder),
      ).rejects.toThrow(/not a target folder/);
      await expect(
        mailbox.move([message!.uid], 'inbox', 'Trash' as Folder),
      ).rejects.toThrow(/not a target folder/);
      expect(await uidsIn('INBOX')).toContain(message!.uid);
    });

    test('move leaves out messages that do not exist', async () => {
      await admin.append('INBOX', rawMessage(42));
      const [message] = (await mailbox.fetchSince('inbox', 0)).slice(-1);
      expect(
        await mailbox.move([message!.uid, 999_999], 'inbox', 'spam'),
      ).toEqual([message!.uid]);
    });

    test('fetchSent lists the recipients and date of each sent mail', async () => {
      await admin.mailboxCreate('Sent').catch(() => {});
      await admin.append(
        'Sent',
        [
          `From: ${USER}`,
          'To: Anna <Anna@Example.org>, bob@example.org',
          'Cc: carl@example.org',
          'Subject: Hi',
          'Date: Tue, 08 Dec 2026 10:00:00 +0000',
          '',
          'Body',
          '',
        ].join('\r\n'),
      );
      const mails = await mailbox.fetchSent(0, 10);

      expect(mails).toEqual([
        {
          uid: expect.any(Number),
          date: new Date('2026-12-08T10:00:00Z'),
          recipients: [
            'anna@example.org',
            'bob@example.org',
            'carl@example.org',
          ],
        },
      ]);
      expect(await mailbox.fetchSent(mails[0]!.uid, 10)).toEqual([]);
    });

    test('a server with UIDPLUS moves in batches', () => {
      expect(mailbox.movesInBatches).toBe(true);
    });

    test('without UIDPLUS, move goes one by one and leaves out missing messages', async () => {
      const slow = await ImapMailbox.connect(account, {
        tls: TEST_TLS,
        ignoreUidPlus: true,
      });
      try {
        expect(slow.movesInBatches).toBe(false);
        await admin.append('INBOX', rawMessage(43));
        await admin.append('INBOX', rawMessage(44));
        const uids = (await slow.fetchSince('inbox', 0))
          .slice(-2)
          .map((m) => m.uid);

        expect(
          await slow.move([uids[0]!, 999_999, uids[1]!], 'inbox', 'ignore'),
        ).toEqual(uids);
        expect(await uidsIn('Ignore')).toHaveLength(2);
      } finally {
        await slow.close();
      }
    });

    test('watchInbox calls back when new mail arrives', async () => {
      let signal = () => {};
      const arrived = new Promise<void>((resolve) => (signal = resolve));
      // Resolves once the watcher is listening.
      await mailbox.watchInbox(() => signal());
      await admin.append('INBOX', rawMessage(6));
      await expect(arrived).resolves.toBeUndefined();
    }, 15_000);
  });
});
