import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const IMPORT =
  /(?:\bimport|\bexport)\s[^'"]*?from\s*['"]([^'"]+)['"]|\bimport\s*\(?\s*['"]([^'"]+)['"]/g;

/** Every file and package reachable through imports from the entry file. */
function reachable(entry: string): {
  files: Set<string>;
  packages: Set<string>;
} {
  const files = new Set<string>();
  const packages = new Set<string>();
  const todo = [entry];
  for (let file = todo.pop(); file !== undefined; file = todo.pop()) {
    if (files.has(file)) continue;
    files.add(file);
    for (const match of readFileSync(file, 'utf8').matchAll(IMPORT)) {
      const specifier = (match[1] ?? match[2])!;
      if (specifier.startsWith('.'))
        todo.push(resolve(dirname(file), specifier));
      else packages.add(specifier.replace(/^node:/, 'node:'));
    }
  }
  return { files, packages };
}

test('the dashboard entry point cannot reach the mailbox or its secrets', () => {
  const entry = resolve(root, 'src/cli/dashboard.ts');
  expect(existsSync(entry)).toBe(true);
  const { files, packages } = reachable(entry);
  const relative = [...files].map((f) => f.slice(root.length + 1));
  expect(relative).toContain('src/dashboard.ts');
  expect(relative).not.toContain('src/imap.ts');
  expect(relative).not.toContain('src/config.ts');
  expect([...packages].filter((p) => p.startsWith('imapflow'))).toEqual([]);
});
