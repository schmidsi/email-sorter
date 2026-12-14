import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { messageKey, MoveTracker } from '../src/move-tracker.ts';
import { message } from './fixtures.ts';

const at = new Date('2026-12-10T08:00:00Z');
const later = new Date('2026-12-10T09:00:00Z');

describe('MoveTracker', () => {
  test('knows nothing about a message it has not seen', () => {
    expect(
      MoveTracker.open(':memory:').get('fastmail', '<m1@example.org>'),
    ).toBeUndefined();
  });

  test('remembers where a message was placed, by whom and when', () => {
    const tracker = MoveTracker.open(':memory:');
    tracker.record('fastmail', '<m1@example.org>', 'newsletter', 'system', at);
    expect(tracker.get('fastmail', '<m1@example.org>')).toEqual({
      folder: 'newsletter',
      placedBy: 'system',
      placedAt: at,
    });
  });

  test('a later placement replaces the earlier one', () => {
    const tracker = MoveTracker.open(':memory:');
    tracker.record('fastmail', '<m1@example.org>', 'newsletter', 'system', at);
    tracker.record('fastmail', '<m1@example.org>', 'inbox', 'user', later);
    expect(tracker.get('fastmail', '<m1@example.org>')).toEqual({
      folder: 'inbox',
      placedBy: 'user',
      placedAt: later,
    });
  });

  test('accounts are separate', () => {
    const tracker = MoveTracker.open(':memory:');
    tracker.record('fastmail', '<m1@example.org>', 'newsletter', 'system', at);
    expect(tracker.get('gmail', '<m1@example.org>')).toBeUndefined();
  });

  test('remembers the highest UID scanned per account and folder', () => {
    const tracker = MoveTracker.open(':memory:');
    expect(tracker.lastUid('fastmail', 'newsletter')).toBe(0);
    tracker.setLastUid('fastmail', 'newsletter', 42);
    expect(tracker.lastUid('fastmail', 'newsletter')).toBe(42);
    expect(tracker.lastUid('fastmail', 'spam')).toBe(0);
    expect(tracker.lastUid('gmail', 'newsletter')).toBe(0);
  });

  test('placements survive a restart', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'tracker-')), 'state.sqlite');
    const first = MoveTracker.open(path);
    first.record('fastmail', '<m1@example.org>', 'spam', 'system', at);
    first.close();
    expect(MoveTracker.open(path).get('fastmail', '<m1@example.org>')).toEqual({
      folder: 'spam',
      placedBy: 'system',
      placedAt: at,
    });
  });
});

describe('messageKey', () => {
  test('is the Message-ID when there is one', () => {
    expect(
      messageKey(
        message({ messageId: '<m1@example.org>' }),
        Buffer.from('raw'),
      ),
    ).toBe('<m1@example.org>');
  });

  test('falls back to a hash of the raw message, stable per message', () => {
    const key = messageKey(message({ messageId: '' }), Buffer.from('raw one'));
    expect(key).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(messageKey(message({ messageId: '' }), Buffer.from('raw one'))).toBe(
      key,
    );
    expect(
      messageKey(message({ messageId: '' }), Buffer.from('raw two')),
    ).not.toBe(key);
  });
});
