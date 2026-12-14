import { expect, test } from 'vitest';
import { requireCapabilities } from '../src/imap.ts';

test('a server with the MOVE extension is accepted', () => {
  expect(() =>
    requireCapabilities(
      new Map([
        ['IDLE', true],
        ['MOVE', true],
        ['UIDPLUS', true],
      ]),
      'test',
    ),
  ).not.toThrow();
});

test('a server without the MOVE extension is refused', () => {
  // Without MOVE, imapflow falls back to COPY + \Deleted + EXPUNGE, which this
  // service must never do.
  expect(() =>
    requireCapabilities(new Map([['UIDPLUS', true]]), 'test'),
  ).toThrow(/test: .*MOVE/);
});

test('a server without UIDPLUS is refused', () => {
  // UIDPLUS reports which messages a MOVE moved. Without it, a moved message
  // could be tracked as still in the inbox and later taken for a user move.
  expect(() => requireCapabilities(new Map([['MOVE', true]]), 'test')).toThrow(
    /test: .*UIDPLUS/,
  );
});
