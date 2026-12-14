import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import {
  isMap,
  isSeq,
  parse,
  parseDocument,
  stringify,
  type Document,
  type YAMLMap,
  type YAMLSeq,
} from 'yaml';
import type { AuditLog } from './audit.ts';
import type { Folder } from './domain.ts';
import {
  parseRules,
  RuleParseError,
  type Rule,
  type RuleMatch,
} from './rules.ts';

export const MANUAL_FILE = 'manual.yaml';
export const LEARNED_FILE = 'learned.yaml';

/** A rule as the dashboard shows and audits it. */
export interface RuleData {
  readonly id: string;
  readonly match: RuleMatch;
  readonly requireAuth: boolean;
  readonly action: Folder;
  readonly language?: string;
  /** ISO timestamp. Only rules learned from a move have one. */
  readonly learned?: string;
}

export interface RuleView extends RuleData {
  /** Basename inside the personal or community directory. */
  readonly file: string;
  readonly scope: 'personal' | 'community';
  /** `<scope>/<file>`: what a decision's `reason.source` records. */
  readonly source: string;
  /** Personal rules can be changed, community rules cannot. */
  readonly editable: boolean;
}

/** What a client sends to create or replace a rule. */
export interface RuleInput {
  readonly id: string;
  readonly match: RuleMatch;
  /** Defaults to true. */
  readonly requireAuth?: boolean;
  readonly action: Folder;
  readonly language?: string;
}

export class RuleStoreError extends Error {
  override name = 'RuleStoreError';
  readonly kind: 'invalid' | 'not-found';
  constructor(kind: 'invalid' | 'not-found', message: string) {
    super(message);
    this.kind = kind;
  }
}

export interface RuleStoreDeps {
  readonly personalDir: string;
  readonly communityDir: string;
  readonly audit: AuditLog;
  readonly now?: () => Date;
}

const NEW_FILE_HEADER = '# Rules written by hand or in the dashboard.\n';

/** All rules of every `*.yaml` file in a directory, in file order. */
export function loadRules(dir: string, scope: string): Rule[] {
  return yamlFiles(dir).flatMap((file) =>
    parseRules(readFileSync(join(dir, file), 'utf8'), `${scope}/${file}`),
  );
}

/**
 * Reads all rules and edits the personal ones. A change is validated with
 * `parseRules` before it is written (temp file + rename), keeps the comments
 * of the file, and is appended to the audit log.
 */
export class RuleStore {
  private readonly deps: RuleStoreDeps;

  constructor(deps: RuleStoreDeps) {
    this.deps = deps;
  }

  list(): RuleView[] {
    const { personalDir, communityDir } = this.deps;
    return [
      ...readDir(personalDir, 'personal'),
      ...readDir(communityDir, 'community'),
    ];
  }

  create(input: RuleInput): RuleView {
    const target = this.open(MANUAL_FILE, true);
    target.seq.add(target.doc.createNode(toEntry(input)));
    const rendered = render([target]);
    const after = viewOf(rendered, MANUAL_FILE, input.id);
    this.audit('rule-created', MANUAL_FILE, after.id, { after: data(after) });
    commit(rendered);
    return after;
  }

  /** Editing a learned rule moves it to manual.yaml. */
  update(file: string, id: string, input: RuleInput): RuleView {
    const before = this.find(file, id);
    const source = this.open(file);
    const index = indexOf(source.seq, id);
    const entry = toEntry(input);
    const moved = file === LEARNED_FILE;
    const written = moved ? MANUAL_FILE : file;
    let files = [source];
    if (moved) {
      const target = this.open(MANUAL_FILE, true);
      target.seq.add(target.doc.createNode(entry));
      removeAt(source, index);
      files = [target, source];
    } else {
      const item = source.seq.items[index] as YAMLMap;
      for (const key of ['id', 'match', 'action', 'language'])
        if (key in entry) item.set(key, source.doc.createNode(entry[key]));
        else item.delete(key);
    }
    const rendered = render(files);
    const after = viewOf(rendered, written, input.id);
    this.audit('rule-updated', written, id, {
      ...(moved && { from_file: file }),
      before: data(before),
      after: data(after),
    });
    commit(rendered);
    return after;
  }

  delete(file: string, id: string): void {
    const before = this.find(file, id);
    const source = this.open(file);
    removeAt(source, indexOf(source.seq, id));
    const rendered = render([source]);
    this.audit('rule-deleted', file, id, { before: data(before) });
    commit(rendered);
  }

  /** A personal rule, or a not-found error. */
  private find(file: string, id: string): RuleView {
    const path = this.personalPath(file);
    const rule = existsSync(path)
      ? readFile(this.deps.personalDir, 'personal', file).find(
          (r) => r.id === id,
        )
      : undefined;
    if (rule === undefined)
      throw new RuleStoreError('not-found', `no rule "${id}" in ${file}`);
    return rule;
  }

