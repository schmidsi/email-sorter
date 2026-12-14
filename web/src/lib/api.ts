import type {
  AccountsResponse,
  ErrorResponse,
  FolderRequest,
  LogEntry,
  LogResponse,
  MessagesResponse,
  RuleInput,
  RulePreview,
  RuleView,
  RuleWithUsage,
  RulesResponse,
  RunsResponse,
  SendersResponse,
  SummaryResponse,
  VersionResponse,
} from '../../../src/dashboard.ts';
import { toSearch, type Filters } from './filters.ts';

async function request<T>(
  method: string,
  url: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(url, {
    method,
    ...(body !== undefined && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  const data: unknown = await response.json().catch(() => undefined);
  if (!response.ok)
    throw new Error(
      (data as ErrorResponse | undefined)?.error ?? `HTTP ${response.status}`,
    );
  return data as T;
}

const get = <T>(path: string, filters: Filters = {}, extra = {}) =>
  request<T>('GET', `${path}${toSearch(filters, extra)}`);

const page = (filters: Filters, limit: number) => ({
  ...filters,
  limit: String(limit),
});

export const fetchMessages = (f: Filters, limit: number, before?: number) =>
  get<MessagesResponse>(
    '/api/messages',
    page(f, limit),
    before === undefined ? {} : { before },
  );

export const fetchLog = (f: Filters, limit: number, before?: number) =>
  get<LogResponse>(
    '/api/log',
    page(f, limit),
    before === undefined ? {} : { before },
  );

export const fetchSenders = (f: Filters, limit: number, offset = 0) =>
  get<SendersResponse>('/api/senders', page(f, limit), { offset });

export const fetchLogEntry = (line: number) =>
  get<LogEntry>(`/api/log/${line}`);

export const fetchRuns = (account?: string) =>
  get<RunsResponse>('/api/runs', {
    limit: '100',
    ...(account && { account }),
  }).then((r) => r.runs);

export const fetchSummary = (run?: string, account?: string) =>
  get<SummaryResponse>('/api/summary', {
    ...(run && { run }),
    ...(account && { account }),
  });

export const fetchAccounts = () =>
  get<AccountsResponse>('/api/accounts').then((r) => r.accounts);

/** Asks the sorter to create the account's missing folders on its next run. */
export const requestFolders = (account: string) =>
  request<FolderRequest>(
    'POST',
    `/api/accounts/${encodeURIComponent(account)}/folder-request`,
  );

export const fetchVersion = () =>
  get<VersionResponse>('/api/version').then((r) => r.version);

export const fetchRules = () =>
  get<RulesResponse>('/api/rules').then((r): RuleWithUsage[] => [...r.rules]);

export const previewRule = (input: RuleInput) =>
  request<RulePreview>('POST', '/api/rules/preview', input);

const rulePath = ({ file, id }: RuleView) =>
  `/api/rules/${encodeURIComponent(file)}/${encodeURIComponent(id)}`;

export const createRule = (input: RuleInput) =>
  request<RuleView>('POST', '/api/rules', input);

export const updateRule = (rule: RuleView, input: RuleInput) =>
  request<RuleView>('PUT', rulePath(rule), input);

export const deleteRule = (rule: RuleView) =>
  request<{ ok: true }>('DELETE', rulePath(rule));
