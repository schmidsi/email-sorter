import { parse } from 'yaml';
import { FOLDERS, type Folder } from './domain.ts';
import { isLanguageCode } from './rules.ts';
import { findDuplicate } from './util.ts';

/**
 * Folders the service reads but never moves into: Archive (learning) and
 * Unsubscribe (action queue).
 */
const OPTIONAL_FOLDERS = ['archive', 'unsubscribe'] as const;
type OptionalFolder = (typeof OPTIONAL_FOLDERS)[number];

export type FolderMap = Readonly<Record<Folder, string>> &
  Readonly<Partial<Record<OptionalFolder, string>>>;

export interface AccountConfig {
  readonly name: string;
  readonly host: string;
  readonly port: number;
  readonly username: string;
  readonly password: string;
  /**
   * Authentication-Results from this server (or its subdomains) are trusted.
   */
  readonly authservId: string;
  readonly folders: FolderMap;
}

export interface Config {
  readonly dryRun: boolean;
  readonly pollIntervalSeconds: number;
  readonly protectedBrands: readonly string[];
  /**
   * ISO 639-1 codes; selects language-specific rules such as receipt subjects.
   */
  readonly languages: readonly string[];
  readonly accounts: readonly AccountConfig[];
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/**
 * authserv-id used in Authentication-Results by well-known providers, by IMAP
 * host.
 */
const KNOWN_AUTHSERV_IDS: Readonly<Record<string, string>> = {
  'imap.fastmail.com': 'messagingengine.com',
  'imap.gmail.com': 'mx.google.com',
};

type Env = Readonly<Record<string, string | undefined>>;

/**
 * Parse config.yaml. Secrets come only from env; the config names the variable.
 */
export function parseConfig(text: string, env: Env): Config {
  const raw = record(parse(text) ?? {}, 'config');
  onlyKeys(
    raw,
    [
      'dry_run',
      'poll_interval_seconds',
      'protected_brands',
      'languages',
      'accounts',
    ],
    'config',
  );

  const dryRun = raw.dry_run ?? true;
  if (typeof dryRun !== 'boolean')
    throw new ConfigError('dry_run must be true or false');

  const pollIntervalSeconds = raw.poll_interval_seconds ?? 300;
  if (!isPositiveInteger(pollIntervalSeconds))
    throw new ConfigError('poll_interval_seconds must be a positive integer');

  const brands = raw.protected_brands ?? [];
  if (
    !Array.isArray(brands) ||
    !brands.every((b) => typeof b === 'string' && b !== '')
  ) {
    throw new ConfigError('protected_brands must be a list of domains');
  }

  const languages = raw.languages ?? ['en'];
  if (
    !Array.isArray(languages) ||
    languages.length === 0 ||
    !languages.every(isLanguageCode)
  ) {
    throw new ConfigError(
      'languages must be a non-empty list of two-letter codes like [en, de]',
    );
  }

  if (!Array.isArray(raw.accounts) || raw.accounts.length === 0) {
    throw new ConfigError('accounts must list at least one account');
  }
  const accounts = raw.accounts.map((account, i) =>
    parseAccount(account, `accounts[${i}]`, env),
  );
  const duplicate = findDuplicate(accounts.map((a) => a.name));
  if (duplicate !== undefined)
    throw new ConfigError(`duplicate account name "${duplicate}"`);

  return {
    dryRun,
    pollIntervalSeconds,
    protectedBrands: brands.map((b: string) => b.toLowerCase()),
    languages: languages.map((l: string) => l.toLowerCase()),
    accounts,
  };
}

function parseAccount(value: unknown, where: string, env: Env): AccountConfig {
  const raw = record(value, where);
  onlyKeys(
    raw,
    [
      'name',
      'host',
      'port',
      'username',
      'password_env',
      'authserv_id',
      'folders',
    ],
    where,
  );

  const name = string(raw.name, `${where}.name`);
  const host = string(raw.host, `${where}.host`);
  const username = string(raw.username, `${where}.username`);
  const port = raw.port ?? 993;
  if (!isPositiveInteger(port) || port > 65535)
    throw new ConfigError(`${where}.port must be a valid port`);

  const passwordEnv = string(raw.password_env, `${where}.password_env`);
  const password = env[passwordEnv];
  if (password === undefined || password === '') {
    throw new ConfigError(
      `${where}: environment variable ${passwordEnv} is not set`,
    );
  }

  const authservId =
    raw.authserv_id === undefined
      ? KNOWN_AUTHSERV_IDS[host.toLowerCase()]
      : string(raw.authserv_id, `${where}.authserv_id`);
  if (authservId === undefined) {
    throw new ConfigError(
      `${where}.authserv_id is required for ${host} (the server name in its Authentication-Results headers)`,
    );
  }

  return {
    name,
    host,
    port,
    username,
    password,
    authservId: authservId.toLowerCase(),
    folders: parseFolders(raw.folders, `${where}.folders`),
  };
}

function parseFolders(value: unknown, where: string): FolderMap {
  const raw = record(value, where);
  onlyKeys(raw, [...FOLDERS, ...OPTIONAL_FOLDERS], where);

  const folders: Record<string, string> = {};
  for (const key of [...FOLDERS, ...OPTIONAL_FOLDERS]) {
    if (
      raw[key] === undefined &&
      (OPTIONAL_FOLDERS as readonly string[]).includes(key)
    )
      continue;
    folders[key] = string(raw[key], `${where}.${key}`);
  }

  const duplicate = findDuplicate(Object.values(folders));
  if (duplicate !== undefined)
    throw new ConfigError(`${where}: folder "${duplicate}" is mapped twice`);

  return folders as FolderMap;
}

function record(value: unknown, where: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConfigError(`${where} must be a mapping`);
  }
  return value as Record<string, unknown>;
}

function onlyKeys(
  raw: Record<string, unknown>,
  allowed: readonly string[],
  where: string,
): void {
  const unknown = Object.keys(raw).filter((key) => !allowed.includes(key));
  if (unknown.length > 0)
    throw new ConfigError(`${where}: unknown keys ${unknown.join(', ')}`);
}

function string(value: unknown, where: string): string {
  if (typeof value !== 'string' || value === '')
    throw new ConfigError(`${where} must be a non-empty string`);
  return value;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}
