import type {
  ErrorResponse,
  LogResponse,
  RuleInput,
  RuleView,
  RulesResponse,
} from '../../../src/dashboard.ts';
import { toSearch, type LogFilters } from './filters.ts';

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

export const fetchLog = (filters: LogFilters, before?: number) =>
  request<LogResponse>(
    'GET',
    `/api/log${toSearch(filters, before === undefined ? {} : { before })}`,
  );

export const fetchRules = () =>
  request<RulesResponse>('GET', '/api/rules').then((r) => r.rules);

const rulePath = ({ file, id }: RuleView) =>
  `/api/rules/${encodeURIComponent(file)}/${encodeURIComponent(id)}`;

export const createRule = (input: RuleInput) =>
  request<RuleView>('POST', '/api/rules', input);

export const updateRule = (rule: RuleView, input: RuleInput) =>
  request<RuleView>('PUT', rulePath(rule), input);

export const deleteRule = (rule: RuleView) =>
  request<{ ok: true }>('DELETE', rulePath(rule));
