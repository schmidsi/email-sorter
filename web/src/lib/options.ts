import type { Folder } from '../../../src/domain.ts';

export const FOLDERS: readonly Folder[] = [
  'inbox',
  'newsletter',
  'papertrail',
  'notifications',
  'ignore',
  'spam',
];

export const EVENTS = [
  'decision',
  'moved',
  'move-failed',
  'user-move',
  'create-folder',
  'chain-break',
  'rule-created',
  'rule-updated',
  'rule-deleted',
] as const;
