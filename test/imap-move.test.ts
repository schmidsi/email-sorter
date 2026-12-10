import { expect, test } from 'vitest';
import { requireMove } from '../src/imap.ts';

test('a server with the MOVE extension is accepted', () => {
  expect(() =>
    requireMove(
      new Map([
        ['IDLE', true],
        ['MOVE', true],
      ]),
      'test',
    ),
  ).not.toThrow();
});

test('a server without the MOVE extension is refused', () => {
  // Without MOVE, imapflow falls back to COPY + \Deleted + EXPUNGE, which this
  // service must never do.
  expect(() => requireMove(new Map([['IDLE', true]]), 'test')).toThrow(
    /test: .*MOVE/,
  );
});