  private open(file: string, create = false): OpenFile {
    const path = this.personalPath(file);
    const text = existsSync(path)
      ? readFileSync(path, 'utf8')
      : create
        ? NEW_FILE_HEADER
        : undefined;
    if (text === undefined)
      throw new RuleStoreError('not-found', `no file ${file}`);
    const doc = parseDocument(text);
    doc.contents ??= doc.createNode([]) as YAMLSeq.Parsed;
    if (doc.errors.length > 0 || !isSeq(doc.contents))
      throw new RuleStoreError('invalid', `${file} is not a list of rules`);
    return { file, path, doc, seq: doc.contents };
  }

  private personalPath(file: string): string {
    if (!/^[^/\\\0]+\.yaml$/.test(file) || file.startsWith('.'))
      throw new RuleStoreError('invalid', `not a rules file name: ${file}`);
    return join(this.deps.personalDir, file);
  }

  private audit(
    event: string,
    file: string,
    id: string,
    fields: Record<string, unknown>,
  ): void {
    const { audit, now = () => new Date() } = this.deps;
    audit.append({ event, at: now().toISOString(), file, id, ...fields });
  }
}

interface Rendered {
  readonly file: string;
  readonly path: string;
  readonly text: string;
}

/** Validates the new content of every file; writes nothing. */
function render(files: readonly OpenFile[]): Rendered[] {
  return files.map(({ file, path, doc }) => {
    const text = String(doc);
    try {
      parseRules(text, `personal/${file}`);
    } catch (error) {
      if (error instanceof RuleParseError)
        throw new RuleStoreError('invalid', error.message);
      throw error;
    }
    return { file, path, text };
  });
}

/** Writes each file atomically (temp file + rename), in order. */
function commit(files: readonly Rendered[]): void {
  for (const { path, text } of files) {
    mkdirSync(dirname(path), { recursive: true });
    const temp = `${path}.tmp`;
    writeFileSync(temp, text);
    renameSync(temp, path);
  }
}

function viewOf(rendered: readonly Rendered[], file: string, id: string) {
  const { text } = rendered.find((r) => r.file === file)!;
  return viewsOf(text, 'personal', file).find((r) => r.id === id)!;
}

interface OpenFile {
  readonly file: string;
  readonly path: string;
  readonly doc: Document;
  readonly seq: YAMLSeq;
}

/**
 * Validates a rule that is not stored (a draft) with the sorter's parser. An id
 * is not required.
 */
export function parseDraft(input: RuleInput): Rule {
  const entry = toEntry(input);
  try {
    return parseRules(
      stringify([{ ...entry, id: entry.id ?? 'draft' }]),
      'draft',
    )[0]!;
  } catch (error) {
    if (error instanceof RuleParseError)
      throw new RuleStoreError('invalid', error.message);
    throw error;
  }
}

/** The YAML shape of a rule. The parser validates it, not this. */
function toEntry(input: RuleInput): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input))
    throw new RuleStoreError('invalid', 'a rule must be an object');
  const { id, match, requireAuth, action, language } = input;
  return {
    id,
    match: {
      ...match,
      ...(requireAuth !== undefined && { require_auth: requireAuth }),
    },
    action,
    ...(language !== undefined && { language }),
  };
}

function indexOf(seq: YAMLSeq, id: string): number {
  return seq.items.findIndex((item) => isMap(item) && item.get('id') === id);
}

/**
 * Removes a rule. A comment above the first rule is usually the file's header,
 * so it moves to the next rule (or the document) instead of going with it.
 */
function removeAt({ doc, seq }: OpenFile, index: number): void {
  const comment = (seq.items[index] as YAMLMap).commentBefore;
  seq.delete(index);
  if (index !== 0 || !comment) return;
  const next = seq.items[0];
  if (isMap(next))
    next.commentBefore = [comment, next.commentBefore]
      .filter(Boolean)
      .join('\n');
  else doc.commentBefore = comment;
}

function data(view: RuleView): RuleData {
  const { id, match, requireAuth, action, language, learned } = view;
  return {
    id,
    match,
    requireAuth,
    action,
    ...(language !== undefined && { language }),
    ...(learned !== undefined && { learned }),
  };
}

function yamlFiles(dir: string): string[] {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((file) => file.endsWith('.yaml'))
        .toSorted()
    : [];
}

function readDir(dir: string, scope: 'personal' | 'community'): RuleView[] {
  return yamlFiles(dir).flatMap((file) => readFile(dir, scope, file));
}

function readFile(
  dir: string,
  scope: 'personal' | 'community',
  file: string,
): RuleView[] {
  return viewsOf(readFileSync(join(dir, file), 'utf8'), scope, file);
}

function viewsOf(
  text: string,
  scope: 'personal' | 'community',
  file: string,
): RuleView[] {
  const source = `${scope}/${file}`;
  const raw = parse(text) as { learned?: unknown }[] | null;
  return parseRules(text, source).map((rule, index) => {
    const { source: _, ...rest } = rule;
    const learned = raw?.[index]?.learned;
    return {
      file,
      scope,
      source,
      editable: scope === 'personal',
      ...rest,
      ...(typeof learned === 'string' && { learned }),
    };
  });
}
